import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BoundedTtlMap } from '../../common/bounded-ttl-map';
import { FederationTransportService } from './federation-transport.service';
import * as smolToml from 'smol-toml';

export const DEFAULT_FEDERATION_TOML_CACHE_TTL_MS = 5 * 60_000;
export const DEFAULT_FEDERATION_TOML_CACHE_MAX_ENTRIES = 200;

/** Maximum stellar.toml response size accepted before parsing. */
export const TOML_MAX_BYTES = 512 * 1024;
/** Maximum nesting depth of the parsed document. */
export const TOML_MAX_DEPTH = 64;
/** Hard cap on keys produced by a single document. */
export const TOML_MAX_KEYS = 10_000;

function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function stripProtocol(domain: string): string {
  return domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

function normalizeDomain(domain: string): string {
  return stripProtocol(domain.trim()).replace(/\.$/, '').toLowerCase();
}

function measureDepth(value: unknown, depth = 0): number {
  if (depth > TOML_MAX_DEPTH) return depth;
  if (Array.isArray(value)) {
    let max = depth;
    for (const item of value) max = Math.max(max, measureDepth(item, depth + 1));
    return max;
  }
  if (value && typeof value === 'object') {
    let max = depth;
    for (const item of Object.values(value)) max = Math.max(max, measureDepth(item, depth + 1));
    return max;
  }
  return depth;
}

function countKeys(value: unknown): number {
  if (!value || typeof value !== 'object') return 0;
  if (Array.isArray(value)) {
    return value.reduce<number>((sum, item) => sum + countKeys(item), 0);
  }
  let count = 0;
  for (const item of Object.values(value)) count += 1 + countKeys(item);
  return count;
}

/**
 * Bounded TOML parsing for remote stellar.toml content (Savitura/Savitools#220).
 *
 * smol-toml is a maintained parser without prototype-pollution or
 * uncontrolled-recursion behavior; the guards here cap input size, nesting
 * depth, and allocation before any parsed data is returned.
 */
function parseBoundedToml(raw: string): Record<string, unknown> {
  if (Buffer.byteLength(raw, 'utf8') > TOML_MAX_BYTES) {
    throw new PayloadTooLargeException(
      `stellar.toml exceeds the maximum accepted size of ${TOML_MAX_BYTES} bytes`,
    );
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = smolToml.parse(raw) as Record<string, unknown>;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown parse error';
    throw new BadRequestException(`Malformed TOML document: ${msg}`);
  }

  const depth = measureDepth(parsed);
  if (depth >= TOML_MAX_DEPTH) {
    throw new BadRequestException(
      `TOML document nesting depth exceeds the limit of ${TOML_MAX_DEPTH}`,
    );
  }

  if (countKeys(parsed) > TOML_MAX_KEYS) {
    throw new BadRequestException(`TOML document exceeds the maximum of ${TOML_MAX_KEYS} keys`);
  }

  return parsed;
}

interface CachedToml {
  parsed: Record<string, unknown>;
  fetchLatencyMs: number;
}

/**
 * stellar.toml resolution service with caching and bounded parsing.
 * 
 * Fetches, parses, and caches stellar.toml files from domains with security
 * guards against oversized documents, deep nesting, and key-count bombs.
 * In-flight de-duplication prevents thundering herd on cache misses.
 */
@Injectable()
export class StellarTomlService {
  /**
   * Process-local stellar.toml cache. `BoundedTtlMap` owns both the entry bound
   * and the TTL, so this class no longer hand-rolls an LRU trim next to an
   * `expiresAt` field (Savitura/Savitools#291). The in-flight map is a
   * de-duplicator, not a cache: entries leave it in the same request.
   */
  private readonly tomlCache: BoundedTtlMap<string, CachedToml>;
  private readonly tomlInFlight = new Map<string, Promise<CachedToml>>();

  constructor(
    private readonly transport: FederationTransportService,
    private readonly configService?: ConfigService,
  ) {
    this.tomlCache = new BoundedTtlMap({
      maxEntries: this.tomlCacheMaxEntries,
      ttlMs: this.tomlCacheTtlMs,
    });
  }

  private get tomlCacheTtlMs(): number {
    return positiveInteger(
      this.configService?.get('FEDERATION_TOML_CACHE_TTL_MS'),
      DEFAULT_FEDERATION_TOML_CACHE_TTL_MS,
    );
  }

  private get tomlCacheMaxEntries(): number {
    return positiveInteger(
      this.configService?.get('FEDERATION_TOML_CACHE_MAX_ENTRIES'),
      DEFAULT_FEDERATION_TOML_CACHE_MAX_ENTRIES,
    );
  }

  async fetchToml(domain: string): Promise<Record<string, unknown>> {
    return (await this.fetchTomlRecord(domain)).parsed;
  }

  async fetchTomlRecord(domain: string): Promise<CachedToml> {
    const key = normalizeDomain(domain);
    // A read refreshes recency, and an expired document is never served.
    const cached = this.tomlCache.get(key);
    if (cached) return cached;

    const inFlight = this.tomlInFlight.get(key);
    if (inFlight) return inFlight;

    const request = this.fetchAndCacheToml(key);
    this.tomlInFlight.set(key, request);
    try {
      return await request;
    } finally {
      this.tomlInFlight.delete(key);
    }
  }

  private async fetchAndCacheToml(domain: string): Promise<CachedToml> {
    const start = Date.now();
    const url = `https://${domain}/.well-known/stellar.toml`;
    const res = await this.transport.fetchWithTimeout(url);
    if (!res.ok) {
      throw new NotFoundException(`stellar.toml not found at ${url} (HTTP ${res.status})`);
    }
    const raw = await res.text();
    const cached: CachedToml = {
      parsed: parseBoundedToml(raw),
      fetchLatencyMs: Date.now() - start,
    };
    this.tomlCache.set(domain, cached);
    return cached;
  }
}
