import * as fs from 'fs';
import * as path from 'path';
import { NotFoundException } from '@nestjs/common';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import { GenerateSdkDto } from './dto/generate-sdk.dto';
import { OpenApiSpec, operationsFor } from './generators/types';
import { SdkgenService } from './sdkgen.service';

/**
 * `endpoint` selects one path of the bundled spec (#771). These run against
 * the real bundled specs, not a mocked file system, so they also prove the
 * documented example in docs/api-reference.md.
 */
describe('SdkgenService endpoint selection (#771)', () => {
  const service = new SdkgenService();

  const generationError = (endpoint: string): NotFoundException => {
    try {
      service.generate({ spec: 'fluxa', language: 'typescript', endpoint });
    } catch (error) {
      return error as NotFoundException;
    }
    throw new Error(`expected "${endpoint}" to be rejected`);
  };

  it.each(['typescript', 'python', 'go', 'curl'])(
    'rejects an unknown path for %s instead of returning a preamble with no operations',
    (language) => {
      expect(() =>
        service.generate({ spec: 'fluxa', language, endpoint: '/v1/does-not-exist' }),
      ).toThrow(NotFoundException);
    },
  );

  it('explains how to fix an unknown path and suggests similar ones', () => {
    const error = generationError('/v1/transfer');

    expect(error).toBeInstanceOf(NotFoundException);
    expect(error.getStatus()).toBe(404);
    expect(error.message).toBe(
      'Endpoint "/v1/transfer" is not a path in the fluxa spec. Pass a path exactly as the spec ' +
        'lists it (for example "/v1/transfers", "/v1/transfers/batch", ' +
        '"/v1/transfers/batch/{batchId}", "/v1/transfers/batch/{batchId}/export", ' +
        '"/v1/transfers/{id}"), or omit endpoint to generate the full SDK.',
    );
  });

  it('treats a full URL as an unknown path, since endpoint is a spec path', () => {
    expect(generationError('https://api.example.com').message).toMatch(
      /^Endpoint "https:\/\/api\.example\.com" is not a path in the fluxa spec\./,
    );
  });

  it('matches the 404 example documented in docs/api-reference.md', () => {
    const doc = fs.readFileSync(
      path.join(__dirname, '..', '..', '..', '..', '..', 'docs', 'api-reference.md'),
      'utf8',
    );
    const documented = doc.match(/"message": "(Endpoint \\"\/v1\/transfer\\"[^\n]*)",\n/);
    expect(documented).not.toBeNull();
    expect(JSON.parse(`"${documented![1]}"`)).toBe(generationError('/v1/transfer').message);
  });

  it('generates only the operations of a known path', () => {
    const code = service.generate({ spec: 'fluxa', language: 'curl', endpoint: '/v1/transfers' });

    expect(code).toContain('/v1/transfers');
    expect(code).not.toContain('/v1/wallets');
    expect(code).not.toContain('/v1/transfers/batch');
  });

  it.each([undefined, ''])('generates the full SDK when endpoint is %p', (endpoint) => {
    const full = service.generate({ spec: 'fluxa', language: 'curl', endpoint });

    expect(full).toBe(service.generate({ spec: 'fluxa', language: 'curl' }));
    expect(full).toContain('/v1/transfers');
    expect(full).toContain('/v1/wallets');
  });

  it('filters operationsFor by exact OpenAPI path key and rejects server URLs (#772)', () => {
    const fluxa = JSON.parse(
      fs.readFileSync(path.join(__dirname, 'specs', 'fluxa.json'), 'utf8'),
    ) as OpenApiSpec;
    const serverUrl = fluxa.servers![0].url;

    const filtered = operationsFor({ spec: fluxa, endpoint: '/v1/transfers' });
    expect(filtered.map((entry) => entry.method)).toEqual(['get', 'post']);
    expect(filtered.every((entry) => entry.path === '/v1/transfers')).toBe(true);

    expect(operationsFor({ spec: fluxa, endpoint: serverUrl })).toEqual([]);
    expect(() =>
      service.generate({ spec: 'fluxa', language: 'typescript', endpoint: serverUrl }),
    ).toThrow(NotFoundException);

    const unfiltered = operationsFor({ spec: fluxa });
    expect(unfiltered.length).toBeGreaterThan(filtered.length);
  });

  it('keeps docs/api-reference.md and GenerateSdkDto Swagger metadata aligned (#772)', () => {
    const fluxa = JSON.parse(
      fs.readFileSync(path.join(__dirname, 'specs', 'fluxa.json'), 'utf8'),
    ) as OpenApiSpec;
    const doc = fs
      .readFileSync(
        path.join(__dirname, '..', '..', '..', '..', '..', 'docs', 'api-reference.md'),
        'utf8',
      )
      .replace(/\r\n/g, '\n');

    const section = doc.match(/#### POST `\/sdkgen\/generate`([\s\S]*?)\n---/);
    expect(section).not.toBeNull();
    const bodies = [...section![1].matchAll(/-d '(\{[\s\S]*?\})'/g)].map(
      (match) => JSON.parse(match[1]) as { spec: string; language: string; endpoint?: string },
    );

    const filteredRequest = bodies.find((body) => body.endpoint !== undefined);
    const omittedRequest = bodies.find((body) => !('endpoint' in body));
    expect(filteredRequest).toBeDefined();
    expect(omittedRequest).toBeDefined();
    expect(Object.keys(fluxa.paths)).toContain(filteredRequest!.endpoint);
    expect(filteredRequest!.endpoint).not.toMatch(/^https?:\/\//);
    expect(section![1]).toMatch(/`paths` object/);
    expect(section![1]).toMatch(/Do not pass a complete URL, server base URL/i);
    expect(section![1]).toMatch(/Omitting `endpoint`/);

    const metadata = Reflect.getMetadata(
      DECORATORS.API_MODEL_PROPERTIES,
      GenerateSdkDto.prototype,
      'endpoint',
    ) as { example?: string; required?: boolean; description?: string };
    expect(metadata).toMatchObject({
      example: filteredRequest!.endpoint,
      required: false,
    });
    expect(metadata.description).toMatch(/OpenAPI path filter/i);
    expect(metadata.description).toMatch(/paths object/i);
    expect(metadata.description).toMatch(/not a base URL, server URL/i);
    expect(metadata.description).toMatch(/Omit it/i);
  });
});
