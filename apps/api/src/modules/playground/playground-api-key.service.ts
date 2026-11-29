import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createDecipheriv, pbkdf2Sync } from 'crypto';
import { Repository } from 'typeorm';
import { SaveApiKeyDto } from './dto/save-api-key.dto';
import { UpdateApiKeyDto } from './dto/update-api-key.dto';
import { ApiKey, ApiKeyProvider } from './entities/api-key.entity';
import { EncryptionService, ENCRYPTION_PURPOSES } from '../../common/encryption.service';

const ALGORITHM = 'aes-256-gcm';
const KEY_LENGTH = 32;
const PBKDF2_ITERATIONS = 100_000;
const SPEC_SALT = 'savitools-playground-spec-cache';

/** `first8...last4` of the plaintext — the only part of a stored key we display. */
export function maskApiKey(plaintext: string): string {
  return plaintext.slice(0, 8) + '...' + plaintext.slice(-4);
}

/**
 * API-key persistence for the playground.
 *
 * Owns encryption/decryption (including the legacy → per-user upgrade path),
 * display masking, and CRUD for stored keys and imported custom providers.
 * It knows nothing about OpenAPI spec fetching or outbound proxy execution —
 * the proxy service asks it for a decrypted key via {@link decryptAndUpgrade}.
 */
@Injectable()
export class PlaygroundApiKeyService {
  /**
   * Compute a display mask for an API key: first 8 chars + '...' + last 4 chars.
   * Extracted to a single helper to avoid duplication and ensure consistency.
   */
  private static maskApiKey(plaintext: string): string {
    if (plaintext.length <= 12) {
      return plaintext; // Too short to mask meaningfully
    }
    return plaintext.slice(0, 8) + '...' + plaintext.slice(-4);
  }

  constructor(
    @InjectRepository(ApiKey)
    private readonly apiKeysRepository: Repository<ApiKey>,
    private readonly configService: ConfigService,
    private readonly encryptionService: EncryptionService,
  ) {}

  async saveKey(
    userId: string,
    dto: SaveApiKeyDto,
  ): Promise<{ id: string; label: string; provider: ApiKeyProvider }> {
    const existing = await this.apiKeysRepository.findOne({
      where: { userId, provider: dto.provider, label: dto.label },
    });

    if (existing) {
      throw new BadRequestException(
        `A key with label "${dto.label}" already exists for ${dto.provider}`,
      );
    }

    const { encrypted, iv, authTag } = this.encryptionService.encryptForUser(
      userId,
      dto.apiKey,
      ENCRYPTION_PURPOSES.PLAYGROUND_API_KEY,
    );

    const key = this.apiKeysRepository.create({
      userId,
      provider: dto.provider,
      label: dto.label,
      encryptedKey: encrypted,
      iv,
      authTag,
      keyVersion: 2,
      // Persist the mask up front so the list endpoints never decrypt a key
      // that was created after this change.
      maskedKey: PlaygroundApiKeyService.maskApiKey(dto.apiKey),
      keyPreview: PlaygroundApiKeyService.maskApiKey(dto.apiKey),
    });

    const saved = await this.apiKeysRepository.save(key);
    return { id: saved.id, label: saved.label, provider: saved.provider };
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
    const keys = await this.apiKeysRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });

    // Use Promise.allSettled so one undecryptable key doesn't break the entire listing
    const results = await Promise.allSettled(
      keys.map(async (key) => {
        // The mask is resolved by `maskFor`, which is the single reader of the
        // `maskedKey` column: it serves the stored mask when there is one and
        // otherwise pays exactly one decrypt and persists the mask.
        return {
          id: key.id,
          label: key.label,
          provider: key.provider,
          maskedKey: await this.maskFor(userId, key),
          createdAt: key.createdAt,
        };
      }),
    );

    // Return only fulfilled results, filtering out rejected ones
    return results
      .filter(
        (
          result,
        ): result is PromiseFulfilledResult<{
          id: string;
          label: string;
          provider: ApiKeyProvider;
          maskedKey: string;
          createdAt: Date;
        }> => result.status === 'fulfilled',
      )
      .map((result) => result.value);
  }

  async deleteKey(id: string, userId: string): Promise<void> {
    const key = await this.apiKeysRepository.findOne({ where: { id } });
    if (!key) {
      throw new NotFoundException('API key not found');
    }
    if (key.userId !== userId) {
      throw new ForbiddenException("Cannot delete another user's API key");
    }
    await this.apiKeysRepository.remove(key);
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
    // Validate the OpenAPI document
    const spec = dto.openApiJson as Record<string, unknown>;
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
      throw new BadRequestException('Invalid OpenAPI document: must be a JSON object');
    }
    if (!spec.paths) {
      throw new BadRequestException('Invalid OpenAPI document: missing "paths" object');
    }

    // Encrypt the API key
    const { encrypted, iv, authTag } = this.encryptionService.encryptForUser(
      userId,
      dto.apiKey,
      ENCRYPTION_PURPOSES.PLAYGROUND_API_KEY,
    );

    const key = this.apiKeysRepository.create({
      userId,
      provider: ApiKeyProvider.CUSTOM,
      label: dto.name,
      encryptedKey: encrypted,
      iv,
      authTag,
      keyVersion: 2,
      keyPreview: PlaygroundApiKeyService.maskApiKey(dto.apiKey),
      providerOrigin: dto.origin,
      openApiSpec: spec,
      maskedKey: maskApiKey(dto.apiKey),
    });

    const saved = await this.apiKeysRepository.save(key);
    return {
      id: saved.id,
      name: saved.label,
      provider: saved.provider,
      maskedKey: saved.keyPreview!,
      createdAt: saved.createdAt,
    };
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
    const keys = await this.apiKeysRepository.find({
      where: { userId },
      order: { createdAt: 'DESC' },
    });

    // Use Promise.allSettled to prevent one bad key from breaking the entire listing
    const results = await Promise.allSettled(
      keys.map(async (key) => {
        // Same single reader as `listKeys`; see the note there.
        return {
          id: key.id,
          name: key.label,
          provider: key.provider,
          origin: key.providerOrigin,
          hasSpec: !!key.openApiSpec,
          maskedKey: await this.maskFor(userId, key),
          createdAt: key.createdAt,
        };
      }),
    );

    // Return only fulfilled results
    return results
      .filter(
        (
          result,
        ): result is PromiseFulfilledResult<{
          id: string;
          name: string;
          provider: ApiKeyProvider;
          origin: string | null;
          hasSpec: boolean;
          maskedKey: string;
          createdAt: Date;
        }> => result.status === 'fulfilled',
      )
      .map((result) => result.value);
  }

  async renameProvider(
    id: string,
    userId: string,
    dto: { name: string },
  ): Promise<{ id: string; name: string; provider: ApiKeyProvider }> {
    const key = await this.apiKeysRepository.findOne({ where: { id } });
    if (!key) {
      throw new NotFoundException('API key not found');
    }
    if (key.userId !== userId) {
      throw new ForbiddenException("Cannot rename another user's API key");
    }
    key.label = dto.name;
    const saved = await this.apiKeysRepository.save(key);
    return { id: saved.id, name: saved.label, provider: saved.provider };
  }

  async deleteProvider(id: string, userId: string): Promise<void> {
    const key = await this.apiKeysRepository.findOne({ where: { id } });
    if (!key) {
      throw new NotFoundException('API key not found');
    }
    if (key.userId !== userId) {
      throw new ForbiddenException("Cannot delete another user's API key");
    }
    await this.apiKeysRepository.remove(key);
  }

  async updateKey(
    id: string,
    userId: string,
    dto: UpdateApiKeyDto,
  ): Promise<{ id: string; label: string; provider: ApiKeyProvider }> {
    const key = await this.apiKeysRepository.findOne({ where: { id } });
    if (!key) {
      throw new NotFoundException('API key not found');
    }
    if (key.userId !== userId) {
      throw new ForbiddenException("Cannot update another user's API key");
    }

    if (dto.label !== undefined) {
      key.label = dto.label;
    }

    if (dto.apiKey !== undefined) {
      const { encrypted, iv, authTag } = this.encryptionService.encryptForUser(
        userId,
        dto.apiKey,
        ENCRYPTION_PURPOSES.PLAYGROUND_API_KEY,
      );
      key.encryptedKey = encrypted;
      key.iv = iv;
      key.authTag = authTag;
      key.keyVersion = 2;
      // Refresh both mask columns: `maskedKey` is what `maskFor` reads, and
      // leaving a stale one behind would show a previous key's mask.
      key.maskedKey = PlaygroundApiKeyService.maskApiKey(dto.apiKey);
      key.keyPreview = key.maskedKey;
    }

    const saved = await this.apiKeysRepository.save(key);
    return { id: saved.id, label: saved.label, provider: saved.provider };
  }

  async findUserKey(userId: string, provider: ApiKeyProvider): Promise<ApiKey | null> {
    return this.apiKeysRepository.findOne({
      where: { userId, provider },
      order: { createdAt: 'DESC' },
    });
  }

  /** Legacy scheme (pre-encryption-centralization): a single global key derived
   *  from JWT_SECRET, shared across every user. Kept only to decrypt rows that
   *  have not yet been upgraded — see {@link decryptAndUpgrade}. */
  private legacyDeriveKey(): Buffer {
    const secret = this.configService.getOrThrow<string>('JWT_SECRET');
    return pbkdf2Sync(secret, SPEC_SALT, PBKDF2_ITERATIONS, KEY_LENGTH, 'sha512');
  }

  legacyDecrypt(encrypted: string, ivHex: string, authTagHex: string): string {
    const key = this.legacyDeriveKey();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);

    let decrypted = decipher.update(encrypted, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return decrypted;
  }

  /**
   * The display mask for a stored key.
   *
   * Rows written before the `maskedKey` column existed have no mask; they pay
   * for exactly one decrypt (which also re-encrypts legacy material and, on that
   * path, persists the mask in the same update) and every later read is
   * decrypt-free. This is what keeps the list endpoints O(1) decrypts instead of
   * O(keys per request).
   */
  private async maskFor(userId: string, key: ApiKey): Promise<string> {
    if (key.maskedKey) {
      return key.maskedKey;
    }

    const plaintext = await this.decryptAndUpgrade(userId, key);
    if (key.maskedKey) {
      return key.maskedKey;
    }

    const masked = maskApiKey(plaintext);
    await this.apiKeysRepository.update(key.id, { maskedKey: masked });
    key.maskedKey = masked;
    return masked;
  }

  /**
   * Decrypt an API key, transparently re-encrypting it under the new
   * per-user, purpose-bound scheme if it is still on the legacy global key.
   * Idempotent and safe to retry: once a row is `keyVersion: 2` this is a
   * no-op read.
   */
  async decryptAndUpgrade(userId: string, key: ApiKey): Promise<string> {
    if (key.keyVersion === 2) {
      return this.encryptionService.decryptForUser(
        userId,
        { encrypted: key.encryptedKey, iv: key.iv, authTag: key.authTag },
        ENCRYPTION_PURPOSES.PLAYGROUND_API_KEY,
      );
    }

    const plaintext = this.legacyDecrypt(key.encryptedKey, key.iv, key.authTag);

    const upgraded = this.encryptionService.encryptForUser(
      userId,
      plaintext,
      ENCRYPTION_PURPOSES.PLAYGROUND_API_KEY,
    );
    const masked = maskApiKey(plaintext);
    await this.apiKeysRepository.update(key.id, {
      encryptedKey: upgraded.encrypted,
      iv: upgraded.iv,
      authTag: upgraded.authTag,
      keyVersion: 2,
      // The plaintext is in hand here, so the mask rides along with the
      // re-encryption instead of costing a decrypt on the next list call.
      maskedKey: masked,
    });
    key.maskedKey = masked;

    return plaintext;
  }
}
