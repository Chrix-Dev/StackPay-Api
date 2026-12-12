import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { serializePaymentRecord } from '../ingestion/payment-normalizer.util';
import { QueryPaymentsDto } from './dto/query-payments.dto';

@Injectable()
export class PaymentsRecordsService {
  constructor(private readonly prisma: PrismaService) {}

  async listPayments(workspaceId: string, query: QueryPaymentsDto) {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);

    const where: Record<string, any> = { workspaceId };
    if (query.environment) where.environment = query.environment;
    if (query.providerStatus) where.providerStatus = query.providerStatus;
    if (query.applicationStatus) where.applicationStatus = query.applicationStatus;
    if (query.providerConnectionId) {
      where.providerConnectionId = query.providerConnectionId;
    }
    if (query.reference) {
      where.providerReference = query.reference.trim();
    }

    const rows = await this.prisma.payment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      include: {
        providerConnection: {
          select: {
            id: true,
            label: true,
            provider: true,
            environment: true,
            status: true,
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].id : null;

    return {
      data: items.map((item) => serializePaymentRecord(item)),
      meta: {
        limit,
        hasMore,
        nextCursor,
      },
    };
  }

  async getPaymentDetail(workspaceId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, workspaceId },
      include: {
        providerConnection: {
          select: {
            id: true,
            label: true,
            provider: true,
            environment: true,
            status: true,
          },
        },
        timelineEvents: {
          orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
        },
        providerEvents: {
          orderBy: { receivedAt: 'desc' },
          take: 25,
          select: {
            id: true,
            source: true,
            providerEventType: true,
            providerEventId: true,
            providerReference: true,
            receivedAt: true,
            processedAt: true,
          },
        },
        outcomes: {
          orderBy: [{ occurredAt: 'desc' }, { receivedAt: 'desc' }],
          take: 10,
        },
        incidents: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            type: true,
            severity: true,
            status: true,
            title: true,
            createdAt: true,
            resolvedAt: true,
          },
        },
      },
    });

    if (!payment) {
      throw new NotFoundException('Payment record not found');
    }

    return {
      ...serializePaymentRecord(payment),
      outcomes: (payment.outcomes ?? []).map((o) => ({
        ...o,
        fulfilledAmountMinor:
          o.fulfilledAmountMinor !== null
            ? o.fulfilledAmountMinor.toString()
            : null,
      })),
    };
  }

  async getPaymentTimeline(workspaceId: string, paymentId: string) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, workspaceId },
      select: { id: true, providerReference: true },
    });

    if (!payment) {
      throw new NotFoundException('Payment record not found');
    }

    const timeline = await this.prisma.paymentTimelineEvent.findMany({
      where: { paymentId: payment.id, workspaceId },
      orderBy: [{ occurredAt: 'asc' }, { createdAt: 'asc' }],
    });

    return {
      paymentId: payment.id,
      providerReference: payment.providerReference,
      timeline,
    };
  }
}
