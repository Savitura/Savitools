/**
 * Shared types for the playground module.
 *
 * Extracted from `playground.service.ts` so the spec, proxy, API-key and
 * history services can share them without circular imports.
 */

export interface ProxyResult {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  latencyMs: number;
}

export type DiffChangeType = 'added' | 'removed' | 'changed' | 'unchanged';

export interface DiffEntry {
  path: string;
  type: DiffChangeType;
  before?: unknown;
  after?: unknown;
}
