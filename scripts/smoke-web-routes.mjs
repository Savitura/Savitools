#!/usr/bin/env node
/**
 * Standalone Next.js Route Smoke Test Runner
 *
 * Verifies HTTP 200 SSR rendering for all localized and non-localized tool pages
 * against a production Next.js server instance.
 *
 * Usage:
 *   node scripts/smoke-web-routes.mjs
 *   node scripts/smoke-web-routes.mjs --port 3456
 *   node scripts/smoke-web-routes.mjs --timeout-ms 20000
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = resolve(fileURLToPath(import.meta.url), '..');
const ROOT_DIR = resolve(__dirname, '..');
const WEB_DIR = resolve(ROOT_DIR, 'apps', 'web');
const NEXT_DIR = resolve(WEB_DIR, '.next');

const DEFAULT_TIMEOUT_MS = 25_000;

/**
 * Redirects the smoke run accepts (#777): requested route -> canonical path.
 * Every other redirect fails the route, so a localized route that lands on the
 * English page or an unrelated one is reported instead of passing on the
 * destination's HTTP 200. No smoke route redirects today; add an entry only
 * for an intentional canonical redirect.
 */
export const ALLOWED_REDIRECTS = Object.freeze({});

const POLL_INTERVAL_MS = 250;

/** Upper bound for --timeout-ms: one hour is far beyond any real smoke run. */
const MAX_TIMEOUT_MS = 3_600_000;

class UsageError extends Error {}

/**
 * Parses a strictly positive integer option value in [min, max].
 * `Number()` alone accepts '', '1e3', '0x10' and ' 42 ', so the raw text must be
 * plain decimal digits before it is converted.
 */
function parseIntegerOption(flag, raw, min, max) {
  if (!/^\d+$/.test(raw)) {
    throw new UsageError(`${flag} must be a whole number, got "${raw}"`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new UsageError(`${flag} must be between ${min} and ${max}, got ${raw}`);
  }
  return value;
}

function parseArgs(argv) {
  const options = {
    port: undefined,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    help: false,
  };

  // Every argument is validated before --help is honoured, so a typo next to
  // --help is reported instead of silently printing the normal usage.
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];

    if (arg === '--help' || arg === '-h') {
      options.help = true;
      continue;
    }

    if (arg === '--port' || arg === '-p' || arg === '--timeout-ms' || arg === '-t') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('-')) {
        throw new UsageError(`${arg} requires a value`);
      }
      i++;
      if (arg === '--port' || arg === '-p') {
        options.port = parseIntegerOption(arg, value, 1, 65_535);
      } else {
        options.timeoutMs = parseIntegerOption(arg, value, 1, MAX_TIMEOUT_MS);
      }
      continue;
    }

    throw new UsageError(
      arg.startsWith('-') ? `Unknown option "${arg}"` : `Unexpected argument "${arg}"`,
    );
  }

  return options;
}

function printUsage() {
  console.log(`
Usage: node scripts/smoke-web-routes.mjs [options]

Options:
  -p, --port <number>        Port to bind Next.js server, 1-65535 (default: find random free port)
  -t, --timeout-ms <number>  Total timeout for server startup and smoke test, 1-${MAX_TIMEOUT_MS} (default: ${DEFAULT_TIMEOUT_MS})
  -h, --help                 Display this help message
`);
}

async function getAvailablePort() {
  return new Promise((res, rej) => {
    const server = createServer();
    server.unref();
    server.on('error', rej);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => rej(new Error('Failed to acquire port')));
        return;
      }
      const port = address.port;
      server.close(() => res(port));
    });
  });
}

function loadToolRoutes() {
  const toolsFilePath = resolve(WEB_DIR, 'src', 'lib', 'tools.ts');
  const toolsSource = readFileSync(toolsFilePath, 'utf8');

  const toolHrefs = [];
  const hrefRegex = /href:\s*["']([^"']+)["']/g;
  let match;
  while ((match = hrefRegex.exec(toolsSource)) !== null) {
    toolHrefs.push(match[1]);
  }

  // Additional tool routes present in the codebase
  const additionalRoutes = [
    '/',
    '/docs',
    '/docs/inspector',
    '/docs/sandbox',
    '/docs/composer',
    '/soroban-expiration',
    '/liquidity-pools',
    '/sep10',
    '/sequence-planner',
    '/soroban-storage',
    '/stellar-toml',
  ];

  const allNonLocalized = Array.from(new Set([...toolHrefs, ...additionalRoutes]));

  const locales = ['es']; // 'en' rewrites with as-needed, so 'es' explicitly exercises localized prefixes
  const localized = [];
  for (const locale of locales) {
    for (const route of allNonLocalized) {
      if (route === '/') {
        localized.push(`/${locale}`);
      } else {
        localized.push(`/${locale}${route}`);
      }
    }
  }

  return { nonLocalized: allNonLocalized, localized };
}

/** Raised when the run's overall --timeout-ms deadline expires; names the stage that stalled. */
export class DeadlineError extends Error {
  constructor(stage, timeoutMs) {
    super(`Overall deadline of ${timeoutMs}ms exceeded during ${stage}`);
    this.stage = stage;
  }
}

/** Milliseconds left before the deadline (never negative). */
function remainingMs(deadline) {
  return Math.max(0, deadline.at - Date.now());
}

/** A signal that aborts when the overall deadline is reached. */
function deadlineSignal(deadline) {
  return AbortSignal.timeout(Math.max(1, remainingMs(deadline)));
}

async function waitForServerReady(baseUrl, deadline) {
  while (remainingMs(deadline) > 0) {
    try {
      const res = await fetch(`${baseUrl}/`, {
        redirect: 'follow',
        signal: deadlineSignal(deadline),
      });
      if (res.status === 200) {
        return;
      }
    } catch {
      // Server not ready yet (or this probe hit the deadline)
    }
    await new Promise((r) => setTimeout(r, Math.min(POLL_INTERVAL_MS, remainingMs(deadline))));
  }
  throw new DeadlineError(`server startup (no HTTP 200 from ${baseUrl}/)`, deadline.timeoutMs);
}

async function smokeRoute(baseUrl, route, deadline) {
  const targetUrl = `${baseUrl}${route}`;
  const start = Date.now();

  try {
    const res = await fetch(targetUrl, {
      redirect: 'follow',
      signal: deadlineSignal(deadline),
      headers: {
        Accept: 'text/html,application/xhtml+xml',
      },
    });

    const durationMs = Date.now() - start;
    const text = await res.text();
    const sizeBytes = Buffer.byteLength(text, 'utf8');

    // `fetch` followed any redirects; judge the page we actually landed on.
    const finalPath = new URL(res.url).pathname;
    if (res.redirected && finalPath !== route && allowedRedirects[route] !== finalPath) {
      return {
        route,
        status: res.status,
        durationMs,
        sizeBytes,
        passed: false,
        error: `Unexpected redirect from ${route} to ${finalPath}`,
      };
    }

    if (res.status !== 200) {
      return {
        route,
        status: res.status,
        durationMs,
        sizeBytes,
        passed: false,
        error: `Expected HTTP 200 but received ${res.status}`,
      };
    }

    // SSR error signatures that Next.js might return with HTTP 200 or inside HTML
    const errorSignatures = [
      '__next_error__',
      'NEXT_HTTP_ERROR_FALLBACK',
      'Application error: a server-side exception has occurred',
      "digest: 'DYNAMIC_SERVER_USAGE'",
    ];

    for (const sig of errorSignatures) {
      if (text.includes(sig)) {
        return {
          route,
          status: res.status,
          durationMs,
          sizeBytes,
          passed: false,
          error: `Response contains error signature: "${sig}"`,
        };
      }
    }

    if (sizeBytes < 100) {
      return {
        route,
        status: res.status,
        durationMs,
        sizeBytes,
        passed: false,
        error: `Response body unexpectedly short (${sizeBytes} bytes)`,
      };
    }

    return {
      route,
      status: res.status,
      durationMs,
      sizeBytes,
      passed: true,
    };
  } catch (err) {
    // The request or its body stalled past the overall deadline: stop the run
    // here rather than recording one failure and moving on to the next route.
    if (remainingMs(deadline) === 0) {
      throw new DeadlineError(`route request ${route}`, deadline.timeoutMs);
    }
    return {
      route,
      status: 0,
      durationMs: Date.now() - start,
      sizeBytes: 0,
      passed: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Starts `next start` in its own process group so the whole tree (npx, next,
 * its workers) can be stopped together.
 */
function startNextServer(port) {
  return spawn('npx', ['next', 'start', '-p', String(port)], {
    cwd: WEB_DIR,
    env: { ...process.env, NODE_ENV: 'production', PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
}
async function main() {
  let args;
  try {
    args = parseArgs(process.argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`Error: ${error.message}`);
    console.error('Run "node scripts/smoke-web-routes.mjs --help" for usage.');
    process.exit(2);
  }
  if (args.help) {
    printUsage();
    process.exit(0);
  }

/** Stops the server's process group and resolves once the leader has exited. */
function stopServer(serverProcess) {
  if (serverProcess.exitCode !== null || serverProcess.signalCode !== null) {
    return Promise.resolve();
  }
  const signalGroup = (signal) => {
    try {
      process.kill(-serverProcess.pid, signal);
    } catch {
      try {
        serverProcess.kill(signal);
      } catch {}
    }
  };
  return new Promise((resolveStop) => {
    const forceKill = setTimeout(() => signalGroup('SIGKILL'), 2_000);
    serverProcess.once('exit', () => {
      clearTimeout(forceKill);
      // Whatever is left in the group (Next.js workers) goes with the leader.
      signalGroup('SIGKILL');
      resolveStop();
    });
    signalGroup('SIGTERM');
  });
}

/**
 * Runs the smoke check. `timeoutMs` bounds everything after the server is
 * spawned: startup polling, every route request and every response body.
 * Returns the process exit code; the server is always stopped first.
 */
export async function runSmoke({
  port,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  startServer = startNextServer,
  routes = loadToolRoutes(),
}) {
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = { at: Date.now() + timeoutMs, timeoutMs };

  console.log(
    `Starting Next.js production server for route smoke tests on port ${port} (overall deadline ${timeoutMs}ms)...`,
  );

  const serverProcess = startServer(port);

  let serverOutput = '';
  serverProcess.stdout?.on('data', (d) => {
    serverOutput += d.toString();
  });
  serverProcess.stderr?.on('data', (d) => {
    serverOutput += d.toString();
  });

  const onSignal = () => {
    void stopServer(serverProcess).then(() => process.exit(1));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    await waitForServerReady(baseUrl, deadline);
    console.log(`✓ Next.js server ready at ${baseUrl}\n`);

    const { nonLocalized, localized } = routes;
    const allRoutes = [...nonLocalized, ...localized];

    console.log(
      `Smoke testing ${allRoutes.length} tool routes (${nonLocalized.length} non-localized + ${localized.length} localized)...\n`,
    );

    const results = [];
    const colRoute = 45;
    const colStatus = 12;
    const colDuration = 10;
    const colSize = 12;

    console.log(
      'Route'.padEnd(colRoute) +
        'Status'.padEnd(colStatus) +
        'Latency'.padEnd(colDuration) +
        'Size'.padEnd(colSize),
    );
    console.log('-'.repeat(colRoute + colStatus + colDuration + colSize));

    for (const route of allRoutes) {
      const result = await smokeRoute(baseUrl, route, deadline);
      results.push(result);

      const statusStr = result.passed ? `${result.status} OK` : `FAIL (${result.status})`;
      const latencyStr = `${result.durationMs}ms`;
      const sizeStr = `${(result.sizeBytes / 1024).toFixed(1)} KB`;

      console.log(
        route.padEnd(colRoute) +
          statusStr.padEnd(colStatus) +
          latencyStr.padEnd(colDuration) +
          sizeStr.padEnd(colSize) +
          (result.error ? ` [${result.error}]` : ''),
      );
    }

    console.log('-'.repeat(colRoute + colStatus + colDuration + colSize));

    const passedCount = results.filter((r) => r.passed).length;
    const failedCount = results.length - passedCount;

    console.log(
      `\nSmoke Test Summary: ${passedCount}/${results.length} passed, ${failedCount} failed`,
    );

    if (failedCount > 0) {
      console.error('\nFailed routes:');
      for (const r of results.filter((r) => !r.passed)) {
        console.error(`  - ${r.route}: ${r.error || `HTTP ${r.status}`}`);
      }
      return 1;
    }

    console.log('✓ All tool routes verified with HTTP 200 SSR rendering!\n');
    return 0;
  } catch (error) {
    if (error instanceof DeadlineError) {
      console.error(`Smoke test runner error: ${error.message}`);
    } else {
      console.error('Smoke test runner error:', error);
    }
    if (serverOutput) {
      console.error('\nServer log output:\n', serverOutput);
    }
    return 1;
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await stopServer(serverProcess);
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    printUsage();
    process.exit(0);
  }

  if (!existsSync(NEXT_DIR)) {
    console.error(
      `Error: apps/web build artifacts not found at ${NEXT_DIR}. Run "npm run build" first.`,
    );
    process.exit(1);
  }

  const port = args.port ?? (await getAvailablePort());
  process.exit(await runSmoke({ port, timeoutMs: args.timeoutMs }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
