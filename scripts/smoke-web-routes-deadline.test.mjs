// Overall --timeout-ms deadline for scripts/smoke-web-routes.mjs (Savitura/Savitools#779).
// Run with: npm run test:scripts
//
// A local stub server stands in for `next start`; Next.js is never started.
import { describe, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { runSmoke } from './smoke-web-routes.mjs';

const STUB = fileURLToPath(new URL('./fixtures/smoke-stub-server.mjs', import.meta.url));

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Runs runSmoke against the stub, returning its exit code, stderr text, elapsed ms and stub pids. */
async function runAgainstStub(mode, { timeoutMs, routes }) {
  const port = await freePort();
  let pids = [];
  const startServer = (p) => {
    const child = spawn(process.execPath, [STUB, String(p), mode], {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });
    child.stdout.on('data', (chunk) => {
      const match = String(chunk).match(/pids (\d+) (\d+)/);
      if (match) pids = [Number(match[1]), Number(match[2])];
    });
    return child;
  };

  const errors = [];
  const errorMock = mock.method(console, 'error', (...args) => errors.push(args.join(' ')));
  const logMock = mock.method(console, 'log', () => {});
  const started = Date.now();
  try {
    const code = await runSmoke({ port, timeoutMs, startServer, routes });
    // Let the group SIGKILL land before checking for survivors.
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { code, stderr: errors.join('\n'), elapsedMs: Date.now() - started, pids };
  } finally {
    errorMock.mock.restore();
    logMock.mock.restore();
  }
}

function assertNoSurvivors(pids) {
  assert.equal(pids.length, 2, 'stub did not report its pids');
  for (const pid of pids) assert.equal(isAlive(pid), false, `process ${pid} survived the run`);
}

const ROUTES = { nonLocalized: ['/', '/stall', '/after'], localized: [] };

describe('scripts/smoke-web-routes.mjs overall deadline', () => {
  test('a server that never becomes ready fails at the deadline, naming startup', async () => {
    const result = await runAgainstStub('never-listens', { timeoutMs: 1_500, routes: ROUTES });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Overall deadline of 1500ms exceeded during server startup/);
    // Bounded by the configured deadline, not the old fixed 15 seconds.
    assert.ok(result.elapsedMs < 1_500 + 3_000, `took ${result.elapsedMs}ms`);
    assertNoSurvivors(result.pids);
  });

  test('a stalled route response fails at the deadline, naming the route', async () => {
    const result = await runAgainstStub('stall-route', { timeoutMs: 3_000, routes: ROUTES });

    assert.equal(result.code, 1);
    assert.match(result.stderr, /Overall deadline of 3000ms exceeded during route request \/stall/);
    assert.ok(result.elapsedMs < 3_000 + 3_000, `took ${result.elapsedMs}ms`);
    assertNoSurvivors(result.pids);
  });

  test('a healthy run passes within the deadline and still stops the server', async () => {
    const result = await runAgainstStub('healthy', { timeoutMs: 10_000, routes: ROUTES });

    assert.equal(result.code, 0, result.stderr);
    assertNoSurvivors(result.pids);
  });
});
