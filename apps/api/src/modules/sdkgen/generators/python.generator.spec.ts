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

  it('emits the authentication header and escapes the URL as a Python literal', () => {
    const output = generator.generate({ spec });

    expect(output).toContain('import requests');
    expect(output).toContain('API_KEY = os.environ.get("API_KEY", "")');
    expect(output).toContain('headers = {"Authorization": f"Bearer {API_KEY}"}');
    expect(output).toContain(
      String.raw`requests.get("https://api.example.com/items/a\\"b/c", headers=headers, params={"q": "a b&c/d"})`,
    );
  });

  it('serializes JSON body values with Python escaping for quotes and backslashes', () => {
    const output = generator.generate({ spec });

    expect(output).toContain(String.raw`json={"note": "a\'b\\\\c<tag>", "count": 0}`);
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
    expect(output).toContain(
      'class GetXResponse(_GetXResponseRequired, _GetXResponseOptional):',
    );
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
});
