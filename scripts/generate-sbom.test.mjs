// CycloneDX SBOM generation and CI upload (Savitura/Savitools#778).
// Run with: npm run test:scripts
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBom } from './generate-sbom.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = join(ROOT, 'scripts', 'generate-sbom.mjs');

function generate(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
}

const FIXTURE_LOCK = {
  name: 'demo',
  version: '1.0.0',
  lockfileVersion: 3,
  packages: {
    '': { name: 'demo', version: '1.0.0', workspaces: ['apps/*'] },
    'apps/api': { name: '@demo/api', version: '0.2.0' },
    'node_modules/@demo/api': { resolved: 'apps/api', link: true },
    'node_modules/@nestjs/core': {
      version: '10.4.22',
      resolved: 'https://registry.npmjs.org/@nestjs/core/-/core-10.4.22.tgz',
      integrity: 'sha512-AAAA',
      license: 'MIT',
    },
    'node_modules/jest': { version: '29.7.0', license: 'MIT', dev: true },
    'apps/api/node_modules/@nestjs/core': { version: '10.4.22', license: 'MIT', dev: true },
  },
};

describe('scripts/generate-sbom.mjs', () => {
  test('builds CycloneDX 1.5 JSON with workspaces, libraries, purls, hashes and licenses', () => {
    const bom = buildBom(FIXTURE_LOCK, {
      now: new Date(0),
      serial: '00000000-0000-0000-0000-000000000000',
    });

    assert.equal(bom.bomFormat, 'CycloneDX');
    assert.equal(bom.specVersion, '1.5');
    assert.equal(bom.serialNumber, 'urn:uuid:00000000-0000-0000-0000-000000000000');
    assert.equal(bom.metadata.component.name, 'demo');
    assert.deepEqual(
      bom.components.map((c) => [c.type, c.name, c.version, c.scope, c.purl]),
      [
        ['application', '@demo/api', '0.2.0', 'required', 'pkg:npm/%40demo/api@0.2.0'],
        ['library', '@nestjs/core', '10.4.22', 'required', 'pkg:npm/%40nestjs/core@10.4.22'],
        ['library', 'jest', '29.7.0', 'excluded', 'pkg:npm/jest@29.7.0'],
      ],
    );
    const nest = bom.components.find((c) => c.name === '@nestjs/core');
    assert.deepEqual(nest.hashes, [{ alg: 'SHA-512', content: '000000' }]);
    assert.deepEqual(nest.licenses, [{ expression: 'MIT' }]);
    assert.equal(
      nest.externalReferences[0].url,
      FIXTURE_LOCK.packages['node_modules/@nestjs/core'].resolved,
    );
  });

  test('rejects a lockfile without a packages map', () => {
    assert.throws(
      () => buildBom({ lockfileVersion: 1, dependencies: {} }),
      /lockfileVersion 2 or 3/,
    );
  });

  test('writes the real workspace SBOM, creating the output directory', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sbom-'));
    try {
      const output = join(dir, 'nested', 'sbom', 'cyclonedx.json');
      const result = generate(['--output', output]);

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /Wrote CycloneDX 1\.5 JSON with \d+ components/);
      const bom = JSON.parse(readFileSync(output, 'utf8'));
      const names = new Set(bom.components.map((c) => c.name));
      assert.equal(bom.metadata.component.name, 'savitools');
      for (const name of ['@savitools/api', '@savitools/web', 'next', '@nestjs/core']) {
        assert.ok(names.has(name), `${name} missing from the SBOM`);
      }
      assert.equal(existsSync(`${output}.tmp`), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('fails without writing anything when the lockfile is missing or invalid', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sbom-'));
    try {
      const output = join(dir, 'cyclonedx.json');
      const missing = generate(['--lockfile', join(dir, 'nope.json'), '--output', output]);
      assert.equal(missing.status, 1);
      assert.match(missing.stderr, /Failed to write/);

      const bad = join(dir, 'bad-lock.json');
      writeFileSync(bad, '{ not json');
      const invalid = generate(['--lockfile', bad, '--output', output]);
      assert.equal(invalid.status, 1);
      assert.equal(existsSync(output), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('rejects unknown options', () => {
    const result = generate(['--format', 'xml']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Unknown option "--format"/);
  });
});

describe('CI publishes the SBOM', () => {
  const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));

  test('npm run sbom writes the path the upload step publishes', () => {
    assert.match(
      pkg.scripts.sbom,
      /^node scripts\/generate-sbom\.mjs --output dist\/sbom\/cyclonedx\.json$/,
    );
  });

  test('the build job uploads the report after generating it and fails if it is absent', () => {
    const build = ci.slice(ci.indexOf('\n  build:\n'), ci.indexOf('\n  test:\n'));
    const generateAt = build.indexOf('run: npm run sbom');
    const uploadAt = build.indexOf('- name: Upload CycloneDX SBOM');
    assert.ok(generateAt > 0, 'build job does not run npm run sbom');
    assert.ok(uploadAt > generateAt, 'SBOM upload must come after generation');

    const upload = build.slice(
      uploadAt,
      build.indexOf('\n\n', uploadAt) === -1 ? undefined : build.indexOf('\n\n', uploadAt),
    );
    assert.match(upload, /uses: actions\/upload-artifact@v4/);
    assert.match(upload, /name: sbom-cyclonedx/);
    assert.match(upload, /path: dist\/sbom\/cyclonedx\.json/);
    assert.match(upload, /if-no-files-found: error/);
  });
});
