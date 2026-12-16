import { responseSchema } from './types';

describe('responseSchema (#776)', () => {
  it('returns undefined for error-only operations instead of picking 4xx/5xx', () => {
    const schema = responseSchema({
      responses: {
        '400': {
          content: {
            'application/json': { schema: { type: 'object', properties: { error: { type: 'string' } } } },
          },
        },
        '500': {
          content: {
            'application/json': { schema: { type: 'object', properties: { message: { type: 'string' } } } },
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
