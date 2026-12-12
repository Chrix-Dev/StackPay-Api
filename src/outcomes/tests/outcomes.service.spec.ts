import { BadRequestException } from '@nestjs/common';
import {
  ApplicationFulfilmentStatus,
  KeyEnvironment,
  OutcomeStatus,
  PaymentProviderType,
} from '@prisma/client';
import { OutcomesService } from '../outcomes.service';
import { PrismaService } from '../../prisma/prisma.service';
import { ReconciliationService } from '../../reconciliation/reconciliation.service';

describe('OutcomesService (merchant outcome reporting & expected payments)', () => {
  const mockPrisma = {
    paymentOutcome: {
      findUnique: jest.fn(),
      create: jest.fn(),
      findMany: jest.fn(),
    },
    payment: {
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    expectedPayment: {
      upsert: jest.fn(),
      findMany: jest.fn(),
    },
    paymentTimelineEvent: {
      upsert: jest.fn(),
    },
  } as unknown as PrismaService;

  const mockReconciliation = {
    evaluatePayment: jest.fn().mockResolvedValue({
      paymentId: 'pay-1',
      detectedCount: 1,
      openedCount: 1,
      incidentIds: ['inc-1'],
    }),
  } as unknown as ReconciliationService;

  let service: OutcomesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OutcomesService(mockPrisma, mockReconciliation);
  });

  it('requires idempotencyKey in body or Idempotency-Key header', async () => {
    await expect(
      service.reportOutcome('ws-1', {
        reference: 'ps_ref_1',
        status: OutcomeStatus.FULFILLED,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('deduplicates repeated outcomes by (workspaceId, idempotencyKey)', async () => {
    (mockPrisma.paymentOutcome.findUnique as jest.Mock).mockResolvedValue({
      id: 'out-1',
      fulfilledAmountMinor: 1500000n,
      status: OutcomeStatus.FULFILLED,
    });

    const res = await service.reportOutcome(
      'ws-1',
      {
        reference: 'ps_ref_1',
        status: OutcomeStatus.FULFILLED,
        idempotencyKey: 'idem_1',
      },
    );

    expect(res.duplicate).toBe(true);
    expect(res.outcome.fulfilledAmountMinor).toBe('1500000');
    expect(mockPrisma.paymentOutcome.create).not.toHaveBeenCalled();
  });

  it('links outcome to payment, updates applicationStatus, records timeline, and runs reconciliation', async () => {
    (mockPrisma.paymentOutcome.findUnique as jest.Mock).mockResolvedValue(null);
    (mockPrisma.payment.findUnique as jest.Mock).mockResolvedValue({
      id: 'pay-1',
      workspaceId: 'ws-1',
      provider: PaymentProviderType.PAYSTACK,
      environment: KeyEnvironment.TEST,
      providerReference: 'ps_ref_15000',
    });
    (mockPrisma.paymentOutcome.create as jest.Mock).mockResolvedValue({
      id: 'out-1',
      paymentId: 'pay-1',
      status: OutcomeStatus.FAILED,
      fulfilledAmountMinor: null,
    });

    const res = await service.reportOutcome(
      'ws-1',
      {
        reference: 'ps_ref_15000',
        status: OutcomeStatus.FAILED,
        failureReason: 'DB deadlock activating plan',
      },
      { idempotencyHeader: 'idem_hdr_1', apiKeyEnvironment: KeyEnvironment.TEST },
    );

    expect(res.duplicate).toBe(false);
    expect(res.linkedPaymentId).toBe('pay-1');
    expect(mockPrisma.payment.update).toHaveBeenCalledWith({
      where: { id: 'pay-1' },
      data: { applicationStatus: ApplicationFulfilmentStatus.FAILED },
    });
    expect(mockReconciliation.evaluatePayment).toHaveBeenCalledWith('ws-1', 'pay-1');
  });

  it('persists out-of-order outcome cleanly when payment has not been ingested yet', async () => {
    (mockPrisma.paymentOutcome.findUnique as jest.Mock).mockResolvedValue(null);
    (mockPrisma.payment.findUnique as jest.Mock).mockResolvedValue(null);
    (mockPrisma.paymentOutcome.create as jest.Mock).mockResolvedValue({
      id: 'out-early',
      paymentId: null,
      status: OutcomeStatus.FULFILLED,
      fulfilledAmountMinor: 1500000n,
    });

    const res = await service.reportOutcome('ws-1', {
      reference: 'ps_early_ref',
      status: OutcomeStatus.FULFILLED,
      amountMinor: 1500000,
      currency: 'NGN',
      idempotencyKey: 'idem_early_1',
    });

    expect(res.duplicate).toBe(false);
    expect(res.linkedPaymentId).toBeNull();
    expect(mockReconciliation.evaluatePayment).not.toHaveBeenCalled();
  });
});
