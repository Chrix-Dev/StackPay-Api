import { BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { WebhooksService } from '../webhooks.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('WebhooksService security & hygiene', () => {
  const mockPrisma = {
    webhook: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      delete: jest.fn(),
    },
    webhookDelivery: {
      deleteMany: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
    },
    $transaction: jest.fn(),
  } as unknown as PrismaService;

  const mockHttp = {
    post: jest.fn(),
  } as unknown as HttpService;

  const mockQueue = {
    add: jest.fn(),
  } as any;

  let service: WebhooksService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new WebhooksService(mockPrisma, mockHttp, mockQueue);
  });

  it('should reject SSRF URLs on createWebhook before touching DB', async () => {
    await expect(
      service.createWebhook('d1', 'ws-1', { url: 'http://169.254.169.254/latest/meta-data' }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createWebhook('d1', 'ws-1', { url: 'http://localhost:6379' }),
    ).rejects.toThrow(BadRequestException);

    expect(mockPrisma.webhook.create).not.toHaveBeenCalled();
  });

  it('should never select or expose signing secret in listWebhooks', async () => {
    (mockPrisma.webhook.findMany as jest.Mock).mockResolvedValue([]);

    await service.listWebhooks('ws-1');

    expect(mockPrisma.webhook.findMany).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-1' },
      select: {
        id: true,
        url: true,
        description: true,
        isActive: true,
        createdAt: true,
      },
    });
  });

  it('should enqueue webhookId only (never webhook secret) in emitEvent', async () => {
    (mockPrisma.webhook.findMany as jest.Mock).mockResolvedValue([{ id: 'wh_1' }]);
    mockQueue.add.mockResolvedValue({});

    await service.emitEvent('ws-1', 'payment.discrepancy', { ref: 'sp_123' });

    expect(mockQueue.add).toHaveBeenCalledWith(
      'deliver',
      expect.objectContaining({
        webhookId: 'wh_1',
        deliveryId: expect.any(String),
        payload: expect.objectContaining({ event: 'payment.discrepancy' }),
      }),
      expect.objectContaining({ attempts: 3 }),
    );
    const queuedJobData = mockQueue.add.mock.calls[0][1];
    expect(queuedJobData.webhook).toBeUndefined();
    expect(queuedJobData.secret).toBeUndefined();
  });

  it('should delete deliveries and webhook atomically in deleteWebhook', async () => {
    (mockPrisma.webhook.findFirst as jest.Mock).mockResolvedValue({
      id: 'wh_1',
      workspaceId: 'ws-1',
    });
    (mockPrisma.$transaction as jest.Mock).mockResolvedValue([]);

    const result = await service.deleteWebhook('ws-1', 'wh_1');

    expect(result.message).toBe('Webhook deleted');
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });
});
