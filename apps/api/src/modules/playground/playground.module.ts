import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ApiKey } from './entities/api-key.entity';
import { PlaygroundHistory } from './entities/playground-history.entity';
import { PlaygroundController } from './playground.controller';
import { PlaygroundService } from './playground.service';
import { PlaygroundSpecService } from './playground-spec.service';
import { PlaygroundApiKeyService } from './playground-api-key.service';
import { PlaygroundHistoryService } from './playground-history.service';
import { PlaygroundProxyService } from './playground-proxy.service';

@Module({
  imports: [TypeOrmModule.forFeature([ApiKey, PlaygroundHistory]), AuthModule],
  controllers: [PlaygroundController],
  providers: [
    PlaygroundSpecService,
    PlaygroundApiKeyService,
    PlaygroundHistoryService,
    PlaygroundProxyService,
    PlaygroundService,
  ],
  exports: [
    PlaygroundService,
    PlaygroundSpecService,
    PlaygroundApiKeyService,
    PlaygroundHistoryService,
    PlaygroundProxyService,
  ],
})
export class PlaygroundModule {}
