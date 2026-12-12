import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { IngestionService } from './ingestion.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';

@Processor('ingestion')
export class IngestionProcessor {
  constructor(
    private readonly ingestionService: IngestionService,
    private readonly reconciliationService: ReconciliationService,
  ) {}

  @Process('poll-connection')
  async handlePollConnection(job: Job<{ connectionId: string; workspaceId: string }>) {
    const { connectionId } = job.data;
    return this.ingestionService.pollConnection(connectionId);
  }

  @Process('reconcile-sweep')
  async handleReconciliationSweep() {
    return this.reconciliationService.runSweep();
  }
}
