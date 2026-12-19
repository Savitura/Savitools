import { readFileSync } from 'fs';
import { join } from 'path';
import { ExecutionContext, ValidationPipe, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { PlaygroundController } from './playground.controller';
import { PlaygroundService, maskApiKey } from './playground.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ApiKeyProvider } from './entities/api-key.entity';
import { VALIDATION_PIPE_OPTIONS } from '../../config/validation-pipe.config';
import {
  API_DEFAULT_VERSION,
  API_GLOBAL_PREFIX,
  API_PREFIX_EXCLUSIONS,
} from '../../contracts/api-contract';

/**
 * The Playground examples in docs/api-reference.md (#786) are sent through the
 * real controller, the production ValidationPipe options and the URI
 * versioning, so a request or response shape that drifts from
 * PlaygroundController and its DTOs fails here.
 */
const doc = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', 'docs', 'api-reference.md'),
  'utf8',
);
const playgroundDocs = doc.slice(
  doc.indexOf('### Playground (API Proxy & Key Management)'),
  doc.indexOf('### Workspaces (User State Persistence)'),
);

/** The section of one documented endpoint, from its heading to the next `---`. */
function endpointSection(heading: string): string {
  const start = playgroundDocs.indexOf(`#### ${heading}`);
  if (start === -1) throw new Error(`No "${heading}" section in the Playground docs`);
  const end = playgroundDocs.indexOf('\n---', start);
  return playgroundDocs.slice(start, end === -1 ? undefined : end);
}

/** The JSON passed to `-d '...'` in the section's curl example. */
function requestBody(section: string): Record<string, unknown> {
  const match = section.match(/-d '(\{[\s\S]*?\})'/);
  if (!match) throw new Error('No curl -d body in section');
  return JSON.parse(match[1]);
}

/** The first ```json block after `**Response (<status>):**`. */
function documentedResponse(section: string): { status: number; json: string } {
  const match = section.match(/\*\*Response \((\d{3})\):\*\*[\s\S]*?```json\n([\s\S]*?)```/);
  if (!match) throw new Error('No documented response in section');
  return { status: Number(match[1]), json: match[2] };
}

describe('Playground API reference examples (#786)', () => {
  let app: NestFastifyApplication;
  const service = {
    getSpec: jest.fn(),
    proxyRequest: jest.fn(),
    saveKey: jest.fn(),
    listKeys: jest.fn(),
    updateKey: jest.fn(),
  };
  const user = { id: 'user-uuid-1' };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PlaygroundController],
      providers: [{ provide: PlaygroundService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          context.switchToHttp().getRequest().user = user;
          return true;
        },
      })
      .compile();

    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.setGlobalPrefix(API_GLOBAL_PREFIX, { exclude: [...API_PREFIX_EXCLUSIONS] });
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: API_DEFAULT_VERSION });
    app.useGlobalPipes(new ValidationPipe(VALIDATION_PIPE_OPTIONS));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => jest.clearAllMocks());

  it('names only providers that ApiKeyProvider defines', () => {
    const providers = [...playgroundDocs.matchAll(/"provider": "([^"]+)"/g)].map((m) => m[1]);
    const specProviders = [...playgroundDocs.matchAll(/\/playground\/spec\/([a-z]+)/g)].map(
      (m) => m[1],
    );

    expect(providers.length).toBeGreaterThan(0);
    for (const provider of [...providers, ...specProviders]) {
      expect(Object.values(ApiKeyProvider)).toContain(provider);
    }
    expect(playgroundDocs).not.toMatch(/stripe/i);
  });

  it('the proxy example passes validation and documents the real response fields', async () => {
    const section = endpointSection('POST `/playground/proxy`');
    const body = requestBody(section);
    const providerResult = {
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: { rate: '34.5025000' },
      latencyMs: 142,
    };
    service.proxyRequest.mockResolvedValue(providerResult);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/playground/proxy',
      payload: body,
    });

    const documented = documentedResponse(section);
    expect(response.statusCode).toBe(documented.status);
    expect(service.proxyRequest).toHaveBeenCalledWith(user.id, body);
    // A read-only request: GET without a body.
    expect(body).toMatchObject({ provider: 'fluxa', method: 'GET' });
    expect(body).not.toHaveProperty('body');
    for (const field of Object.keys(response.json())) {
      expect(documented.json).toContain(`"${field}":`);
    }
    expect(documented.json).not.toContain('statusCode');
  });

  it('the old params field is rejected, which is why the example uses query', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/playground/proxy',
      payload: { provider: 'fluxa', method: 'GET', path: '/v1/fx/rates', params: {} },
    });

    expect(response.statusCode).toBe(400);
    expect(service.proxyRequest).not.toHaveBeenCalled();
  });

  it('the spec example returns the documented status and shape', async () => {
    const section = endpointSection('GET `/playground/spec/:provider`');
    const url = section.match(
      /curl (http:\/\/localhost:3001)?(\/api\/v1\/playground\/spec\/[a-z]+)/,
    )![2];
    service.getSpec.mockResolvedValue({ openapi: '3.0.0' });

    const response = await app.inject({ method: 'GET', url });

    const documented = documentedResponse(section);
    expect(response.statusCode).toBe(documented.status);
    expect(response.json()).toEqual({ provider: 'fluxa', spec: { openapi: '3.0.0' } });
    expect(documented.json).toContain('"provider": "fluxa"');
  });

  it.each([
    ['POST `/playground/keys`', 'POST', '/api/v1/playground/keys', 'saveKey'],
    ['PUT `/playground/keys/:id`', 'PUT', '/api/v1/playground/keys/key-123', 'updateKey'],
  ] as const)('the %s example passes validation', async (heading, method, url, handler) => {
    const section = endpointSection(heading);
    const saved = { id: 'key-123', label: 'Fluxa Test Key', provider: 'fluxa' };
    service[handler].mockResolvedValue(saved);

    const response = await app.inject({ method, url, payload: requestBody(section) });

    const documented = documentedResponse(section);
    expect(response.statusCode).toBe(documented.status);
    expect(JSON.parse(documented.json)).toEqual(response.json());
  });

  it('the list-keys example has the fields listKeys returns', async () => {
    const section = endpointSection('GET `/playground/keys`');
    const documented = documentedResponse(section);
    const listed = JSON.parse(documented.json);
    service.listKeys.mockResolvedValue(listed);

    const response = await app.inject({ method: 'GET', url: '/api/v1/playground/keys' });

    expect(response.statusCode).toBe(documented.status);
    expect(Array.isArray(listed)).toBe(true);
    expect(Object.keys(listed[0]).sort()).toEqual(
      ['createdAt', 'id', 'label', 'maskedKey', 'provider'].sort(),
    );
    expect(maskApiKey('YOUR_FLUXA_API_KEY')).toBe(listed[0].maskedKey);
  });
});
