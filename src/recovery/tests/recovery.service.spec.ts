import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import {
  ApplicationFulfilmentStatus,
  ConnectionStatus,
  KeyEnvironment,
  PaymentProviderStatus,
  PaymentProviderType,
  RecoveryActionStatus,
} from '@prisma/client';
import { of } from 'rxjs';
import * as crypto from 'crypto';
import { RecoveryService } from '../recovery.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../common/audit-log.service';
import { ProviderConnectionsService } from '../../provider-connections/provider-connections.service';
import { PaystackClientService } from '../../provider-connections/paystack-client.service';

jest.mock('../../common/ssrf.util', () => ({
  assertSafeOutboundUrl: jest.fn().mockResolvedValue(new URL('https://merchant.example.com/recovery')),
}));

describe('RecoveryService (5-gate safe manual recovery)', () => {
  const mockPrisma = {
    incident: { findFirst: jest.fn() },
    webhook: { findFirst: jest.fn() },
    paymentOutcome: { findFirst: jest.fn() },
    recoveryAction: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
    },
    paymentTimelineEvent: { create: jest.fn() },
  } as unknown as PrismaService;

  const mockHttp = { post: jest.fn() } as unknown as HttpService;
  const mockAuditLog = { log: jest.fn() } as unknown as AuditLogService;
  const mockConnections = {
    loadConnectionWithDecryptedSecrets: jest.fn(),
  } as unknown as ProviderConnectionsService;
  const mockPaystack = {
    fetchTransactionByReference: jest.fn(),
  } as unknown as PaystackClientService;

  let service: RecoveryService;

  const sampleIncident = {
    id: 'inc-1',
    workspaceId: 'ws-a',
    payment: {
      id: 'pay-1',
      workspaceId: 'ws-a',
      providerConnectionId: 'conn-1',
      provider: PaymentProviderType.PAYSTACK,
      environment: KeyEnvironment.TEST,
      providerReference: 'ps_ref_15000',
      amountMinor: 1500000n,
      currency: 'NGN',
      providerStatus: PaymentProviderStatus.SUCCEEDED,
      applicationStatus: ApplicationFulfilmentStatus.FAILED,
    },
  };

  const sampleWebhook = {
    id: 'wh-1',
    workspaceId: 'ws-a',
    url: 'https://merchant.example.com/recovery',
    secret: 'whsec_test_signing_secret',
    isActive: true,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    (mockPrisma.recoveryAction.create as jest.Mock).mockImplementation(async ({ data }) => ({
      id: 'rec-1',
      ...data,
    }));
    service = new RecoveryService(
      mockPrisma,
      mockHttp,
      mockAuditLog,
      mockConnections,
      mockPaystack,
    );
  });

  it('rejects cross-workspace incident lookup with 404', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(
      service.triggerSafeRecovery('ws-b', 'dev-b', 'inc-1', {
        webhookId: 'wh-1',
        reason: 'Cross tenant attempt',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('blocks recovery when payment is already FULFILLED (prevents duplicate fulfilment)', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue({
      ...sampleIncident,
      payment: {
        ...sampleIncident.payment,
        applicationStatus: ApplicationFulfilmentStatus.FULFILLED,
      },
    });
    (mockPrisma.webhook.findFirst as jest.Mock).mockResolvedValue(sampleWebhook);
    (mockPrisma.paymentOutcome.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.recoveryAction.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(
      service.triggerSafeRecovery('ws-a', 'dev-a', 'inc-1', {
        webhookId: 'wh-1',
        reason: 'Trying duplicate fulfilment',
      }),
    ).rejects.toThrow(ConflictException);
    expect(mockHttp.post).not.toHaveBeenCalled();
    expect(mockAuditLog.log).toHaveBeenCalledWith(
      'dev-a',
      'SAFE_RECOVERY_REJECTED',
      expect.any(Object),
      expect.objectContaining({ workspaceId: 'ws-a' }),
    );
  });

  it('blocks recovery when a prior DISPATCHED recovery already exists for payment', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue(sampleIncident);
    (mockPrisma.webhook.findFirst as jest.Mock).mockResolvedValue(sampleWebhook);
    (mockPrisma.paymentOutcome.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.recoveryAction.findFirst as jest.Mock).mockResolvedValue({
      id: 'rec-prev',
      eventId: 'rec_evt_previous',
    });

    await expect(
      service.triggerSafeRecovery('ws-a', 'dev-a', 'inc-1', {
        webhookId: 'wh-1',
        reason: 'Duplicate recovery attempt',
      }),
    ).rejects.toThrow(ConflictException);
    expect(mockHttp.post).not.toHaveBeenCalled();
  });

  it('blocks recovery if live Paystack re-verification does not confirm SUCCEEDED or amount mismatches', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue(sampleIncident);
    (mockPrisma.webhook.findFirst as jest.Mock).mockResolvedValue(sampleWebhook);
    (mockPrisma.paymentOutcome.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.recoveryAction.findFirst as jest.Mock).mockResolvedValue(null);
    (mockConnections.loadConnectionWithDecryptedSecrets as jest.Mock).mockResolvedValue({
      connection: {
        id: 'conn-1',
        workspaceId: 'ws-a',
        status: ConnectionStatus.ACTIVE,
      },
      secretKey: 'sk_test_conn_key_1234567890',
    });
    (mockPaystack.fetchTransactionByReference as jest.Mock).mockResolvedValue({
      id: 99,
      reference: 'ps_ref_15000',
      status: 'reversed',
      amount: 1500000,
      currency: 'NGN',
    });

    await expect(
      service.triggerSafeRecovery('ws-a', 'dev-a', 'inc-1', {
        webhookId: 'wh-1',
        reason: 'Live verification should block reversed payment',
      }),
    ).rejects.toThrow(ConflictException);
    expect(mockHttp.post).not.toHaveBeenCalled();
  });

  it('verifies live with Paystack, signs payload with HMAC-SHA256 + stable eventId, dispatches, and audit logs', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue(sampleIncident);
    (mockPrisma.webhook.findFirst as jest.Mock).mockResolvedValue(sampleWebhook);
    (mockPrisma.paymentOutcome.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPrisma.recoveryAction.findFirst as jest.Mock).mockResolvedValue(null);
    (mockConnections.loadConnectionWithDecryptedSecrets as jest.Mock).mockResolvedValue({
      connection: {
        id: 'conn-1',
        workspaceId: 'ws-a',
        status: ConnectionStatus.ACTIVE,
      },
      secretKey: 'sk_test_conn_key_1234567890',
    });
    (mockPaystack.fetchTransactionByReference as jest.Mock).mockResolvedValue({
      id: 99,
      reference: 'ps_ref_15000',
      status: 'success',
      amount: 1500000,
      currency: 'NGN',
    });
    (mockHttp.post as jest.Mock).mockReturnValue(of({ status: 200 }));

    const result = await service.triggerSafeRecovery('ws-a', 'dev-a', 'inc-1', {
      webhookId: 'wh-1',
      reason: 'Verified customer paid 15,000 NGN; triggering fulfilment retry',
    });

    expect(result.status).toBe(RecoveryActionStatus.DISPATCHED);
    expect(result.eventId).toMatch(/^rec_evt_/);
    expect(result.providerVerifiedAmountMinor).toBe('1500000');
    expect(mockHttp.post).toHaveBeenCalledTimes(1);

    const [calledUrl, rawBody, config] = (mockHttp.post as jest.Mock).mock.calls[0];
    expect(calledUrl).toBe('https://merchant.example.com/recovery');
    expect(config.maxRedirects).toBe(0);
    expect(config.headers['x-stackpay-event-id']).toBe(result.eventId);

    const expectedSig = crypto
      .createHmac('sha256', sampleWebhook.secret)
      .update(rawBody)
      .digest('hex');
    expect(config.headers['x-stackpay-signature']).toBe(expectedSig);

    expect(mockPrisma.paymentTimelineEvent.create).toHaveBeenCalledTimes(1);
    expect(mockAuditLog.log).toHaveBeenCalledWith(
      'dev-a',
      'SAFE_RECOVERY_DISPATCHED',
      expect.objectContaining({ eventId: result.eventId }),
      expect.objectContaining({ workspaceId: 'ws-a' }),
    );
  });

  it('rejects incident without linked payment', async () => {
    (mockPrisma.incident.findFirst as jest.Mock).mockResolvedValue({
      id: 'inc-unlinked',
      workspaceId: 'ws-a',
      payment: null,
    });

    await expect(
      service.triggerSafeRecovery('ws-a', 'dev-a', 'inc-unlinked', {
        webhookId: 'wh-1',
        reason: 'Missing payment',
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
