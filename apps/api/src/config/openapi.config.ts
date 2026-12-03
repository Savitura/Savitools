import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

/** Name of the shared error-envelope schema in `components.schemas`. */
export const API_ERROR_ENVELOPE_SCHEMA = 'ApiErrorEnvelope';

/** `$ref` every documented 4xx/5xx response points at. */
export const API_ERROR_ENVELOPE_REF = `#/components/schemas/${API_ERROR_ENVELOPE_SCHEMA}`;

/**
 * OpenAPI shape of `ApiErrorEnvelope` (see `common/filters/api-exception.filter.ts`).
 * The global `ApiExceptionFilter` renders every failing response with it.
 */
const API_ERROR_ENVELOPE_SCHEMA_OBJECT = {
  type: 'object',
  required: ['statusCode', 'message', 'error', 'path', 'timestamp', 'requestId'],
  properties: {
    statusCode: { type: 'integer', example: 400 },
    message: {
      oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
      example: 'Validation failed',
    },
    error: { type: 'string', example: 'Bad Request' },
    code: { type: 'string', nullable: true },
    path: { type: 'string', example: '/api/v1/health' },
    timestamp: { type: 'string', format: 'date-time' },
    requestId: { type: 'string' },
    details: { type: 'object', additionalProperties: true, nullable: true },
  },
} as const;

type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete' | 'head' | 'options' | 'trace';
const HTTP_METHODS: readonly HttpMethod[] = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'head',
  'options',
  'trace',
];

interface ResponseLike {
  description?: string;
  content?: Record<string, { schema?: unknown }>;
}

function isErrorStatus(code: string): boolean {
  const status = Number(code);
  return Number.isInteger(status) && status >= 400 && status < 600;
}

function errorContent(): Record<string, { schema: { $ref: string } }> {
  return { 'application/json': { schema: { $ref: API_ERROR_ENVELOPE_REF } } };
}

/** The base document metadata shared by `main.ts` and the contract tests. */
export function buildOpenApiConfig(): Omit<OpenAPIObject, 'paths'> {
  return new DocumentBuilder()
    .setTitle('SaviTools API')
    .setDescription('Developer infrastructure for the Stellar ecosystem')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
}

/**
 * Wires the standardized error envelope into a generated document:
 *
 * - registers the `ApiErrorEnvelope` component schema;
 * - points every documented 4xx/5xx response that has no body schema at it;
 * - documents the `500` the global exception filter can return on every route.
 *
 * Route-specific 4xx responses still have to be declared on the controller;
 * this only guarantees they (and the universal 500) carry the shared schema.
 */
export function applyStandardErrorResponses<T extends OpenAPIObject>(document: T): T {
  document.components = document.components ?? {};
  document.components.schemas = {
    ...(document.components.schemas ?? {}),
    [API_ERROR_ENVELOPE_SCHEMA]: API_ERROR_ENVELOPE_SCHEMA_OBJECT as never,
  };

  for (const pathItem of Object.values(document.paths ?? {})) {
    for (const method of HTTP_METHODS) {
      const operation = pathItem?.[method];
      if (!operation) continue;

      const responses = (operation.responses ?? {}) as Record<string, ResponseLike>;
      for (const [code, response] of Object.entries(responses)) {
        if (!isErrorStatus(code) || !response) continue;
        const hasSchema = Object.values(response.content ?? {}).some((media) => media?.schema);
        if (!hasSchema) {
          response.content = { ...(response.content ?? {}), ...errorContent() };
        }
      }

      if (!responses['500']) {
        responses['500'] = {
          description: 'Unexpected server error (standard error envelope)',
          content: errorContent(),
        };
      }
      operation.responses = responses as typeof operation.responses;
    }
  }

  return document;
}

/** Generates the API's OpenAPI document exactly as it is served at `/docs`. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  return applyStandardErrorResponses(SwaggerModule.createDocument(app, buildOpenApiConfig()));
}
