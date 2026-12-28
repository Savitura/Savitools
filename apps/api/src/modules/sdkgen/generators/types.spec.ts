import { allocateResponseTypeNames, operationsFor, responseNameKey, responseSchema } from './types';
import { CurlGenerator } from './curl.generator';
import { GoGenerator } from './go.generator';
import { JavaScriptGenerator } from './javascript.generator';
import { PythonGenerator } from './python.generator';
import { TypeScriptGenerator } from './typescript.generator';

describe('responseSchema (#776)', () => {
  it('returns undefined for error-only operations instead of picking 4xx/5xx', () => {
    const schema = responseSchema({
      responses: {
        '400': {
          content: {
            'application/json': {
              schema: { type: 'object', properties: { error: { type: 'string' } } },
            },
          },
        },
        '500': {
          content: {
            'application/json': {
              schema: { type: 'object', properties: { message: { type: 'string' } } },
            },
          },
        },
      },
    } as never);
    expect(schema).toBeUndefined();
  });

  it('selects explicit 2xx, wildcard 2XX, and default responses', () => {
    const explicit = responseSchema({
      responses: {
        '201': { content: { 'application/json': { schema: { type: 'string' } } } },
      },
    } as never);
    expect(explicit).toEqual({ type: 'string' });

    const wildcard = responseSchema({
      responses: {
        '2XX': { content: { 'application/json': { schema: { type: 'number' } } } },
      },
    } as never);
    expect(wildcard).toEqual({ type: 'number' });

    const fallback = responseSchema({
      responses: {
        '404': { content: { 'application/json': { schema: { type: 'object' } } } },
        default: { content: { 'application/json': { schema: { type: 'boolean' } } } },
      },
    } as never);
    expect(fallback).toEqual({ type: 'boolean' });
  });
});

describe('shared OpenAPI path parameters (#891)', () => {
  const spec = {
    servers: [{ url: 'https://api.example.com' }],
    paths: {
      '/items/{id}': {
        parameters: [
          { name: 'id', in: 'path' as const, required: true, example: 'widget-42' },
          { name: 'q', in: 'query' as const, example: 'shared-q' },
        ],
        get: {
          summary: 'Read item',
          parameters: [
            { name: 'q', in: 'query' as const, example: 'op-q' },
            { name: 'limit', in: 'query' as const, example: '10' },
          ],
        },
        post: {
          summary: 'Create item',
        },
      },
    },
  };

  it('merges shared parameters by name and location so samples resolve route values', () => {
    const get = operationsFor({ spec }).find((entry) => entry.method === 'get');

    expect(get?.operation.parameters).toEqual([
      { name: 'id', in: 'path', required: true, example: 'widget-42' },
      { name: 'q', in: 'query', example: 'op-q' },
      { name: 'limit', in: 'query', example: '10' },
    ]);
  });

  it('inherits shared parameters for operations that declare none', () => {
    const post = operationsFor({ spec }).find((entry) => entry.method === 'post');

    expect(post?.operation.parameters).toEqual([
      { name: 'id', in: 'path', required: true, example: 'widget-42' },
      { name: 'q', in: 'query', example: 'shared-q' },
    ]);
  });

  it('uses shared path ids and operation-overridden queries in every generator', () => {
    const curl = new CurlGenerator().generate({ spec });
    expect(curl).toContain('https://api.example.com/items/widget-42?q=op-q&limit=10');
    expect(curl).toContain('https://api.example.com/items/widget-42?q=shared-q');

    const ts = new TypeScriptGenerator().generate({ spec });
    expect(ts).toContain('https://api.example.com/items/widget-42');
    expect(ts).toContain('"q": "op-q"');
    expect(ts).toContain('"limit": "10"');

    const js = new JavaScriptGenerator().generate({ spec });
    expect(js).toContain('https://api.example.com/items/widget-42');
    expect(js).toContain('"q": "op-q"');

    const python = new PythonGenerator().generate({ spec });
    expect(python).toContain('https://api.example.com/items/widget-42');
    expect(python).toContain('"q": "op-q"');

    const go = new GoGenerator().generate({ spec });
    expect(go).toContain('https://api.example.com/items/widget-42');
    expect(go).toContain('params.Set("q", "op-q")');
    expect(go).toContain('params.Set("limit", "10")');
  });
});

describe('allocateResponseTypeNames', () => {
  it('gives colliding normalized paths distinct response type names in operation order', () => {
    const operations = operationsFor({
      spec: {
        paths: {
          '/widgets/foo-bar': {
            get: {
              responses: { '200': { content: { 'application/json': { schema: { type: 'string' } } } } },
            },
          },
          '/widgets/foo_bar': {
            get: {
              responses: { '200': { content: { 'application/json': { schema: { type: 'integer' } } } } },
            },
          },
          '/widgets/foo.bar': {
            get: {
              responses: { '200': { content: { 'application/json': { schema: { type: 'boolean' } } } } },
            },
          },
        },
      },
    });
    const spec = {
      paths: {
        '/widgets/foo-bar': {
          get: { responses: { '200': { content: { 'application/json': { schema: { type: 'string' } } } } } },
        },
        '/widgets/foo_bar': {
          get: { responses: { '200': { content: { 'application/json': { schema: { type: 'integer' } } } } } },
        },
        '/widgets/foo.bar': {
          get: { responses: { '200': { content: { 'application/json': { schema: { type: 'boolean' } } } } } },
        },
      },
    };
    const names = allocateResponseTypeNames(operations, spec);
    expect(names.get(responseNameKey('get', '/widgets/foo-bar'))).toBe('GetWidgetsFooBarResponse');
    expect(names.get(responseNameKey('get', '/widgets/foo_bar'))).toBe('GetWidgetsFooBarResponse2');
    expect(names.get(responseNameKey('get', '/widgets/foo.bar'))).toBe('GetWidgetsFooBarResponse3');
  });

  it('does not consume a name for an operation without a response schema', () => {
    const spec = {
      paths: {
        '/a-b': { get: {} },
        '/a_b': { get: { responses: { '200': { content: { 'application/json': { schema: { type: 'string' } } } } } } },
      },
    };
    const operations = operationsFor({ spec });
    const names = allocateResponseTypeNames(operations, spec);
    expect(names.has(responseNameKey('get', '/a-b'))).toBe(false);
    expect(names.get(responseNameKey('get', '/a_b'))).toBe('GetABResponse');
  });
});
