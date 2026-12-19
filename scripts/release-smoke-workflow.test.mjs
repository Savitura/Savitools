// Deadline for the release Playground host check (Savitura/Savitools#780).
// Run with: npm run test:scripts
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, 'utf8');

const workflow = read('.github/workflows/release-smoke.yml');
const script = read('scripts/check-playground-hosts.mjs');
const doc = read('docs/playground-host-smoke.md');

/** The lines of one job, from its key to the next job key at the same indent. */
function jobBlock(name) {
  const lines = workflow.split('\n');
  const start = lines.indexOf(`  ${name}:`);
  assert.notEqual(start, -1, `job ${name} not found`);
  const end = lines.findIndex((line, i) => i > start && /^ {2}\S/.test(line));
  return lines.slice(start, end === -1 ? undefined : end);
}

const HOSTS = 2; // production + testnet, checked one after another
const MAX_DOCUMENTED_PROBE_MS = 60_000;
const SETUP_ALLOWANCE_MS = 120_000; // checkout + setup-node on a slow runner

describe('release-smoke.yml deadline', () => {
  const job = jobBlock('playground-hosts');
  const timeoutLine = job.find((line) => /^ {4}timeout-minutes:/.test(line));

  test('the playground-hosts job has an explicit job-level timeout', () => {
    assert.ok(timeoutLine, 'playground-hosts has no job-level timeout-minutes');
  });

  const minutes = Number(timeoutLine?.split(':')[1]);

  test('the deadline allows a normal all-host run with the default probe timer', () => {
    const defaultProbeMs = Number(
      script.match(/const DEFAULT_TIMEOUT_MS = ([\d_]+);/)[1].replace(/_/g, ''),
    );
    assert.equal(defaultProbeMs, 10_000);
    assert.ok(minutes * 60_000 >= HOSTS * defaultProbeMs + SETUP_ALLOWANCE_MS);
  });

  test('the deadline covers the largest per-probe timer the docs allow', () => {
    assert.ok(minutes * 60_000 >= HOSTS * MAX_DOCUMENTED_PROBE_MS + SETUP_ALLOWANCE_MS);
  });

  test('the deadline is a stop for stuck jobs, not an open-ended wait', () => {
    assert.ok(
      Number.isInteger(minutes) && minutes > 0 && minutes <= 15,
      `timeout-minutes: ${minutes}`,
    );
  });

  test('the docs state both timers and how they relate', () => {
    assert.match(doc, new RegExp(`Job deadline .*\\| ${minutes} minutes`));
    assert.match(doc, /Per-probe request .*\| 10 seconds/);
    assert.match(doc, /up to 60 seconds/);
    assert.match(doc, /raise `timeout-minutes` with it/);
  });
});
