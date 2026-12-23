import { Module } from '@nestjs/common';
import { FederationController } from './federation.controller';
import { FederationService } from './federation.service';
import { FederationTransportService } from './federation-transport.service';
import { StellarTomlService } from './stellar-toml.service';
import { FederationLookupService } from './federation-lookup.service';

@Module({
  controllers: [FederationController],
  providers: [
    FederationTransportService,
    StellarTomlService,
    FederationLookupService,
    FederationService,
  ],
  exports: [FederationService],
})
export class FederationModule {}
