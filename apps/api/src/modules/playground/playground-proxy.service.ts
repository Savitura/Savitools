import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiKey, ApiKeyProvider } from './entities/api-key.entity';
import { ProxyRequestDto } from './dto/proxy-request.dto';
import { AuthService } from '../auth/auth.service';
import {
  assertRelativePath,
  assertSafeDestination,
  MAX_SAFE_REDIRECTS,
} from '../../common/ssrf-guard';
import { PlaygroundApiKeyService } from './playground-api-key.service';
import { PlaygroundHistoryService } from './playground-history.service';
import { resolveProviderBaseUrl } from './playground-provider-config';
import { ProxyResult } from './playground.types';

/** Maximum response size in bytes (10MB) */
export const MAX_RESPONSE_SIZE = 10 * 1024 * 1024;

/**
 * Outbound proxy execution for the playground.
 *
 * Owns resolving the target base URL, injecting the user's API key (stored
 * key first, vault/connected-account fallback second), SSRF-safe fetching
 * with manual redirect handling, and size-limited response reading. It
 * delegates key decryption to {@link PlaygroundApiKeyService} and history
 * recording to {@link PlaygroundHistoryService}; it knows nothing about
 * OpenAPI spec ingestion.
 */
@Injectable()
export class PlaygroundProxyService {
  private readonly logger = new Logger(PlaygroundProxyService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly authService: AuthService,
    private readonly apiKeyService: PlaygroundApiKeyService,
    private readonly historyService: PlaygroundHistoryService,
  ) {}

  async proxyRequest(userId: string, dto: ProxyRequestDto): Promise<ProxyResult> {
    let baseUrl: string | null;
    let key: ApiKey | null;

    if (dto.provider === ApiKeyProvider.CUSTOM) {
      key = await this.apiKeyService.findUserKey(userId, dto.provider);
      if (!key) {
        throw new NotFoundException(
          `No ${dto.provider} API key stored. Save one in Playground → Key Manager or the Vault first.`,
        );
      }
      baseUrl = resolveProviderBaseUrl(this.configService, dto.provider, key.providerOrigin);
      if (!baseUrl) {
        throw new BadRequestException(`${dto.provider} provider origin is not configured`);
      }
    } else {
      baseUrl = resolveProviderBaseUrl(this.configService, dto.provider);
      if (!baseUrl) {
        if (dto.provider === ApiKeyProvider.FLUXA) {
          return {
            status: 200,
            headers: { 'content-type': 'application/json' },
            body: {
              mock: true,
              provider: 'fluxa',
              message: 'Fluxa API is not hosted publicly yet. This is a local sandbox response.',
              path: dto.path,
              method: dto.method,
              timestamp: new Date().toISOString(),
            },
            latencyMs: 12,
          };
        }
        throw new BadRequestException(`${dto.provider} API URL is not configured`);
      }

      key = await this.apiKeyService.findUserKey(userId, dto.provider);
      if (!key) {
        // Fall back to the vault / connected accounts for key injection
        const vaultKey = await this.authService.resolveKey(userId, dto.provider);
        if (!vaultKey) {
          throw new NotFoundException(
            `No ${dto.provider} API key stored. Save one in Playground → Key Manager or the Vault first.`,
          );
        }
        return this.executeProxyRequest(userId, dto, vaultKey, baseUrl);
      }
    }

    if (!baseUrl) {
      throw new BadRequestException(`${dto.provider} API URL is not configured`);
    }

    const decryptedKey = await this.apiKeyService.decryptAndUpgrade(userId, key!);
    return this.executeProxyRequest(userId, dto, decryptedKey, baseUrl);
  }

  private async executeProxyRequest(
    userId: string,
    dto: ProxyRequestDto,
    apiKey: string,
    baseUrl: string,
  ): Promise<ProxyResult> {
    assertRelativePath(dto.path);

    const url = new URL(dto.path, baseUrl);
    if (dto.query) {
      for (const [key, value] of Object.entries(dto.query)) {
        url.searchParams.set(key, value);
      }
    }

    const allowedOrigins = [new URL(baseUrl).origin];
    await assertSafeDestination(url, allowedOrigins);

    const headers: Record<string, string> = {
      Accept: 'application/json',
      ...dto.headers,
    };
    delete headers.authorization;

    if (dto.body && dto.method !== 'GET' && dto.method !== 'HEAD') {
      headers['Content-Type'] = 'application/json';
    }

    const start = Date.now();

    let response: Response;
    let target = url;
    try {
      const requestInit = {
        method: dto.method.toUpperCase(),
        headers: {
          ...headers,
          Authorization: `Bearer ${apiKey}`,
        },
        body:
          dto.body && dto.method !== 'GET' && dto.method !== 'HEAD'
            ? JSON.stringify(dto.body)
            : undefined,
        signal: AbortSignal.timeout(30_000),
        redirect: 'manual' as const,
      };

      response = await fetch(target.toString(), requestInit);

      let hops = 0;
      while (
        [301, 302, 303, 307, 308].includes(response.status) &&
        response.headers.has('location')
      ) {
        if (++hops > MAX_SAFE_REDIRECTS) {
          throw new BadGatewayException(`Too many redirects from ${dto.provider}`);
        }

        const location = response.headers.get('location')!;
        target = new URL(location, target);
        await assertSafeDestination(target, allowedOrigins);

        response = await fetch(target.toString(), {
          ...requestInit,
          // Redirects for non-GET/HEAD methods should be re-issued as GET
          // per the 303 spec, and it's the safer default for the rest too.
          method: response.status === 303 ? 'GET' : requestInit.method,
          body: response.status === 303 ? undefined : requestInit.body,
        });
      }
    } catch (error) {
      if (error instanceof BadGatewayException || error instanceof BadRequestException) {
        throw error;
      }
      throw new BadGatewayException(`Request to ${dto.provider} failed: ${error}`);
    }

    const latencyMs = Date.now() - start;

    // Check response size before reading body
    const contentLength = response.headers.get('content-length');
    if (contentLength && parseInt(contentLength, 10) > MAX_RESPONSE_SIZE) {
      throw new BadGatewayException(
        `Response from ${dto.provider} exceeds maximum size limit (${MAX_RESPONSE_SIZE} bytes)`,
      );
    }

    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      responseHeaders[key] = value;
    });

    let body: unknown;
    const contentType = response.headers.get('content-type') ?? '';

    try {
      if (contentType.includes('application/json')) {
        // Read response with size limit
        const text = await this.readResponseWithLimit(response, MAX_RESPONSE_SIZE);
        body = JSON.parse(text);
      } else {
        body = await this.readResponseWithLimit(response, MAX_RESPONSE_SIZE);
      }
    } catch (error) {
      if (error instanceof BadGatewayException) {
        throw error;
      }
      throw new BadGatewayException(`Failed to read response from ${dto.provider}: ${error}`);
    }

    this.logger.log(
      `[proxy] ${dto.provider} ${dto.method} ${dto.path} → ${response.status} (${latencyMs}ms)`,
    );

    await this.historyService.recordHistory(userId, dto, {
      status: response.status,
      headers: responseHeaders,
      body,
      latencyMs,
    });

    return {
      status: response.status,
      headers: responseHeaders,
      body,
      latencyMs,
    };
  }

  /**
   * Read response body with size limit enforcement.
   * Throws BadGatewayException if response exceeds MAX_RESPONSE_SIZE.
   */
  private async readResponseWithLimit(response: Response, maxSize: number): Promise<string> {
    const reader = response.body?.getReader();
    if (!reader) {
      return '';
    }

    const chunks: Uint8Array[] = [];
    let totalSize = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        if (value) {
          totalSize += value.length;

          if (totalSize > maxSize) {
            reader.cancel();
            throw new BadGatewayException(`Response exceeds maximum size limit (${maxSize} bytes)`);
          }

          chunks.push(value);
        }
      }

      // Combine all chunks into a single Uint8Array
      const combined = new Uint8Array(totalSize);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.length;
      }

      // Decode as UTF-8 text
      return new TextDecoder().decode(combined);
    } finally {
      reader.releaseLock();
    }
  }
}
