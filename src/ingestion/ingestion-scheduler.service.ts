import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IngestionService } from './ingestion.service';

@Injectable()
export class IngestionSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IngestionSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: ConfigService,
    private readonly ingestionService: IngestionService,
  ) {}

  onModuleInit() {
    if (this.config.get<string>('ENABLE_POLLING_SCHEDULER') !== 'true') {
      return;
    }

    const intervalSeconds = Math.max(
      Number.parseInt(
        this.config.get<string>('POLL_INTERVAL_SECONDS') ?? '60',
        10,
      ) || 60,
      15,
    );

    this.logger.log(
      `Starting Paystack polling scheduler (interval=${intervalSeconds}s)`,
    );

    this.timer = setInterval(() => {
      void this.ingestionService.enqueueAllActiveConnections().catch((err) => {
        this.logger.error(
          `Scheduled polling enqueue failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
      void this.ingestionService.enqueueReconciliationSweep().catch((err) => {
        this.logger.error(
          `Scheduled reconciliation sweep enqueue failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }, intervalSeconds * 1000);

    // Prevent timer from keeping Node process alive during graceful shutdown/tests
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
