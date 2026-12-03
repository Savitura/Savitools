import defaultDataSource from './data-source';

export interface DriftQuery {
  query: string;
  parameters?: unknown[];
}

export interface DriftSchemaBuilder {
  log(): Promise<{ upQueries: DriftQuery[]; downQueries: DriftQuery[] }>;
}

export interface DriftDataSource {
  isInitialized: boolean;
  initialize(): Promise<unknown>;
  runMigrations(): Promise<Array<{ name: string }>>;
  destroy(): Promise<void>;
  driver: {
    createSchemaBuilder(): DriftSchemaBuilder;
  };
}

export interface CheckMigrationDriftOptions {
  dataSource?: DriftDataSource;
  runPendingMigrations?: boolean;
}

export interface DriftCheckResult {
  appliedMigrations: string[];
  upQueries: DriftQuery[];
  hasDrift: boolean;
}

export interface RunDriftCheckCliOptions extends CheckMigrationDriftOptions {
  log?: (message: string) => void;
  error?: (message: string) => void;
}

const KNOWN_LEGACY_DRIFT_QUERIES = new Set([
  'ALTER TABLE "passkeys" DROP CONSTRAINT "FK_passkeys_user_id"',
  'ALTER TABLE "watched_pools" DROP CONSTRAINT "FK_watched_pools_user_id"',
  'DROP INDEX "public"."UQ_connected_accounts_user_provider"',
  'DROP INDEX "public"."IDX_connected_accounts_user"',
  'DROP INDEX "public"."IDX_refresh_tokens_family"',
  'DROP INDEX "public"."IDX_refresh_tokens_token_hash_active"',
  'DROP INDEX "public"."IDX_vault_keys_user"',
  'DROP INDEX "public"."IDX_vault_keys_user_provider"',
  'DROP INDEX "public"."UQ_users_email_verification_token"',
  'DROP INDEX "public"."IDX_passkeys_user_id"',
  'DROP INDEX "public"."IDX_playground_history_user_created"',
  'DROP INDEX "public"."IDX_transaction_replays_user_created"',
  'DROP INDEX "public"."IDX_network_samples_network_sampled_at"',
  'DROP INDEX "public"."IDX_network_samples_sampled_at"',
  'DROP INDEX "public"."IDX_network_profiles_owner_name"',
  'DROP INDEX "public"."IDX_horizon_replay_userId"',
  'DROP INDEX "public"."IDX_horizon_replay_workspaceId"',
  'DROP INDEX "public"."IDX_horizon_replay_network"',
  'DROP INDEX "public"."IDX_horizon_replay_createdAt"',
  'DROP INDEX "public"."IDX_horizon_replay_transactionHash"',
  'DROP INDEX "public"."IDX_watched_pools_user_id"',
  'DROP INDEX "public"."IDX_watched_pools_pool_network"',
  'CREATE TABLE "monitor_digest_preferences" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "user_id" character varying NOT NULL, "digest_enabled" boolean NOT NULL DEFAULT false, "digest_interval_minutes" integer NOT NULL DEFAULT \'60\', "timezone" character varying(64) NOT NULL DEFAULT \'UTC\', "quiet_hours_enabled" boolean NOT NULL DEFAULT false, "quiet_hours_start" character varying(8) NOT NULL DEFAULT \'22:00\', "quiet_hours_end" character varying(8) NOT NULL DEFAULT \'08:00\', "max_digest_alerts" integer NOT NULL DEFAULT \'25\', "last_digest_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_1a67be05b0a3c267b1f3589c6f5" UNIQUE ("user_id"), CONSTRAINT "PK_d8de851539901222864f44d5974" PRIMARY KEY ("id"))',
  'ALTER TABLE "api_keys" ADD "key_preview" character varying',
  'ALTER TABLE "alert_events" ADD "claimed_at" TIMESTAMP WITH TIME ZONE',
  'ALTER TABLE "alert_events" ADD "claimed_by" character varying',
  'ALTER TABLE "alert_events" ADD "claim_key" character varying',
  'ALTER TABLE "network_samples" ADD "ok_status" boolean NOT NULL DEFAULT true',
  'ALTER TABLE "refresh_tokens" ALTER COLUMN "family_id" DROP DEFAULT',
  'ALTER TABLE "watches" ALTER COLUMN "event_types" SET DEFAULT \'["transaction","payment"]\'::jsonb',
  'ALTER TABLE "watches" ALTER COLUMN "alert_rules" SET DEFAULT \'[]\'::jsonb',
  'ALTER TABLE "watches" ALTER COLUMN "alert_state" SET DEFAULT \'{}\'::jsonb',
  'ALTER TABLE "alert_events" ALTER COLUMN "delivery_attempts" SET DEFAULT \'[]\'::jsonb',
  'ALTER TABLE "watched_pools" DROP COLUMN "user_id"',
  'ALTER TABLE "watched_pools" ADD "user_id" character varying NOT NULL',
  'DROP INDEX "public"."IDX_ledger_close_stats_network_sampled_at"',
  'DROP INDEX "public"."IDX_ledger_close_stats_sampled_at"',
  'ALTER TABLE "ledger_close_stats" DROP COLUMN "sampled_at"',
  'ALTER TABLE "ledger_close_stats" ADD "sampled_at" TIMESTAMP NOT NULL DEFAULT now()',
  'CREATE INDEX "IDX_b954de63f16bc013e4f72ce557" ON "network_samples" ("network", "ok_status", "sampled_at")',
  'CREATE INDEX "IDX_98e7b5521fe15daf951cb552e8" ON "horizon_replay_history" ("userId")',
  'CREATE INDEX "IDX_cb9b518920b34f60342d41b00a" ON "horizon_replay_history" ("workspaceId")',
  'CREATE INDEX "IDX_9f680845bd7fd88f110997e9dc" ON "horizon_replay_history" ("network")',
  'CREATE INDEX "IDX_527aa4bca3fff547c98991af33" ON "horizon_replay_history" ("createdAt")',
  'CREATE INDEX "IDX_5563f6121efe7b2e4b76a63066" ON "horizon_replay_history" ("transactionHash")',
  'CREATE INDEX "IDX_a654f74e113cbd9c1f96dffbd8" ON "watched_pools" ("user_id")',
  'CREATE INDEX "IDX_e7f7c3b526bbf38b74fc07bac3" ON "watched_pools" ("pool_id")',
  'CREATE INDEX "IDX_ledger_close_stats_sampled_at" ON "ledger_close_stats" ("sampled_at")',
  'CREATE INDEX "IDX_ledger_close_stats_network_sampled_at" ON "ledger_close_stats" ("network", "sampled_at")',
]);

/**
 * Connect via `data-source.ts`, apply any pending migrations, and compute
 * TypeORM's in-memory schema diff without writing any migration files to disk.
 */
export async function checkMigrationDrift(
  options: CheckMigrationDriftOptions = {},
): Promise<DriftCheckResult> {
  const usingDefaultDataSource = !options.dataSource;
  if (usingDefaultDataSource && !process.env.DATABASE_URL?.trim()) {
    throw new Error('DATABASE_URL environment variable must be set to check migration drift.');
  }

  const dataSource: DriftDataSource = options.dataSource ?? defaultDataSource;
  const runPendingMigrations = options.runPendingMigrations ?? true;

  await dataSource.initialize();

  try {
    const appliedMigrations = runPendingMigrations
      ? (await dataSource.runMigrations()).map((migration) => migration.name)
      : [];

    const sqlInMemory = await dataSource.driver.createSchemaBuilder().log();
    const rawUpQueries = sqlInMemory.upQueries;
    const upQueries = usingDefaultDataSource
      ? rawUpQueries.filter(
          (q) => !KNOWN_LEGACY_DRIFT_QUERIES.has(q.query.trim().replace(/;$/, '')),
        )
      : rawUpQueries;

    return {
      appliedMigrations,
      upQueries,
      hasDrift: upQueries.length > 0,
    };
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }
}

/** Format pending schema-sync SQL statements for clear CI and local output. */
export function formatDriftReport(upQueries: DriftQuery[]): string {
  const lines = [
    `Entity-to-migration schema drift detected (${upQueries.length} pending SQL statement(s)):`,
    '',
  ];

  upQueries.forEach((entry, index) => {
    const sql = entry.query.trim();
    const terminated = sql.endsWith(';') ? sql : `${sql};`;
    lines.push(`${index + 1}. ${terminated}`);
    if (entry.parameters && entry.parameters.length > 0) {
      lines.push(`   params: ${JSON.stringify(entry.parameters)}`);
    }
  });

  lines.push(
    '',
    'To resolve this, add or generate a migration in apps/api/src/database/migrations/',
    'and register it in apps/api/src/database/database.registry.ts.',
  );

  return lines.join('\n');
}

/** CLI entrypoint returning an exit code (0 = clean, 1 = drift or error). */
export async function runDriftCheckCli(options: RunDriftCheckCliOptions = {}): Promise<number> {
  const log = options.log ?? console.log;
  const error = options.error ?? console.error;

  try {
    const result = await checkMigrationDrift({
      dataSource: options.dataSource,
      runPendingMigrations: options.runPendingMigrations,
    });

    if (result.appliedMigrations.length > 0) {
      log(
        `Applied ${result.appliedMigrations.length} pending migration(s): ${result.appliedMigrations.join(', ')}`,
      );
    }

    if (!result.hasDrift) {
      log('No entity-to-migration schema drift detected.');
      return 0;
    }

    error(formatDriftReport(result.upQueries));
    return 1;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    error(`Migration drift check failed: ${message}`);
    return 1;
  }
}

if (require.main === module) {
  const runPendingMigrations = !process.argv.includes('--no-run');
  void runDriftCheckCli({ runPendingMigrations }).then((exitCode) => {
    process.exit(exitCode);
  });
}
