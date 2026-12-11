import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { IngestionService } from './ingestion.service';

@Processor('ingestion')
export class IngestionProcessor {
  constructor(private readonly ingestionService: IngestionService) {}

  @Process('poll-connection')
  async handlePollConnection(job: Job<{ connectionId: string; workspaceId: string }>) {
    const { connectionId } = job.data;
    return this.ingestionService.pollConnection(connectionId);
  }
}
