import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import { HttpService } from '@nestjs/axios';
import { PrismaService } from '../prisma/prisma.service';
import { CreateWebhookDto } from './dto/create-webhook.dto';
import { assertSafeOutboundUrl } from '../common/ssrf.util';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';

@Injectable()
export class WebhooksService {
  constructor(
    private prisma: PrismaService,
    private http: HttpService,
    @InjectQueue('webhooks') private webhookQueue: Queue,
  ) {}

  private generateSecret(): string {
    return `whsec_${crypto.randomBytes(32).toString('hex')}`;
  }

  async createWebhook(developerId: string, workspaceId: string, dto: CreateWebhookDto) {
    await assertSafeOutboundUrl(dto.url);

    const webhook = await this.prisma.webhook.create({
      data: {
        url: dto.url,
        description: dto.description,
        secret: this.generateSecret(),
        developerId,
        workspaceId,
      },
    });

    return {
      message: 'Webhook registered. Store this signing secret safely — it will not be shown again.',
      webhook,
    };
  }

  async listWebhooks(workspaceId: string) {
    return this.prisma.webhook.findMany({
      where: { workspaceId },
      select: {
        id: true,
        url: true,
        description: true,
        isActive: true,
        createdAt: true,
      },
    });
  }

  async deleteWebhook(workspaceId: string, webhookId: string) {
    const webhook = await this.prisma.webhook.findFirst({
      where: { id: webhookId, workspaceId },
    });

    if (!webhook) throw new NotFoundException('Webhook not found');

    await this.prisma.$transaction([
      this.prisma.webhookDelivery.deleteMany({ where: { webhookId } }),
      this.prisma.webhook.delete({ where: { id: webhookId } }),
    ]);

    return { message: 'Webhook deleted' };
  }

  async getDeliveries(workspaceId: string, webhookId: string) {
    const webhook = await this.prisma.webhook.findFirst({
      where: { id: webhookId, workspaceId },
    });

    if (!webhook) throw new NotFoundException('Webhook not found');

    return this.prisma.webhookDelivery.findMany({
      where: { webhookId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async testWebhook(workspaceId: string, webhookId: string) {
    const webhook = await this.prisma.webhook.findFirst({
      where: { id: webhookId, workspaceId },
    });

    if (!webhook) throw new NotFoundException('Webhook not found');

    const payload = {
      event: 'test.event',
      data: { message: 'This is a test event from StackPay' },
      timestamp: new Date().toISOString(),
    };

    await this.deliverWebhook(webhook, payload);
    return { message: 'Test event sent' };
  }

  async deliverWebhookById(
    webhookId: string,
    payload: any,
    deliveryId?: string,
    attempts: number = 1,
  ): Promise<boolean> {
    const webhook = await this.prisma.webhook.findUnique({
      where: { id: webhookId },
    });

    if (!webhook || !webhook.isActive) {
      return true; // Webhook deleted or disabled — do not retry
    }

    return this.deliverWebhook(webhook, payload, deliveryId, attempts);
  }

  async deliverWebhook(
    webhook: { id: string; url: string; secret: string },
    payload: any,
    deliveryId?: string,
    attempts: number = 1,
  ): Promise<boolean> {
    await assertSafeOutboundUrl(webhook.url);

    const serializedBody = JSON.stringify(payload);
    const signature = crypto
      .createHmac('sha256', webhook.secret)
      .update(serializedBody)
      .digest('hex');

    let statusCode: number | null = null;
    let success = false;

    try {
      const response = await firstValueFrom(
        this.http.post(webhook.url, serializedBody, {
          headers: {
            'Content-Type': 'application/json',
            'x-stackpay-signature': signature,
          },
          timeout: 5000,
          maxRedirects: 0,
        }),
      );
      statusCode = response.status;
      success = response.status >= 200 && response.status < 300;
    } catch (error: any) {
      statusCode = error?.response?.status ?? null;
    }

    if (deliveryId) {
      await this.prisma.webhookDelivery.upsert({
        where: { id: deliveryId },
        create: {
          id: deliveryId,
          webhookId: webhook.id,
          event: payload.event,
          payload,
          statusCode,
          success,
          attempts,
        },
        update: {
          statusCode,
          success,
          attempts,
        },
      });
    } else {
      await this.prisma.webhookDelivery.create({
        data: {
          webhookId: webhook.id,
          event: payload.event,
          payload,
          statusCode,
          success,
          attempts,
        },
      });
    }

    return success;
  }

  async emitEvent(workspaceId: string, event: string, data: any) {
    const webhooks = await this.prisma.webhook.findMany({
      where: { workspaceId, isActive: true },
      select: { id: true },
    });

    const payload = {
      event,
      data,
      timestamp: new Date().toISOString(),
    };

    for (const webhook of webhooks) {
      const deliveryId = crypto.randomUUID();

      await this.webhookQueue.add(
        'deliver',
        { webhookId: webhook.id, payload, deliveryId },
        {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
        },
      );
    }
  }
}