import * as path from 'path';
import * as ts from 'typescript';
import { TypeScriptGenerator } from './typescript.generator';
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

const bodyContent = {
  'application/json': {
    schema: { type: 'object', properties: { name: { type: 'string' } } },
  },
};

describe('TypeScriptGenerator', () => {
  const generator = new TypeScriptGenerator();

  it('emits the runtime API key header and escapes the URL literal', () => {
    const output = generator.generate({ spec });

    expect(output).toContain("import axios from 'axios';");
    expect(output).toContain("const API_KEY = process.env.API_KEY ?? '';");
    expect(output).toContain('headers: { Authorization: `Bearer ${API_KEY}` }');
    expect(output).toContain(
      String.raw`axios.get<GetItemsIdResponse>("https://api.example.com/items/a\"b/c"`,
    );
  });

  it('serializes query values without URL encoding and body values with TypeScript escaping', () => {
    const output = generator.generate({ spec });

    expect(output).toContain('params: { "q": "a b&c/d" }');
    expect(output).toContain(String.raw`{ "note": "a'b\\c\u003ctag>", "count": 0 }`);
  });

  it('emits interfaces with required and optional response fields', () => {
    const output = generator.generate({ spec });

    expect(output).toContain('interface GetItemsIdResponse {');
    expect(output).toContain('"id": string;');
    expect(output).toContain('"label"?: string;');
  });

  it('emits a body argument only for POST, PUT and PATCH', () => {
    const output = generator.generate({
      spec: {
        paths: {
          '/x': {
            get: { requestBody: { content: bodyContent } },
            delete: { requestBody: { content: bodyContent } },
            post: {},
            put: {},
            patch: {},
          },
        },
      },
    });

    expect(output).toContain(
      'axios.get("https://api.example.com/x", { headers: { Authorization: `Bearer ${API_KEY}` } });',
    );
    expect(output).toContain(
      'axios.delete("https://api.example.com/x", { headers: { Authorization: `Bearer ${API_KEY}` } });',
    );
    expect(output.match(/\{  \}/g)).toHaveLength(3);
  });
});

/**
 * Type-checks generated source with the TypeScript compiler, without emitting
 * or running it. `axios` and `@types/node` resolve from this workspace.
 */
function typecheck(source: string): string[] {
  const fileName = path.join(__dirname, '__generated_sdk_sample__.ts');
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    esModuleInterop: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    types: ['node'],
  };
  const host = ts.createCompilerHost(options);
  const { getSourceFile, fileExists, readFile } = host;
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name === fileName
      ? ts.createSourceFile(name, source, languageVersion)
      : getSourceFile(name, languageVersion, ...rest);
  host.fileExists = (name) => name === fileName || fileExists(name);
  host.readFile = (name) => (name === fileName ? source : readFile(name));

  const program = ts.createProgram([fileName], options, host);
  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'));
}

describe('TypeScriptGenerator output type-checks (#763)', () => {
  const jsonResponse = (properties: Record<string, { type: string }>) => ({
    '200': {
      content: {
        'application/json': {
          schema: { type: 'object', required: Object.keys(properties), properties },
        },
      },
    },
  });

  const twoOperations: OpenApiSpec = {
    servers: [{ url: 'https://api.example.com' }],
    paths: {
      '/items/{id}': {
        get: {
          summary: 'Read item',
          parameters: [{ name: 'id', in: 'path', example: '42' }],
          responses: jsonResponse({ id: { type: 'string' }, count: { type: 'integer' } }),
        },
      },
      '/items': {
        post: {
          summary: 'Create item',
          requestBody: {
            content: {
              'application/json': {
                schema: { type: 'object', properties: { name: { type: 'string' } } },
              },
            },
          },
          responses: jsonResponse({ created: { type: 'boolean' } }),
        },
      },
    },
  };

  it('compiles two JSON operations with one binding each and typed payloads', () => {
    const output = new TypeScriptGenerator().generate({ spec: twoOperations });

    expect(output).toContain(
      'const getItemsIdResponse = await axios.get<GetItemsIdResponse>("https://api.example.com/items/42"',
    );
    expect(output).toContain(
      'const postItemsResponse = await axios.post<PostItemsResponse>("https://api.example.com/items"',
    );
    expect(output).toContain('console.log(getItemsIdResponse.data);');
    expect(output).toContain('console.log(postItemsResponse.data);');

    // `.data` carries the schema type, not `any` or the AxiosResponse wrapper.
    const probe = [
      output,
      'const id: string = getItemsIdResponse.data.id;',
      'const count: number = getItemsIdResponse.data.count;',
      'const created: boolean = postItemsResponse.data.created;',
      '// @ts-expect-error the payload has no such field',
      'getItemsIdResponse.data.missing;',
      'export { id, count, created };',
    ].join('\n');
    expect(typecheck(probe)).toEqual([]);
  });

  it('allocates distinct response types for colliding normalized paths', () => {
    const output = new TypeScriptGenerator().generate({
      spec: {
        servers: [{ url: 'https://api.example.com' }],
        paths: {
          '/widgets/foo-bar': {
            get: {
              responses: jsonResponse({ foo: { type: 'string' } }),
            },
          },
          '/widgets/foo_bar': {
            get: {
              responses: jsonResponse({ bar: { type: 'integer' } }),
            },
          },
        },
      },
    });

    expect(output).toContain('interface GetWidgetsFooBarResponse {');
    expect(output).toContain('"foo": string;');
    expect(output).toContain('interface GetWidgetsFooBarResponse2 {');
    expect(output).toContain('"bar": number;');
    expect(output).toContain(
      'axios.get<GetWidgetsFooBarResponse>("https://api.example.com/widgets/foo-bar"',
    );
    expect(output).toContain(
      'axios.get<GetWidgetsFooBarResponse2>("https://api.example.com/widgets/foo_bar"',
    );
    expect(typecheck(output)).toEqual([]);
  });

  it('keeps bindings distinct when operations map to the same name', () => {
    const output = new TypeScriptGenerator().generate({
      spec: {
        paths: {
          '/a-b': { get: { responses: jsonResponse({ x: { type: 'string' } }) } },
          '/a_b': { get: {} },
          '/a/b': { get: {} },
        },
      },
    });

    expect(output.match(/^const \w+ = await/gm)).toHaveLength(3);
    expect(typecheck(output)).toEqual([]);
  });

  it('compiles the samples for the bundled fluxa and crowdpay specs', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    for (const name of ['fluxa', 'crowdpay']) {
      const bundled = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'specs', `${name}.json`), 'utf8'),
      ) as OpenApiSpec;
      const output = new TypeScriptGenerator().generate({ spec: bundled });
      expect({ name, diagnostics: typecheck(output) }).toEqual({ name, diagnostics: [] });
    }
  });
});
