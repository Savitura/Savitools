import { DataType, IMemoryDb, newDb } from 'pg-mem';
import { randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { User } from '../auth/entities/user.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { ConnectedAccount } from '../auth/entities/connected-account.entity';
import { VaultKey } from '../auth/entities/vault-key.entity';
import { Workspace } from '../workspace/entities/workspace.entity';
import { ApiKey, ApiKeyProvider } from './entities/api-key.entity';
import { PlaygroundHistory } from './entities/playground-history.entity';
import { PlaygroundService } from './playground.service';

describe('PlaygroundService.listHistory deterministic pagination (Savitura/Savitools#892)', () => {
  jest.setTimeout(30_000);

  let database: IMemoryDb;
  let dataSource: DataSource;
  let repository: Repository<PlaygroundHistory>;
  let service: PlaygroundService;
  let userId: string;
  const sameInstant = new Date(Date.UTC(2026, 0, 1, 12, 0, 0));

  beforeEach(async () => {
    database = newDb({ autoCreateForeignKeyIndices: true });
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
    dataSource = await database.adapters.createTypeormDataSource({
      type: 'postgres',
      entities: [User, RefreshToken, ConnectedAccount, VaultKey, Workspace, ApiKey, PlaygroundHistory],
      synchronize: true,
    });
    await dataSource.initialize();
    repository = dataSource.getRepository(PlaygroundHistory);
    const user = await dataSource.getRepository(User).save({
      email: 'history@example.com',
      passwordHash: null,
      fluxaTenantId: null,
    });
    userId = user.id;
    service = new PlaygroundService(
      { findOne: jest.fn() } as any,
      repository,
      { get: jest.fn(() => undefined) } as any,
      {} as any,
      {} as any,
    );

    const ids = [
      '00000000-0000-0000-0000-000000000001',
      '00000000-0000-0000-0000-000000000002',
      '00000000-0000-0000-0000-000000000003',
      '00000000-0000-0000-0000-000000000004',
      '00000000-0000-0000-0000-000000000005',
    ];
    const providers = [
      ApiKeyProvider.CUSTOM,
      ApiKeyProvider.CUSTOM,
      ApiKeyProvider.CUSTOM,
      ApiKeyProvider.FLUXA,
      ApiKeyProvider.FLUXA,
    ];
    await repository.insert(
      ids.map((id, i) => ({
        id,
        userId,
        provider: providers[i],
        method: 'GET',
        path: `/same/${i}`,
        query: null,
        requestHeaders: null,
        responseStatus: 200,
        responseHeaders: {},
        latencyMs: i,
        createdAt: sameInstant,
      })),
    );
  });

  afterEach(async () => {
    await dataSource.destroy();
  });

  it('orders equal-timestamp entries by id and returns each once across pages', async () => {
    const first = await service.listHistory(userId, { limit: 2, offset: 0 } as any);
    const second = await service.listHistory(userId, { limit: 2, offset: 2 } as any);
    const third = await service.listHistory(userId, { limit: 2, offset: 4 } as any);

    const ids = [...first.items, ...second.items, ...third.items].map((item) => item.id);
    expect(first.total).toBe(5);
    expect(ids).toEqual([
      '00000000-0000-0000-0000-000000000005',
      '00000000-0000-0000-0000-000000000004',
      '00000000-0000-0000-0000-000000000003',
      '00000000-0000-0000-0000-000000000002',
      '00000000-0000-0000-0000-000000000001',
    ]);

    const repeat = await service.listHistory(userId, { limit: 2, offset: 0 } as any);
    expect(repeat.items.map((item) => item.id)).toEqual(first.items.map((item) => item.id));
  });

  it('preserves provider filtering while tie-breaking by id', async () => {
    const first = await service.listHistory(userId, {
      limit: 2,
      offset: 0,
      provider: ApiKeyProvider.FLUXA,
    } as any);
    const second = await service.listHistory(userId, {
      limit: 2,
      offset: 2,
      provider: ApiKeyProvider.FLUXA,
    } as any);

    expect(first.total).toBe(2);
    expect([...first.items, ...second.items].map((item) => item.id)).toEqual([
      '00000000-0000-0000-0000-000000000005',
      '00000000-0000-0000-0000-000000000004',
    ]);
  });
});
