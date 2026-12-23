import { spawnSync } from 'child_process';
import { PythonGenerator } from './python.generator';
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
                  properties: {
                    id: { type: 'string' },
                    'user-id': { type: 'string' },
                    '2fa': { type: 'boolean' },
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

describe('PythonGenerator', () => {
  const generator = new PythonGenerator();

  it('emits the authentication header and the URL as a valid Python string literal', () => {
    const output = generator.generate({ spec });

    expect(output).toContain('import requests');
    expect(output).toContain('API_KEY = os.environ.get("API_KEY", "")');
    expect(output).toContain('headers = {"Authorization": f"Bearer {API_KEY}"}');
    expect(output).toContain(
      String.raw`requests.get("https://api.example.com/items/a\"b/c", headers=headers, params={"q": "a b&c/d"})`,
    );
  });

  it('serializes JSON body strings so quotes and backslashes keep their value in Python', () => {
    const output = generator.generate({ spec });

    expect(output).toContain(String.raw`json={"note": "a'b\\c<tag>", "count": 0}`);
  });

  it('preserves the original property names in emitted typed dicts', () => {
    const output = generator.generate({ spec });

    expect(output).toContain(
      'GetItemsIdResponse = TypedDict("GetItemsIdResponse", {"id": str, "user-id": str, "2fa": bool}, total=False)',
    );
    expect(output).not.toContain('user_id');
    expect(output).not.toContain('field_2fa');
  });

  it('keeps the class syntax when every key is a valid identifier', () => {
    const output = generator.generate({
      spec: {
        paths: {
          '/x': {
            get: {
              responses: {
                '200': {
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        properties: { id: { type: 'string' } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(output).toContain('class GetXResponse(TypedDict, total=False):\n    id: str');
  });

  it('preserves requiredness, splitting required and optional keys', () => {
    const output = generator.generate({
      spec: {
        paths: {
          '/x': {
            get: {
              responses: {
                '200': {
                  content: {
                    'application/json': {
                      schema: {
                        type: 'object',
                        required: ['request-id', 'status'],
                        properties: {
                          'request-id': { type: 'string' },
                          status: { type: 'string' },
                          'next-page': { type: 'string' },
                          class: { type: 'string' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    expect(output).toContain(
      '_GetXResponseRequired = TypedDict("_GetXResponseRequired", {"request-id": str, "status": str})',
    );
    expect(output).toContain(
      '_GetXResponseOptional = TypedDict("_GetXResponseOptional", {"next-page": str, "class": str}, total=False)',
    );
    expect(output).toContain('class GetXResponse(_GetXResponseRequired, _GetXResponseOptional):');
  });

  it('emits JSON bodies only for POST, PUT and PATCH', () => {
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

    expect(output.match(/json=/g)).toHaveLength(3);
    expect(output).toContain('json={}');
  });

  it('emits raise_for_status() for a 204 no-content response instead of calling json()', () => {
    const output = generator.generate({
      spec: {
        servers: [{ url: 'https://api.example.com' }],
        paths: {
          '/items/{id}': {
            delete: {
              summary: 'Delete item',
              parameters: [{ name: 'id', in: 'path', example: 'abc' }],
              responses: {
                '204': { description: 'No Content' },
              },
            },
          },
        },
      },
    });

    expect(output).toContain('response.raise_for_status()');
    expect(output).not.toContain('response.json()');
  });
});

/**
 * Compiles generated Python with the interpreter and reads back every
 * `requests.<method>(...)` call's URL, `params=` and `json=` with
 * ast.literal_eval. The code is parsed, never executed, so no request is made.
 */
const READ_REQUESTS = `
import ast, json, sys
source = sys.stdin.read()
tree = ast.parse(source)
compile(tree, "<generated>", "exec")
calls = []
for node in ast.walk(tree):
    if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
            and isinstance(node.func.value, ast.Name) and node.func.value.id == "requests"):
        call = {"line": node.lineno, "method": node.func.attr, "url": ast.literal_eval(node.args[0])}
        for keyword in node.keywords:
            if keyword.arg in ("params", "json"):
                call[keyword.arg] = ast.literal_eval(keyword.value)
        calls.append(call)
calls.sort(key=lambda call: call.pop("line"))
print(json.dumps(calls))
`;

function readRequests(source: string): unknown {
  const result = spawnSync('python3', ['-I', '-c', READ_REQUESTS], {
    input: source,
    encoding: 'utf8',
  });
  if (result.error) {
    throw new Error(`python3 is required to compile the generated sample: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`generated Python did not compile:\n${result.stderr}\n${source}`);
  }
  return JSON.parse(result.stdout);
}

describe('PythonGenerator literals compile as Python (#765)', () => {
  const quoted = 'He said "hi", it\'s C:\\temp\\new\n\ttab é ✓ 😀';
  const tags = ['a', null, true, false, 1.5, { deep: [false, null] }];
  const meta = { nested: { list: [1, 'two', null], flag: false }, empty: {}, none: null };

  const fixtures: OpenApiSpec = {
    servers: [{ url: 'https://api.example.com' }],
    paths: {
      '/widgets/{id}': {
        get: {
          parameters: [
            { name: 'id', in: 'path', example: 'w"1' },
            { name: 'active', in: 'query', example: true },
            { name: 'archived', in: 'query', example: false },
            { name: 'q', in: 'query', example: quoted },
          ],
        },
        post: {
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    enabled: { type: 'boolean', example: true },
                    archived: { type: 'boolean' },
                    parent: { type: 'string', example: null },
                    tags: { type: 'array', example: tags },
                    meta: { type: 'object', example: meta },
                    quoted: { type: 'string', example: quoted },
                  },
                },
              },
            },
          },
        },
      },
    },
  };

  it('emits True, False and None instead of JSON tokens', () => {
    const output = new PythonGenerator().generate({ spec: fixtures });

    expect(output).toContain('"enabled": True');
    expect(output).toContain('"archived": False');
    expect(output).toContain('"parent": None');
    expect(output).not.toMatch(/:\s*(true|false|null)\b/);
  });

  it('compiles, and every literal reads back as the original fixture value', () => {
    const output = new PythonGenerator().generate({ spec: fixtures });

    expect(readRequests(output)).toEqual([
      {
        method: 'get',
        url: 'https://api.example.com/widgets/w"1',
        params: { active: true, archived: false, q: quoted },
      },
      {
        method: 'post',
        // The path parameter is declared on the GET operation only.
        url: 'https://api.example.com/widgets/{id}',
        json: { enabled: true, archived: false, parent: null, tags, meta, quoted },
      },
    ]);
  });

  it('compiles the samples for the bundled fluxa and crowdpay specs', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    for (const name of ['fluxa', 'crowdpay']) {
      const bundled = JSON.parse(
        fs.readFileSync(path.join(__dirname, '..', 'specs', `${name}.json`), 'utf8'),
      ) as OpenApiSpec;
      const calls = readRequests(new PythonGenerator().generate({ spec: bundled }));
      expect(Array.isArray(calls) && calls.length > 0).toBe(true);
    }
  });
});
