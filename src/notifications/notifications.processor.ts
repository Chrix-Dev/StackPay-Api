import { Process, Processor } from '@nestjs/bull';
import type { Job } from 'bull';
import { NotificationsService } from './notifications.service';

@Processor('notifications')
export class NotificationsProcessor {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Process('send-email')
  async handleSendEmail(job: Job<{ deliveryId: string; workspaceId: string }>) {
    await this.notificationsService.processDelivery(job.data.deliveryId);
  }
}
