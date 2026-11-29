import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AuthService } from '../auth/auth.service';
import { EncryptionService } from '../../common/encryption.service';
import { PlaygroundController } from './playground.controller';
import { PlaygroundService } from './playground.service';
import { PlaygroundSpecService } from './playground-spec.service';
import { PlaygroundApiKeyService } from './playground-api-key.service';
import { PlaygroundHistoryService } from './playground-history.service';
import { PlaygroundProxyService } from './playground-proxy.service';
import { ApiKey } from './entities/api-key.entity';
import { PlaygroundHistory } from './entities/playground-history.entity';

/**
 * Guards the split of the old ~1,000-line PlaygroundService into the spec /
 * proxy / api-key / history services: Nest must still be able to build every
 * one of them, and the facade must reuse the very same singletons.
 */
describe('Playground DI wiring', () => {
  it('resolves every playground provider through Nest DI', async () => {
    const repo = { find: jest.fn(), findOne: jest.fn(), save: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      controllers: [PlaygroundController],
      providers: [
        PlaygroundSpecService,
        PlaygroundApiKeyService,
        PlaygroundHistoryService,
        PlaygroundProxyService,
        PlaygroundService,
        { provide: getRepositoryToken(ApiKey), useValue: repo },
        { provide: getRepositoryToken(PlaygroundHistory), useValue: repo },
        { provide: AuthService, useValue: {} },
        { provide: ConfigService, useValue: { get: jest.fn() } },
        { provide: JwtService, useValue: {} },
        // EncryptionService is @Global() inside the real app; stubbed here.
        {
          provide: EncryptionService,
          useValue: { encryptForUser: jest.fn(), decryptForUser: jest.fn() },
        },
      ],
    }).compile();

    const controller = moduleRef.get(PlaygroundController);
    expect(controller).toBeDefined();

    // The facade must reuse the same singletons Nest created, not its own.
    const facade = moduleRef.get(PlaygroundService);
    expect(facade.specService).toBe(moduleRef.get(PlaygroundSpecService));
    expect(facade.apiKeyService).toBe(moduleRef.get(PlaygroundApiKeyService));
    expect(facade.historyService).toBe(moduleRef.get(PlaygroundHistoryService));
    expect(facade.proxyService).toBe(moduleRef.get(PlaygroundProxyService));

    // The proxy service must share the key/history services with the facade.
    const proxy = moduleRef.get(PlaygroundProxyService) as unknown as {
      apiKeyService: unknown;
      historyService: unknown;
    };
    expect(proxy.apiKeyService).toBe(facade.apiKeyService);
    expect(proxy.historyService).toBe(facade.historyService);
  });
});
