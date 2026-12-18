#!/usr/bin/env node
/**
 * Writes a CycloneDX 1.5 JSON SBOM for the whole workspace from package-lock.json
 * (Savitura/Savitools#778).
 *
 * The lockfile is the exact dependency set `npm ci` installs for the root,
 * apps/api and apps/web, so no extra tool or install step is needed. Packages
 * that are only installed for development are kept, with scope "excluded".
 *
 * Usage:
 *   node scripts/generate-sbom.mjs [--output <path>] [--lockfile <path>]
 *
 * Exits non-zero, and leaves no partial file, if the lockfile is missing or
 * unreadable or the report cannot be written.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const DEFAULT_OUTPUT = 'dist/sbom/cyclonedx.json';

function usage() {
  return 'Usage: node scripts/generate-sbom.mjs [--output <path>] [--lockfile <path>]';
}

export function parseArgs(argv) {
  const options = { output: DEFAULT_OUTPUT, lockfile: 'package-lock.json', help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--output' || arg === '--lockfile') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('-')) throw new Error(`${arg} requires a path`);
      options[arg.slice(2)] = value;
      i++;
    } else {
      throw new Error(`Unknown option "${arg}"`);
    }
  }
  return options;
}

/** `pkg:npm/%40scope/name@1.2.3` (the scope's `@` is percent-encoded per the purl spec). */
function purlFor(name, version) {
  return `pkg:npm/${name.replace(/^@/, '%40')}@${version}`;
}

/** npm `integrity` (SRI, e.g. `sha512-<base64>`) to CycloneDX hashes. */
function hashesFor(integrity) {
  const algorithms = { sha1: 'SHA-1', sha256: 'SHA-256', sha384: 'SHA-384', sha512: 'SHA-512' };
  return String(integrity ?? '')
    .split(/\s+/)
    .map((entry) => entry.match(/^(sha1|sha256|sha384|sha512)-(.+)$/))
    .filter(Boolean)
    .map(([, alg, base64]) => ({
      alg: algorithms[alg],
      content: Buffer.from(base64, 'base64').toString('hex'),
    }));
}

/** The installed name of a lockfile entry: its `name`, or the path after the last node_modules/. */
function packageName(path, entry) {
  return entry.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
}

/** Builds the CycloneDX document. Exported for tests. */
export function buildBom(lock, { now = new Date(), serial = randomUUID() } = {}) {
  if (!lock || typeof lock !== 'object' || !lock.packages || lock.lockfileVersion < 2) {
    throw new Error('package-lock.json must be lockfileVersion 2 or 3 (with a "packages" map)');
  }

  const root = lock.packages[''] ?? {};
  const byPurl = new Map();

  for (const [path, entry] of Object.entries(lock.packages)) {
    if (path === '' || entry.link) continue;

    const name = packageName(path, entry);
    if (!name || !entry.version) continue;

    const isWorkspace = !path.includes('node_modules/');
    const purl = purlFor(name, entry.version);
    const devOnly = entry.dev === true;
    const existing = byPurl.get(purl);
    if (existing) {
      // The same name@version installed at several paths is one component; it
      // is required if any copy is.
      if (!devOnly) existing.scope = 'required';
      continue;
    }

    const component = {
      type: isWorkspace ? 'application' : 'library',
      'bom-ref': purl,
      name,
      version: entry.version,
      scope: devOnly ? 'excluded' : 'required',
      purl,
    };
    const hashes = hashesFor(entry.integrity);
    if (hashes.length > 0) component.hashes = hashes;
    if (entry.license) component.licenses = [{ expression: String(entry.license) }];
    if (entry.resolved) {
      component.externalReferences = [{ type: 'distribution', url: entry.resolved }];
    }
    byPurl.set(purl, component);
  }

  const components = [...byPurl.values()].sort((a, b) => a.purl.localeCompare(b.purl));
  const rootName = root.name ?? lock.name ?? 'root';
  const rootVersion = root.version ?? lock.version ?? '0.0.0';

  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${serial}`,
    version: 1,
    metadata: {
      timestamp: now.toISOString(),
      tools: { components: [{ type: 'application', name: 'scripts/generate-sbom.mjs' }] },
      component: {
        type: 'application',
        'bom-ref': purlFor(rootName, rootVersion),
        name: rootName,
        version: rootVersion,
        purl: purlFor(rootName, rootVersion),
      },
    },
    components,
  };
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[sbom] ${error.message}\n${usage()}`);
    process.exit(2);
  }
  if (options.help) {
    console.log(usage());
    return;
  }

  const lockfile = resolve(ROOT, options.lockfile);
  const output = resolve(ROOT, options.output);
  try {
    const bom = buildBom(JSON.parse(readFileSync(lockfile, 'utf8')));
    mkdirSync(dirname(output), { recursive: true });
    // Write next to the target and rename, so a failed run never leaves a
    // truncated report for the upload step to publish.
    const temporary = `${output}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(bom, null, 2)}\n`);
    renameSync(temporary, output);
    console.log(
      `[sbom] Wrote CycloneDX ${bom.specVersion} JSON with ${bom.components.length} components to ${options.output}`,
    );
  } catch (error) {
    console.error(`[sbom] Failed to write ${options.output}: ${error.message}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
