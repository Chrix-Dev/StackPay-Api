import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bull';
import { ProviderConnectionsModule } from '../provider-connections/provider-connections.module';
import { ReconciliationModule } from '../reconciliation/reconciliation.module';
import { IngestionController } from './ingestion.controller';
import { IngestionService } from './ingestion.service';
import { IngestionProcessor } from './ingestion.processor';
import { IngestionSchedulerService } from './ingestion-scheduler.service';

@Module({
  imports: [
    ProviderConnectionsModule,
    ReconciliationModule,
    BullModule.registerQueue({ name: 'ingestion' }),
  ],
  controllers: [IngestionController],
  providers: [
    IngestionService,
    IngestionProcessor,
    IngestionSchedulerService,
  ],
  exports: [IngestionService],
})
export class IngestionModule {}
