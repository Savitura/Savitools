import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { SaveApiKeyDto } from './dto/save-api-key.dto';
import { UpdateApiKeyDto } from './dto/update-api-key.dto';
import { ListHistoryDto } from './dto/list-history.dto';
import { ApiKey, ApiKeyProvider } from './entities/api-key.entity';
import { PlaygroundHistory } from './entities/playground-history.entity';
import { ProxyRequestDto } from './dto/proxy-request.dto';
import { AuthService } from '../auth/auth.service';
import { EncryptionService } from '../../common/encryption.service';
import { PlaygroundSpecService } from './playground-spec.service';
import { PlaygroundApiKeyService } from './playground-api-key.service';
import { PlaygroundHistoryService } from './playground-history.service';
import { PlaygroundProxyService } from './playground-proxy.service';
import { ProxyResult, DiffEntry } from './playground.types';

// Re-export the extracted modules' public surface so existing imports from
// `./playground.service` keep working unchanged.
export { DEFAULT_SPEC_TTL_MS, parseSpecTtlMs } from './playground-spec.service';
export {
  PLAYGROUND_HISTORY_LIMIT,
  prunePlaygroundHistory,
  diffValues,
} from './playground-history.service';
export { maskApiKey } from './playground-api-key.service';
export { MAX_RESPONSE_SIZE } from './playground-proxy.service';
export type { ProxyResult, DiffEntry, DiffChangeType } from './playground.types';

/**
 * Backward-compatible facade over the split playground services.
 *
 * The playground used to be a single ~1,000-line service mixing three
 * concerns. It is now split into:
 * - {@link PlaygroundSpecService} — OpenAPI spec ingestion + caching
 * - {@link PlaygroundProxyService} — outbound proxy execution (SSRF-safe)
 * - {@link PlaygroundApiKeyService} — API-key persistence + encryption upgrade
 * - {@link PlaygroundHistoryService} — history persistence + diffing
 *
 * This facade preserves the original constructor signature and public API so
 * existing callers (controller, tests) keep working. When constructed by
 * Nest it reuses the injected sub-service singletons; when constructed
 * manually (unit tests) it builds them from the same dependencies.
 */
@Injectable()
export class PlaygroundService {
  readonly specService: PlaygroundSpecService;
  readonly apiKeyService: PlaygroundApiKeyService;
  readonly historyService: PlaygroundHistoryService;
  readonly proxyService: PlaygroundProxyService;

  constructor(
    @InjectRepository(ApiKey)
    apiKeysRepository: Repository<ApiKey>,
    @InjectRepository(PlaygroundHistory)
    historyRepository: Repository<PlaygroundHistory>,
    configService: ConfigService,
    authService: AuthService,
    encryptionService: EncryptionService,
    @Optional() specService?: PlaygroundSpecService,
    @Optional() apiKeyService?: PlaygroundApiKeyService,
    @Optional() historyService?: PlaygroundHistoryService,
    @Optional() proxyService?: PlaygroundProxyService,
  ) {
    this.specService = specService ?? new PlaygroundSpecService(configService);
    this.apiKeyService =
      apiKeyService ??
      new PlaygroundApiKeyService(apiKeysRepository, configService, encryptionService);
    this.historyService = historyService ?? new PlaygroundHistoryService(historyRepository);
    this.proxyService =
      proxyService ??
      new PlaygroundProxyService(
        configService,
        authService,
        this.apiKeyService,
        this.historyService,
      );
  }

  // -- Spec ingestion -------------------------------------------------------

  async getSpec(provider: ApiKeyProvider): Promise<Record<string, unknown>> {
    return this.specService.getSpec(provider);
  }

  // -- Outbound proxy execution ---------------------------------------------

  async proxyRequest(userId: string, dto: ProxyRequestDto): Promise<ProxyResult> {
    return this.proxyService.proxyRequest(userId, dto);
  }

  // -- History persistence ----------------------------------------------------

  async listHistory(
    userId: string,
    query: ListHistoryDto,
  ): Promise<{ items: PlaygroundHistory[]; total: number }> {
    return this.historyService.listHistory(userId, query);
  }

  async getHistoryEntry(id: string, userId: string): Promise<PlaygroundHistory> {
    return this.historyService.getHistoryEntry(id, userId);
  }

  async diffHistory(idA: string, idB: string, userId: string): Promise<DiffEntry[]> {
    return this.historyService.diffHistory(idA, idB, userId);
  }

  // -- API-key / provider persistence -----------------------------------------

  async saveKey(
    userId: string,
    dto: SaveApiKeyDto,
  ): Promise<{ id: string; label: string; provider: ApiKeyProvider }> {
    return this.apiKeyService.saveKey(userId, dto);
  }

  async listKeys(userId: string): Promise<
    Array<{
      id: string;
      label: string;
      provider: ApiKeyProvider;
      maskedKey: string;
      createdAt: Date;
    }>
  > {
    return this.apiKeyService.listKeys(userId);
  }

  async deleteKey(id: string, userId: string): Promise<void> {
    return this.apiKeyService.deleteKey(id, userId);
  }

  async importProvider(
    userId: string,
    dto: { name: string; openApiJson: unknown; origin: string; apiKey: string },
  ): Promise<{
    id: string;
    name: string;
    provider: ApiKeyProvider;
    maskedKey: string;
    createdAt: Date;
  }> {
    return this.apiKeyService.importProvider(userId, dto);
  }

  async listProviders(userId: string): Promise<
    Array<{
      id: string;
      name: string;
      provider: ApiKeyProvider;
      origin: string | null;
      hasSpec: boolean;
      maskedKey: string;
      createdAt: Date;
    }>
  > {
    return this.apiKeyService.listProviders(userId);
  }

  async renameProvider(
    id: string,
    userId: string,
    dto: { name: string },
  ): Promise<{ id: string; name: string; provider: ApiKeyProvider }> {
    return this.apiKeyService.renameProvider(id, userId, dto);
  }

  async deleteProvider(id: string, userId: string): Promise<void> {
    return this.apiKeyService.deleteProvider(id, userId);
  }

  async updateKey(
    id: string,
    userId: string,
    dto: UpdateApiKeyDto,
  ): Promise<{ id: string; label: string; provider: ApiKeyProvider }> {
    return this.apiKeyService.updateKey(id, userId, dto);
  }

  // -- Legacy helpers (kept for backward compatibility) -----------------------

  /**
   * @deprecated Use `apiKeyService.legacyDecrypt` directly. Kept so code that
   * stubbed/spied on `PlaygroundService#legacyDecrypt` continues to compile;
   * note the upgrade path now lives in {@link PlaygroundApiKeyService}, so
   * tests should stub `service.apiKeyService.legacyDecrypt`.
   */
  legacyDecrypt(encrypted: string, ivHex: string, authTagHex: string): string {
    return this.apiKeyService.legacyDecrypt(encrypted, ivHex, authTagHex);
  }
}
