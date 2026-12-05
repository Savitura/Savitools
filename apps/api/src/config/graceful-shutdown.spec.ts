import {
  INestApplication,
  Injectable,
  Module,
  OnApplicationShutdown,
  OnModuleDestroy,
} from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { readFileSync } from 'fs';
import { join } from 'path';
import { enableGracefulShutdown } from './graceful-shutdown';

/** Stands in for the services that release resources on shutdown. */
@Injectable()
class RecordingTeardown implements OnModuleDestroy, OnApplicationShutdown {
  destroyed = 0;
  shutdowns: (string | undefined)[] = [];

  onModuleDestroy(): void {
    this.destroyed += 1;
  }

  onApplicationShutdown(signal?: string): void {
    this.shutdowns.push(signal);
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !predicate()) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('enableGracefulShutdown', () => {
  let kill: jest.SpyInstance;

  beforeEach(() => {
    // After the teardown hooks run, Nest re-raises the signal with
    // `process.kill(process.pid, signal)`. Intercept it so the suite survives.
    kill = jest.spyOn(process, 'kill').mockImplementation(() => true);
  });

  afterEach(() => {
    kill.mockRestore();
  });

  it('delegates to the application shutdown-hook registration', () => {
    const app = { enableShutdownHooks: jest.fn() };

    enableGracefulShutdown(app as unknown as INestApplication);

    expect(app.enableShutdownHooks).toHaveBeenCalledTimes(1);
  });

  it('turns SIGTERM into a real teardown: hooks run and the adapter closes', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [RecordingTeardown],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    const probe = app.get(RecordingTeardown);
    const close = jest.spyOn(app.getHttpAdapter(), 'close');

    enableGracefulShutdown(app);
    // Real signal delivery passes the signal name to the listener; `emit` needs it explicitly.
    process.emit('SIGTERM', 'SIGTERM');

    await waitFor(() => probe.shutdowns.length > 0);
    await waitFor(() => close.mock.calls.length > 0);

    expect(probe.destroyed).toBe(1);
    expect(probe.shutdowns).toEqual(['SIGTERM']);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('on SIGTERM drains the BullMQ worker and quits its Redis connection, then closes HTTP, then destroys TypeORM', async () => {
    const order: string[] = [];

    // Mirrors the real shutdown wiring: `NotificationWorkerService` drains its
    // BullMQ worker in `onModuleDestroy` (closing the worker also quits the
    // worker's own Redis connection), while `@nestjs/typeorm` destroys the
    // DataSource in `onApplicationShutdown`.
    const workerRedis = { quit: jest.fn(async () => void order.push('redis:quit')) };
    const bullWorker = {
      close: jest.fn(async () => {
        order.push('bullmq:worker-close');
        await workerRedis.quit();
      }),
    };
    const dataSource = { destroy: jest.fn(async () => void order.push('typeorm:destroy')) };

    @Injectable()
    class FakeQueueWorker implements OnModuleDestroy {
      async onModuleDestroy(): Promise<void> {
        await bullWorker.close();
      }
    }

    @Module({ providers: [FakeQueueWorker] })
    class FakeQueueModule {}

    @Injectable()
    class FakeTypeOrmCore implements OnApplicationShutdown {
      async onApplicationShutdown(): Promise<void> {
        await dataSource.destroy();
      }
    }

    @Module({ providers: [FakeTypeOrmCore] })
    class FakeDatabaseModule {}

    const moduleRef = await Test.createTestingModule({
      imports: [FakeDatabaseModule, FakeQueueModule],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    const close = jest.spyOn(app.getHttpAdapter(), 'close').mockImplementation(async () => {
      order.push('http:close');
    });

    enableGracefulShutdown(app);
    await app.init();

    process.emit('SIGTERM', 'SIGTERM');
    await waitFor(() => kill.mock.calls.length > 0);

    expect(close).toHaveBeenCalledTimes(1);
    expect(bullWorker.close).toHaveBeenCalledTimes(1);
    expect(workerRedis.quit).toHaveBeenCalledTimes(1);
    expect(dataSource.destroy).toHaveBeenCalledTimes(1);
    // Nest's signal handler runs onModuleDestroy hooks, then closes the HTTP
    // adapter, then onApplicationShutdown hooks: in-flight jobs drain and their
    // Redis connection is released before the server stops accepting work, and
    // the database outlives both so jobs can still persist their results.
    expect(order).toEqual(['bullmq:worker-close', 'redis:quit', 'http:close', 'typeorm:destroy']);
    expect(kill).toHaveBeenCalledWith(process.pid, 'SIGTERM');
  });

  it('stays unreachable without the call, which is the bug this guards against', async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [RecordingTeardown],
    }).compile();
    const app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    const probe = app.get(RecordingTeardown);

    process.emit('SIGTERM', 'SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(probe.destroyed).toBe(0);
    expect(probe.shutdowns).toEqual([]);
  });

  it('is called by main.ts before the server starts listening', () => {
    const source = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    const call = source.indexOf('enableGracefulShutdown(app)');
    const listen = source.indexOf('await app.listen(');

    expect(call).toBeGreaterThan(-1);
    expect(listen).toBeGreaterThan(-1);
    expect(call).toBeLessThan(listen);
  });
});
