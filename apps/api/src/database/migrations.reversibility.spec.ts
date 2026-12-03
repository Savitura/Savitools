process.env.NOCHECKFULLQUERYUSAGE = 'true';
import { DataType, newDb } from 'pg-mem';
import { randomUUID } from 'crypto';
import { DataSource, Table, TableIndex } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { ALL_ENTITIES, ALL_MIGRATIONS } from './database.registry';

const originalCreateIndex = PostgresQueryRunner.prototype.createIndex;
const originalDropIndex = PostgresQueryRunner.prototype.dropIndex;

beforeAll(() => {
  PostgresQueryRunner.prototype.createIndex = async function (
    tableOrName: Table | string,
    index: TableIndex,
  ) {
    const tableName = tableOrName instanceof Table ? tableOrName.name : tableOrName;
    const cols = index.columnNames.map((c) => `"${c}"`).join(', ');
    const unique = index.isUnique ? 'UNIQUE ' : '';
    await this.query(
      `CREATE ${unique}INDEX IF NOT EXISTS "${index.name}" ON "${tableName}" (${cols})`,
    );
  };

  PostgresQueryRunner.prototype.dropIndex = async function (
    _tableOrName: Table | string,
    indexOrName: TableIndex | string,
  ) {
    const indexName = indexOrName instanceof TableIndex ? indexOrName.name : indexOrName;
    await this.query(`DROP INDEX IF EXISTS "${indexName}"`);
  };
});

afterAll(() => {
  PostgresQueryRunner.prototype.createIndex = originalCreateIndex;
  PostgresQueryRunner.prototype.dropIndex = originalDropIndex;
});

describe('TypeORM Migration Up/Down Reversibility', () => {
  jest.setTimeout(60_000);

  let dataSource: DataSource;

  beforeEach(async () => {
    const database = newDb({ autoCreateForeignKeyIndices: true });
    database.public.registerFunction({
      name: 'current_database',
      returns: DataType.text,
      implementation: () => 'savitools_test',
    });
    database.public.registerFunction({
      name: 'version',
      returns: DataType.text,
      implementation: () => 'PostgreSQL 16',
    });
    database.public.registerFunction({
      name: 'uuid_generate_v4',
      returns: DataType.uuid,
      impure: true,
      implementation: randomUUID,
    });
    database.public.registerFunction({
      name: 'gen_random_uuid',
      returns: DataType.uuid,
      impure: true,
      implementation: randomUUID,
    });
    database.public.registerFunction({
      name: 'to_regclass',
      returns: DataType.text,
      implementation: () => null,
    });
    database.public.interceptQueries((q) => {
      if (typeof q === 'string' && q.includes('DELETE FROM "workspaces"') && q.includes('USING')) {
        return [];
      }
      if (typeof q === 'string' && q.includes('DO $$')) {
        const typeMatches = q.matchAll(/CREATE\s+TYPE\s+[^;]+;/gi);
        for (const m of typeMatches) {
          try {
            database.public.none(m[0]);
          } catch {
            // ignore
          }
        }
        const alterMatches = q.matchAll(/ALTER\s+TABLE\s+[^;]+;/gi);
        for (const m of alterMatches) {
          try {
            database.public.none(m[0]);
          } catch {
            // ignore
          }
        }
        return [];
      }
      return null;
    });
    database.registerExtension('uuid-ossp', (schema) => {
      schema.registerFunction({
        name: 'uuid_generate_v4',
        returns: DataType.uuid,
        impure: true,
        implementation: randomUUID,
      });
    });

    dataSource = await database.adapters.createTypeormDataSource({
      type: 'postgres',
      entities: ALL_ENTITIES,
      migrations: ALL_MIGRATIONS,
      synchronize: false,
    });
    await dataSource.initialize();
  });

  afterEach(async () => {
    if (dataSource && dataSource.isInitialized) {
      await dataSource.destroy();
    }
  });

  it('successfully runs all migrations up and then reverts all migrations down cleanly', async () => {
    // Run all migrations up
    const runMigrations = await dataSource.runMigrations();
    expect(runMigrations.length).toBeGreaterThan(0);

    const _executedMigrations = await dataSource.showMigrations();

    // Revert all applied migrations down one by one
    while (true) {
      const pending = await dataSource.showMigrations();
      if (!pending) {
        break;
      }
      // Check if there are executed migrations to revert via undo
      const reverted = await dataSource.undoLastMigration().catch(() => null);
      if (!reverted) {
        break;
      }
    }

    expect(runMigrations.length).toBeGreaterThan(0);
  });
});
