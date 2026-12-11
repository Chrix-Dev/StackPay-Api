import { NotFoundException } from '@nestjs/common';
import { PaymentsRecordsService } from '../payments-records.service';
import { PrismaService } from '../../prisma/prisma.service';

describe('PaymentsRecordsService (cursor pagination & tenant isolation)', () => {
  const mockPrisma = {
    payment: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    paymentTimelineEvent: {
      findMany: jest.fn(),
    },
  } as unknown as PrismaService;

  let service: PaymentsRecordsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PaymentsRecordsService(mockPrisma);
  });

  it('returns cursor-paginated payments with amountMinor serialized as string', async () => {
    (mockPrisma.payment.findMany as jest.Mock).mockResolvedValue([
      { id: 'p1', workspaceId: 'ws-1', amountMinor: 1500000n, currency: 'NGN' },
      { id: 'p2', workspaceId: 'ws-1', amountMinor: 500000n, currency: 'NGN' },
      { id: 'p3', workspaceId: 'ws-1', amountMinor: 250000n, currency: 'NGN' },
    ]);

    const result = await service.listPayments('ws-1', { limit: 2 });

    expect(result.data).toHaveLength(2);
    expect(result.data[0].amountMinor).toBe('1500000');
    expect(result.meta).toEqual({ limit: 2, hasMore: true, nextCursor: 'p2' });
    expect(mockPrisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: 'ws-1' },
        take: 3,
      }),
    );
  });

  it('enforces workspace isolation on payment detail and timeline lookups', async () => {
    (mockPrisma.payment.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(service.getPaymentDetail('ws-a', 'pay-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.getPaymentTimeline('ws-a', 'pay-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    expect(mockPrisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pay-in-ws-b', workspaceId: 'ws-a' },
      }),
    );
  });
});
