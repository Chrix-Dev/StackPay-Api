import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { WebhooksService } from './webhooks.service';

@Processor('webhooks')
export class WebhookProcessor {
  constructor(private webhooksService: WebhooksService) {}

  @Process('deliver')
  async handleDelivery(job: Job) {
    const { webhookId, webhook, payload, deliveryId } = job.data;
    const attemptNumber = job.attemptsMade + 1;

    const success = webhookId
      ? await this.webhooksService.deliverWebhookById(
          webhookId,
          payload,
          deliveryId,
          attemptNumber,
        )
      : await this.webhooksService.deliverWebhook(
          webhook,
          payload,
          deliveryId,
          attemptNumber,
        );

    if (!success) {
      throw new Error(
        `Webhook delivery failed for deliveryId=${deliveryId ?? 'unknown'} (attempt ${attemptNumber})`,
      );
    }
  }
}