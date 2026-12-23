import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeForCompare, checkSpecMatch } from './generate-sdk-specs.mjs';

describe('generate-sdk-specs check', () => {
  test('normalizeForCompare treats reordered object keys and numeric account_number strings as equivalent', () => {
    const a = {
      openapi: '3.0.0',
      info: { title: 'X', version: '1' },
      components: { schemas: { A: { properties: { account_number: '123' } } } },
      paths: { '/b': { get: { summary: 'b' } }, '/a': { get: { summary: 'a' } } },
    };
    const b = {
      paths: { '/a': { get: { summary: 'a' } }, '/b': { get: { summary: 'b' } } },
      components: { schemas: { A: { properties: { account_number: 123 } } } },
      info: { version: '1', title: 'X' },
      openapi: '3.0.0',
    };
    assert.equal(normalizeForCompare(a), normalizeForCompare(b));
  });

  test('normalizeForCompare detects referenced schema metadata drift', () => {
    const base = {
      openapi: '3.0.0',
      paths: { '/x': { get: { responses: { 200: { description: 'ok' } } } } },
      components: { schemas: { Foo: { type: 'object', properties: { id: { type: 'string' } } } } },
    };
    const changed = structuredClone(base);
    changed.components.schemas.Foo.properties.id.type = 'integer';
    assert.notEqual(normalizeForCompare(base), normalizeForCompare(changed));
  });

  test('normalizeForCompare preserves a leading-zero account_number string as-is', () => {
    // "0123" must not become 123 — leading zeros mark opaque identifiers
    const a = { account_number: '0123' };
    const b = { account_number: '0123' };
    assert.equal(normalizeForCompare(a), normalizeForCompare(b));
    // Confirm the value is kept as a string (not coerced to a number)
    assert.ok(normalizeForCompare(a).includes('"0123"'));
  });

  test('normalizeForCompare preserves a string-typed example even when the value is all digits', () => {
    // When the schema declares type: "string", the example "1000" must stay a string
    const spec = {
      components: {
        schemas: {
          Transfer: {
            properties: {
              amount: { type: 'string', example: '1000' },
            },
          },
        },
      },
    };
    const result = normalizeForCompare(spec);
    assert.ok(result.includes('"1000"'), 'example should remain a quoted string');
    assert.ok(!result.includes(': 1000'), 'example must not be coerced to a bare number');
  });

  test('checkSpecMatch fails when committed spec differs in server metadata', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-check-'));
    const target = path.join(dir, 'spec.json');
    const generated = {
      openapi: '3.0.0',
      paths: { '/a': { get: {} }, '/b': { get: {} } },
      servers: [{ url: 'https://new.example' }],
    };
    const committed = {
      openapi: '3.0.0',
      paths: { '/a': { get: {} }, '/b': { get: {} } },
      servers: [{ url: 'https://old.example' }],
    };
    fs.writeFileSync(target, JSON.stringify(committed));
    const messages = [];
    const origError = console.error;
    const origLog = console.log;
    console.error = (...args) => messages.push(args.join(' '));
    console.log = () => {};
    try {
      const ok = checkSpecMatch('spec.json', target, generated, 2);
      assert.equal(ok, false);
      assert.ok(messages.some((m) => m.includes('differs from upstream generator output')));
    } finally {
      console.error = origError;
      console.log = origLog;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
