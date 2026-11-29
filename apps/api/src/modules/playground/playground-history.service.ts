import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ListHistoryDto } from './dto/list-history.dto';
import { PlaygroundHistory } from './entities/playground-history.entity';
import { ProxyRequestDto } from './dto/proxy-request.dto';
import { redactHeaders } from '../../common/redaction';
import { DiffEntry, ProxyResult } from './playground.types';

/** Maximum number of history entries retained per user. */
export const PLAYGROUND_HISTORY_LIMIT = 50;

/**
 * Keep only the newest `keep` history rows for `userId` in a single bounded
 * statement. Uses `DELETE ... WHERE id NOT IN (SELECT ... ORDER BY created_at
 * DESC LIMIT keep)` instead of a full `count()`, and is correct for users with
 * fewer than, exactly, or more than `keep` entries. Returns the number of rows
 * deleted.
 */
export async function prunePlaygroundHistory(
  repository: Repository<PlaygroundHistory>,
  userId: string,
  keep: number = PLAYGROUND_HISTORY_LIMIT,
): Promise<number> {
  // Subquery selecting the ids to keep. Built with a SELECT builder and embedded
  // into the DELETE; the shared `:userId` parameter is registered on the delete
  // builder below.
  const newestIds = repository
    .createQueryBuilder('history')
    .select('history.id')
    .where('history.userId = :userId', { userId })
    .orderBy('history.createdAt', 'DESC')
    .addOrderBy('history.id', 'DESC')
    .limit(keep)
    .getQuery();

  const result = await repository
    .createQueryBuilder()
    .delete()
    .from(PlaygroundHistory)
    .where('user_id = :userId', { userId })
    .andWhere(`id NOT IN (${newestIds})`)
    .setParameter('userId', userId)
    .execute();

  return result.affected ?? 0;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;

  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((value, index) => deepEqual(value, b[index]));
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a);
    const bKeys = Object.keys(b);
    return (
      aKeys.length === bKeys.length &&
      aKeys.every(
        (key) => Object.prototype.hasOwnProperty.call(b, key) && deepEqual(a[key], b[key]),
      )
    );
  }

  return false;
}

export function diffValues(before: unknown, after: unknown, path = '$'): DiffEntry[] {
  if (deepEqual(before, after)) {
    return [{ path, type: 'unchanged' }];
  }

  if (isPlainObject(before) && isPlainObject(after)) {
    const entries: DiffEntry[] = [];
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const childPath = `${path}.${key}`;
      const hasBefore = Object.prototype.hasOwnProperty.call(before, key);
      const hasAfter = Object.prototype.hasOwnProperty.call(after, key);
      if (hasBefore && !hasAfter) {
        entries.push({ path: childPath, type: 'removed', before: before[key] });
      } else if (!hasBefore && hasAfter) {
        entries.push({ path: childPath, type: 'added', after: after[key] });
      } else {
        entries.push(...diffValues(before[key], after[key], childPath));
      }
    }
    return entries;
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const entries: DiffEntry[] = [];
    const length = Math.max(before.length, after.length);
    for (let i = 0; i < length; i++) {
      const childPath = `${path}[${i}]`;
      if (i >= before.length) {
        entries.push({ path: childPath, type: 'added', after: after[i] });
      } else if (i >= after.length) {
        entries.push({ path: childPath, type: 'removed', before: before[i] });
      } else {
        entries.push(...diffValues(before[i], after[i], childPath));
      }
    }
    return entries;
  }

  return [{ path, type: 'changed', before, after }];
}

/**
 * Playground request-history persistence.
 *
 * Owns recording proxied requests (with header redaction and per-user
 * pruning), listing/fetching entries, and diffing two entries' response
 * bodies. It knows nothing about spec fetching, proxy execution, or API-key
 * encryption.
 */
@Injectable()
export class PlaygroundHistoryService {
  private readonly logger = new Logger(PlaygroundHistoryService.name);

  constructor(
    @InjectRepository(PlaygroundHistory)
    private readonly historyRepository: Repository<PlaygroundHistory>,
  ) {}

  async recordHistory(userId: string, dto: ProxyRequestDto, result: ProxyResult): Promise<void> {
    try {
      const scrubHeaders = (headers: Record<string, string> | null | undefined) => {
        if (!headers) return null;
        return redactHeaders(headers);
      };

      const entry = this.historyRepository.create({
        userId,
        provider: dto.provider,
        method: dto.method.toUpperCase(),
        path: dto.path,
        query: dto.query ?? null,
        requestHeaders: scrubHeaders(dto.headers),
        requestBody: dto.body ?? null,
        responseStatus: result.status,
        responseHeaders: scrubHeaders(result.headers) as Record<string, string>,
        responseBody: result.body,
        latencyMs: result.latencyMs,
      });
      await this.historyRepository.save(entry);

      // Keep only the newest PLAYGROUND_HISTORY_LIMIT entries for this user in a
      // single bounded statement: no full-table count, and correct whether the
      // user has fewer than, exactly, or more than the limit.
      await prunePlaygroundHistory(this.historyRepository, userId);
    } catch (error) {
      this.logger.warn(`Failed to record playground history: ${error}`);
    }
  }

  async listHistory(
    userId: string,
    query: ListHistoryDto,
  ): Promise<{ items: PlaygroundHistory[]; total: number }> {
    const limit = query.limit ?? 25;
    const offset = query.offset ?? 0;

    const [items, total] = await this.historyRepository.findAndCount({
      where: {
        userId,
        ...(query.provider ? { provider: query.provider } : {}),
      },
      order: { createdAt: 'DESC' },
      take: limit,
      skip: offset,
    });

    return { items, total };
  }

  async getHistoryEntry(id: string, userId: string): Promise<PlaygroundHistory> {
    const entry = await this.historyRepository.findOne({ where: { id, userId } });
    if (!entry) {
      throw new NotFoundException('History entry not found');
    }
    return entry;
  }

  async diffHistory(idA: string, idB: string, userId: string): Promise<DiffEntry[]> {
    const [entryA, entryB] = await Promise.all([
      this.getHistoryEntry(idA, userId),
      this.getHistoryEntry(idB, userId),
    ]);

    return diffValues(entryA.responseBody, entryB.responseBody, '$');
  }
}
