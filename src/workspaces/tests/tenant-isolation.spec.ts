import { NotFoundException } from '@nestjs/common';
import { KeysService } from '../../keys/keys.service';
import { WebhooksService } from '../../webhooks/webhooks.service';
import { DashboardService } from '../../dashboard/dashboard.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../common/audit-log.service';
import { RedisService } from '../../common/redis.service';

describe('Cross-Workspace Tenant Isolation Security Tests', () => {
  const mockPrisma = {
    apiKey: {
      findFirst: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    webhook: {
      findFirst: jest.fn(),
      count: jest.fn(),
    },
    requestLog: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
  } as unknown as PrismaService;

  const mockAuditLog = { log: jest.fn(), getLogs: jest.fn() } as unknown as AuditLogService;
  const mockRedis = { getCount: jest.fn() } as unknown as RedisService;
  const mockHttp = { post: jest.fn() } as any;
  const mockQueue = { add: jest.fn() } as any;

  let keysService: KeysService;
  let webhooksService: WebhooksService;
  let dashboardService: DashboardService;

  beforeEach(() => {
    jest.clearAllMocks();
    keysService = new KeysService(mockPrisma, mockAuditLog, mockRedis);
    webhooksService = new WebhooksService(mockPrisma, mockHttp, mockQueue);
    dashboardService = new DashboardService(mockPrisma, mockAuditLog);
  });

  it('Workspace A cannot revoke, inspect usage, or inspect quota of Workspace B API key', async () => {
    (mockPrisma.apiKey.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(keysService.revokeKey('dev-a', 'ws-a', 'key-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(keysService.getUsage('ws-a', 'key-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(keysService.getQuota('ws-a', 'key-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );

    expect(mockPrisma.apiKey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'key-in-ws-b', workspaceId: 'ws-a' },
      }),
    );
  });

  it('Workspace A cannot delete, test, or read deliveries of Workspace B webhook', async () => {
    (mockPrisma.webhook.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(webhooksService.deleteWebhook('ws-a', 'wh-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(webhooksService.testWebhook('ws-a', 'wh-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(webhooksService.getDeliveries('ws-a', 'wh-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );

    expect(mockPrisma.webhook.findFirst).toHaveBeenCalledWith({
      where: { id: 'wh-in-ws-b', workspaceId: 'ws-a' },
    });
  });

  it('Workspace A cannot read Workspace B request log or cross-tenant stats', async () => {
    (mockPrisma.requestLog.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(dashboardService.getLog('ws-a', 'log-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    expect(mockPrisma.requestLog.findFirst).toHaveBeenCalledWith({
      where: { id: 'log-in-ws-b', workspaceId: 'ws-a' },
    });

    (mockPrisma.requestLog.count as jest.Mock).mockResolvedValue(0);
    (mockPrisma.apiKey.count as jest.Mock).mockResolvedValue(0);
    (mockPrisma.webhook.count as jest.Mock).mockResolvedValue(0);

    const stats = await dashboardService.getStats('ws-a');
    expect(stats.workspaceId).toBe('ws-a');
    expect(mockPrisma.requestLog.count).toHaveBeenCalledWith({
      where: { workspaceId: 'ws-a' },
    });
  });
});
