import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ProviderConnectionsModule } from '../provider-connections/provider-connections.module';
import { RecoveryController } from './recovery.controller';
import { RecoveryService } from './recovery.service';

@Module({
  imports: [HttpModule, ProviderConnectionsModule],
  controllers: [RecoveryController],
  providers: [RecoveryService],
  exports: [RecoveryService],
})
export class RecoveryModule {}
