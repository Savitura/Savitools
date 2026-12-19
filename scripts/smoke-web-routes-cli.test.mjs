// CLI option validation for scripts/smoke-web-routes.mjs (Savitura/Savitools#775).
// Run with: npm run test:scripts
//
// Every case exits during argument parsing, before the script looks for a
// Next.js build or starts a server, so no case here ever launches Next.js.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

function smoke(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/smoke-web-routes.mjs', ...args], { cwd: ROOT });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.once('exit', (code) => resolve({ code, stdout, stderr }));
  });
}

function assertRejected(result, message) {
  assert.equal(result.code, 2, `expected exit 2, got ${result.code}: ${result.stderr}`);
  assert.match(result.stderr, message);
  assert.match(result.stderr, /--help" for usage/);
  // Rejected before startup: no usage text, no server banner.
  assert.doesNotMatch(result.stdout, /Usage:/);
  assert.doesNotMatch(result.stdout, /Starting Next\.js/);
}

describe('scripts/smoke-web-routes.mjs options', () => {
  test('--help prints usage and exits 0', async () => {
    const result = await smoke(['--help']);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /Usage: node scripts\/smoke-web-routes\.mjs/);
    assert.match(result.stdout, /--port <number>\s+Port to bind Next\.js server, 1-65535/);
  });

  test('valid port and timeout values are accepted', async () => {
    const result = await smoke(['--port', '3456', '-t', '20000', '--help']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /Usage:/);
  });

  test('boundary values are accepted', async () => {
    for (const args of [
      ['-p', '1', '--help'],
      ['-p', '65535', '--help'],
      ['--timeout-ms', '1', '--help'],
      ['--timeout-ms', '3600000', '--help'],
    ]) {
      const result = await smoke(args);
      assert.equal(result.code, 0, `${args.join(' ')}: ${result.stderr}`);
    }
  });

  test('an unknown flag is rejected even next to --help', async () => {
    assertRejected(
      await smoke(['--unknown-option', '--help']),
      /Unknown option "--unknown-option"/,
    );
    assertRejected(
      await smoke(['--help', '--unknown-option']),
      /Unknown option "--unknown-option"/,
    );
    assertRejected(await smoke(['--port=3456']), /Unknown option "--port=3456"/);
  });

  test('a stray positional argument is rejected', async () => {
    assertRejected(await smoke(['3456']), /Unexpected argument "3456"/);
  });

  test('a missing value is rejected', async () => {
    assertRejected(await smoke(['--port']), /--port requires a value/);
    assertRejected(await smoke(['--timeout-ms']), /--timeout-ms requires a value/);
    assertRejected(await smoke(['-p', '--help']), /-p requires a value/);
  });

  test('a non-integer port or timeout is rejected', async () => {
    assertRejected(
      await smoke(['--port', 'nope', '--help']),
      /--port must be a whole number, got "nope"/,
    );
    assertRejected(await smoke(['-p', '3000.5']), /-p must be a whole number/);
    assertRejected(await smoke(['-t', '1e3']), /-t must be a whole number, got "1e3"/);
    assertRejected(await smoke(['--timeout-ms', '-5']), /--timeout-ms requires a value/);
  });

  test('an out-of-range port or timeout is rejected', async () => {
    assertRejected(await smoke(['--port', '0']), /--port must be between 1 and 65535, got 0/);
    assertRejected(
      await smoke(['--port', '65536']),
      /--port must be between 1 and 65535, got 65536/,
    );
    assertRejected(await smoke(['-t', '0']), /-t must be between 1 and 3600000, got 0/);
    assertRejected(await smoke(['-t', '3600001']), /-t must be between 1 and 3600000, got 3600001/);
  });
});
