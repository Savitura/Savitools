import * as fs from 'fs';
import * as path from 'path';
import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BoundedTtlMap } from '../../common/bounded-ttl-map';
import { ApiKeyProvider } from './entities/api-key.entity';
import { resolveProviderBaseUrl } from './playground-provider-config';

interface CachedSpec {
  spec: Record<string, unknown>;
  fetchedAt: number;
}

/**
 * One entry per provider, plus headroom for the custom-provider origin split.
 * A stale copy outlives its freshness window (see `specCache`).
 */
const MAX_CACHED_SPECS = 32;
const CACHED_SPEC_STALE_WINDOWS = 10;

/** Default playground spec cache TTL (1 hour). */
export const DEFAULT_SPEC_TTL_MS = 3_600_000;

/**
 * Parse `PLAYGROUND_SPEC_TTL_MS` into a number. Env values are strings, so a
 * raw `get<number>()` would silently yield `NaN`. An absent value falls back to
 * the default; anything else must be a positive integer (startup validation
 * rejects invalid values at boot, and this throws as a defensive backstop).
 */
export function parseSpecTtlMs(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') {
    return DEFAULT_SPEC_TTL_MS;
  }

  const invalid = (): never => {
    throw new Error(
      `PLAYGROUND_SPEC_TTL_MS must be a positive integer number of milliseconds (received "${raw}")`,
    );
  };

  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw > 0 ? raw : invalid();
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      return invalid();
    }
    const parsed = Number(trimmed);
    return parsed > 0 ? parsed : invalid();
  }

  return invalid();
}

/**
 * OpenAPI spec ingestion for the playground.
 *
 * Owns the provider-spec cache (freshness window + stale-on-refresh-failure
 * fallback) and the bundled-spec fallback. It knows nothing about outbound
 * proxying or API-key/history persistence.
 */
@Injectable()
export class PlaygroundSpecService {
  private readonly logger = new Logger(PlaygroundSpecService.name);
  /**
   * Provider OpenAPI documents, keyed by provider. The freshness window is
   * `specTtlMs` and is checked per read; the map itself is bounded and keeps a
   * stale copy for a few windows, which is what the refresh-failure fallback
   * below serves (Savitura/Savitools#291).
   */
  private readonly specCache: BoundedTtlMap<string, CachedSpec>;
  private readonly specTtlMs: number;

  constructor(private readonly configService: ConfigService) {
    this.specTtlMs = parseSpecTtlMs(this.configService.get('PLAYGROUND_SPEC_TTL_MS'));
    this.specCache = new BoundedTtlMap({
      maxEntries: MAX_CACHED_SPECS,
      ttlMs: this.specTtlMs * CACHED_SPEC_STALE_WINDOWS,
    });
  }

  async getSpec(provider: ApiKeyProvider): Promise<Record<string, unknown>> {
    const cached = this.specCache.get(provider);
    if (cached && Date.now() - cached.fetchedAt < this.specTtlMs) {
      return cached.spec;
    }

    const baseUrl = resolveProviderBaseUrl(this.configService, provider);
    if (!baseUrl) {
      const bundled = this.loadBundledSpec(provider);
      if (bundled) {
        this.specCache.set(provider, { spec: bundled, fetchedAt: Date.now() });
        return bundled;
      }
      throw new BadRequestException(`${provider} API URL is not configured`);
    }

    try {
      const response = await fetch(`${baseUrl.replace(/\/$/, '')}/openapi.json`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        if (cached) {
          this.logger.warn(`Failed to refresh ${provider} spec, serving stale cache`);
          return cached.spec;
        }
        const bundled = this.loadBundledSpec(provider);
        if (bundled) {
          this.specCache.set(provider, { spec: bundled, fetchedAt: Date.now() });
          return bundled;
        }
        throw new BadGatewayException(
          `Failed to fetch ${provider} OpenAPI spec: ${response.status}`,
        );
      }

      const spec = (await response.json()) as Record<string, unknown>;
      this.specCache.set(provider, { spec, fetchedAt: Date.now() });
      return spec;
    } catch (error) {
      if (cached) {
        this.logger.warn(`Error refreshing ${provider} spec, serving stale cache: ${error}`);
        return cached.spec;
      }
      const bundled = this.loadBundledSpec(provider);
      if (bundled) {
        this.specCache.set(provider, { spec: bundled, fetchedAt: Date.now() });
        return bundled;
      }
      throw new BadGatewayException(`Failed to fetch ${provider} OpenAPI spec`);
    }
  }

  private loadBundledSpec(provider: ApiKeyProvider): Record<string, unknown> | null {
    try {
      const specName = provider.toLowerCase();
      const candidates = [
        path.join(__dirname, '..', 'sdkgen', 'specs', `${specName}.json`),
        path.join(__dirname, 'modules', 'sdkgen', 'specs', `${specName}.json`),
        path.join(
          process.cwd(),
          'apps',
          'api',
          'src',
          'modules',
          'sdkgen',
          'specs',
          `${specName}.json`,
        ),
        path.join(
          process.cwd(),
          'apps',
          'api',
          'dist',
          'modules',
          'sdkgen',
          'specs',
          `${specName}.json`,
        ),
      ];
      for (const specPath of candidates) {
        if (fs.existsSync(specPath)) {
          return JSON.parse(fs.readFileSync(specPath, 'utf8'));
        }
      }
    } catch (error) {
      this.logger.warn(`Failed to load bundled spec for ${provider}: ${error}`);
    }
    return null;
  }
}
