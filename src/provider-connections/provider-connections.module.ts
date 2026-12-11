import { Module } from '@nestjs/common';
import { HttpModule } from '@nestjs/axios';
import { ProviderConnectionsController } from './provider-connections.controller';
import { ProviderConnectionsService } from './provider-connections.service';
import { PaystackClientService } from './paystack-client.service';

@Module({
  imports: [HttpModule],
  controllers: [ProviderConnectionsController],
  providers: [ProviderConnectionsService, PaystackClientService],
  exports: [ProviderConnectionsService, PaystackClientService],
})
export class ProviderConnectionsModule {}
