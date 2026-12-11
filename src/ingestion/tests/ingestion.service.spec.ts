import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  ConnectionStatus,
  IngestionSource,
  KeyEnvironment,
  PaymentProviderStatus,
  PaymentProviderType,
} from '@prisma/client';
import { IngestionService } from '../ingestion.service';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis.service';
import { ProviderConnectionsService } from '../../provider-connections/provider-connections.service';
import { PaystackClientService } from '../../provider-connections/paystack-client.service';

describe('IngestionService (polling, webhook ingest & deduplication)', () => {
  const mockPrisma = {
    providerEvent: {
      findUnique: jest.fn(),
      create: jest.fn(),
    },
    payment: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    paymentTimelineEvent: {
      upsert: jest.fn(),
    },
    providerConnection: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
  } as unknown as PrismaService;

  const mockRedis = {
    acquireLock: jest.fn(),
  } as unknown as RedisService;

  const mockConnections = {
    loadConnectionWithDecryptedSecrets: jest.fn(),
  } as unknown as ProviderConnectionsService;

  const mockPaystackClient = {
    verifyRawWebhookSignature: jest.fn(),
    listTransactions: jest.fn(),
  } as unknown as PaystackClientService;

  const mockQueue = {
    add: jest.fn(),
  } as any;

  let service: IngestionService;

  const sampleConn = {
    id: 'conn-1',
    workspaceId: 'ws-1',
    provider: PaymentProviderType.PAYSTACK,
    environment: KeyEnvironment.TEST,
    status: ConnectionStatus.ACTIVE,
    lastSyncedAt: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    service = new IngestionService(
      mockPrisma,
      mockRedis,
      mockConnections,
      mockPaystackClient,
      mockQueue,
    );
  });

  it('ingests new transaction idempotently creating Payment, ProviderEvent, and timeline event', async () => {
    (mockPrisma.providerEvent.findUnique as jest.Mock).mockResolvedValue(null);
    (mockPrisma.payment.findUnique as jest.Mock).mockResolvedValue(null);
    (mockPrisma.payment.create as jest.Mock).mockResolvedValue({
      id: 'pay-1',
      providerStatus: PaymentProviderStatus.SUCCEEDED,
    });
    (mockPrisma.providerEvent.create as jest.Mock).mockResolvedValue({ id: 'evt-1' });
    (mockPrisma.paymentTimelineEvent.upsert as jest.Mock).mockResolvedValue({});

    const res = await service.ingestPaystackTransaction(
      sampleConn,
      {
        id: 1001,
        reference: 'ps_ref_15000',
        status: 'success',
        amount: 1500000,
        currency: 'NGN',
        customer: { email: 'customer@example.com' },
      },
      { source: IngestionSource.WEBHOOK, eventType: 'charge.success' },
    );

    expect(res).toEqual({
      duplicate: false,
      paymentId: 'pay-1',
      providerEventId: 'evt-1',
    });
    expect(mockPrisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          workspaceId: 'ws-1',
          amountMinor: 1500000n,
          providerStatus: PaymentProviderStatus.SUCCEEDED,
          customerEmailMasked: 'cu***@example.com',
        }),
      }),
    );
  });

  it('detects duplicate provider events without rewriting payment or timeline', async () => {
    (mockPrisma.providerEvent.findUnique as jest.Mock).mockResolvedValue({
      id: 'evt-existing',
      paymentId: 'pay-1',
    });

    const res = await service.ingestPaystackTransaction(
      sampleConn,
      {
        id: 1001,
        reference: 'ps_ref_15000',
        status: 'success',
        amount: 1500000,
        currency: 'NGN',
      },
      { source: IngestionSource.WEBHOOK, eventType: 'charge.success' },
    );

    expect(res).toEqual({
      duplicate: true,
      paymentId: 'pay-1',
      providerEventId: 'evt-existing',
    });
    expect(mockPrisma.payment.create).not.toHaveBeenCalled();
    expect(mockPrisma.providerEvent.create).not.toHaveBeenCalled();
  });

  it('handlePaystackWebhook rejects invalid raw-body signature and unknown/disabled connections', async () => {
    (mockConnections.loadConnectionWithDecryptedSecrets as jest.Mock).mockResolvedValueOnce(
      null,
    );
    await expect(
      service.handlePaystackWebhook('missing', 'sig', {}, Buffer.from('{}')),
    ).rejects.toThrow(NotFoundException);

    (mockConnections.loadConnectionWithDecryptedSecrets as jest.Mock).mockResolvedValueOnce({
      connection: sampleConn,
      secretKey: 'sk_test_1',
      webhookSecret: 'sk_test_1',
    });
    (mockPaystackClient.verifyRawWebhookSignature as jest.Mock).mockReturnValue(false);

    await expect(
      service.handlePaystackWebhook('conn-1', 'bad-sig', {}, Buffer.from('{}')),
    ).rejects.toThrow(BadRequestException);
  });

  it('pollConnection skips cleanly when Redis distributed lock is already held', async () => {
    (mockRedis.acquireLock as jest.Mock).mockResolvedValue(false);

    const res = await service.pollConnection('conn-1');
    expect(res).toEqual({ polled: false, ingestedCount: 0, duplicateCount: 0 });
    expect(mockPaystackClient.listTransactions).not.toHaveBeenCalled();
  });

  it('enqueueConnectionPoll puts only connectionId & workspaceId in Redis queue (no secrets)', async () => {
    (mockPrisma.providerConnection.findFirst as jest.Mock).mockResolvedValue({
      id: 'conn-1',
      workspaceId: 'ws-1',
      status: ConnectionStatus.ACTIVE,
    });
    mockQueue.add.mockResolvedValue({});

    const res = await service.enqueueConnectionPoll('ws-1', 'conn-1');
    expect(res).toEqual({ queued: true, connectionId: 'conn-1' });
    expect(mockQueue.add).toHaveBeenCalledWith(
      'poll-connection',
      { connectionId: 'conn-1', workspaceId: 'ws-1' },
      expect.any(Object),
    );
  });
});
