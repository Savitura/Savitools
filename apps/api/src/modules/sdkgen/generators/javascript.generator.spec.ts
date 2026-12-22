import * as path from 'path';
import { spawnSync } from 'child_process';
import { JavaScriptGenerator } from './javascript.generator';
import { OpenApiSpec } from './types';

const spec: OpenApiSpec = {
  servers: [{ url: 'https://api.example.com' }],
  paths: {
    '/items/{id}': {
      get: {
        summary: 'Read item',
        parameters: [
          { name: 'id', in: 'path', example: 'a"b/c' },
          { name: 'q', in: 'query', example: 'a b&c/d' },
        ],
        responses: {
          '200': {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['id'],
                  properties: {
                    id: { type: 'string' },
                    label: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
      post: {
        summary: 'Create item',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  note: { type: 'string', example: "a'b\\c<tag>" },
                  count: { type: 'integer', example: 0 },
                },
              },
            },
          },
        },
      },
    },
  },
};

function syntaxCheck(source: string): string {
  const fileName = path.join(__dirname, '__generated_sdk_sample__.mjs');
  const result = spawnSync(process.execPath, ['--check', '--input-type=module'], {
    input: source,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  if (result.status === 0) return '';
  return `${fileName}: ${result.stderr || result.stdout}`.trim();
}

describe('JavaScriptGenerator', () => {
  const generator = new JavaScriptGenerator();

  it('emits plain JavaScript without TypeScript syntax', () => {
    const output = generator.generate({ spec });

    expect(output).toContain("import axios from 'axios';");
    expect(output).toContain("const API_KEY = process.env.API_KEY ?? '';");
    expect(output).toContain('headers: { Authorization: `Bearer ${API_KEY}` }');
    expect(output).not.toContain('interface ');
    expect(output).not.toMatch(/axios\.(get|post|put|patch|delete)</);
    expect(output).not.toMatch(/:\s*(string|number|boolean|any|unknown)\b/);
  });

  it('emits valid ESM JavaScript for an object response fixture', () => {
    const output = generator.generate({ spec });
    expect(syntaxCheck(output)).toBe('');
  });

  it('keeps bindings distinct when operations map to the same name', () => {
    const output = generator.generate({
      spec: {
        paths: {
          '/a-b': { get: {} },
          '/a_b': { get: {} },
          '/a/b': { get: {} },
        },
      },
    });

    expect(output.match(/^const \w+ = await/gm)).toHaveLength(3);
    expect(syntaxCheck(output)).toBe('');
  });

  it('emits valid ESM JavaScript for bundled specs', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    for (const name of ['fluxa', 'crowdpay']) {
      const bundled = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'specs', `${name}.json`), 'utf8'),
      ) as OpenApiSpec;
      const output = generator.generate({ spec: bundled });
      expect({ name, syntaxError: syntaxCheck(output) }).toEqual({ name, syntaxError: '' });
    }
  });
});
