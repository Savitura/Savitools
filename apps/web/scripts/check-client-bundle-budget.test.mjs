import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('./check-client-bundle-budget.mjs', import.meta.url));
const asset = (name) => `static/chunks/${name}.js`;

function checkBudget(t, { appRoutes, legacyPages = {}, appRoot = [], sizes }) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'bundle-budget-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'static/chunks'), { recursive: true });
  for (const [name, kib] of Object.entries(sizes)) {
    writeFileSync(path.join(dir, asset(name)), Buffer.alloc(kib * 1024));
  }
  for (const [name, manifest] of [
    ['build-manifest.json', { rootMainFiles: appRoot, pages: legacyPages }],
    ['app-build-manifest.json', { pages: appRoutes }],
  ]) {
    writeFileSync(path.join(dir, name), JSON.stringify(manifest));
  }
  return spawnSync(process.execPath, [script, dir], { encoding: 'utf8' });
}

test('does not count a tool chunk shared only by its default and localized routes as global', (t) => {
  const result = checkBudget(t, {
    appRoutes: {
      '/': [asset('layout'), asset('home')],
      '/tool/page': [asset('layout'), asset('tool')],
      '/[locale]/tool/page': [asset('layout'), asset('tool')],
    },
    appRoot: [asset('bootstrap')],
    sizes: { bootstrap: 150, layout: 100, home: 20, tool: 950 },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Shared client JavaScript: 250\.0 KiB/);
  assert.match(result.stdout, /\/tool\/page: 1200\.0 KiB/);
  assert.match(result.stderr, /Route \/tool\/page exceeds 750\.0 KiB/);
});

test('retains the hard failure limit for a truly shared initial payload', (t) => {
  const result = checkBudget(t, {
    appRoutes: { '/': [asset('layout')], '/tool/page': [asset('layout')] },
    appRoot: [asset('bootstrap')],
    sizes: { bootstrap: 600, layout: 425 },
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Shared client bundle exceeds 1024\.0 KiB/);
});

test('retains the hard failure limit for an individual route', (t) => {
  const result = checkBudget(t, {
    appRoutes: { '/': [], '/tool/page': [asset('tool')] },
    appRoot: [asset('bootstrap')],
    sizes: { bootstrap: 200, tool: 1350 },
  });

  assert.equal(result.status, 1);
  assert.match(result.stdout, /Shared client JavaScript: 200\.0 KiB/);
  assert.match(result.stderr, /Route \/tool\/page exceeds 1536\.0 KiB/);
});

test('keeps Pages and App Router bootstrap payloads separate', (t) => {
  const result = checkBudget(t, {
    legacyPages: {
      '/_app': [asset('pages-bootstrap')],
      '/old': [asset('old')],
      '/old-two': [asset('old-two')],
    },
    appRoutes: { '/': [], '/tool/page': [asset('tool')] },
    appRoot: [asset('app-bootstrap')],
    sizes: { 'pages-bootstrap': 600, 'app-bootstrap': 500, old: 5, 'old-two': 6, tool: 10 },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Shared client JavaScript: 600\.0 KiB/);
  assert.match(result.stdout, /\/old: 605\.0 KiB/);
  assert.match(result.stdout, /\/tool\/page: 510\.0 KiB/);
});
