import { Injectable, BadRequestException } from '@nestjs/common';
import {
  ApplicationFulfilmentStatus,
  KeyEnvironment,
  OutcomeStatus,
  PaymentProviderType,
  TimelineSource,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import { maskEmail } from '../ingestion/payment-normalizer.util';
import { ReportOutcomeDto } from './dto/report-outcome.dto';
import { RegisterExpectedPaymentDto } from './dto/register-expected-payment.dto';

function mapOutcomeToApplicationStatus(
  status: OutcomeStatus,
): ApplicationFulfilmentStatus {
  switch (status) {
    case OutcomeStatus.FULFILLED:
      return ApplicationFulfilmentStatus.FULFILLED;
    case OutcomeStatus.FAILED:
      return ApplicationFulfilmentStatus.FAILED;
    case OutcomeStatus.PENDING:
      return ApplicationFulfilmentStatus.PENDING;
    case OutcomeStatus.NOT_FOUND:
    default:
      return ApplicationFulfilmentStatus.UNKNOWN;
  }
}

@Injectable()
export class OutcomesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliationService: ReconciliationService,
  ) {}

  private serializeOutcome<T extends { fulfilledAmountMinor: bigint | null }>(
    row: T,
  ) {
    return {
      ...row,
      fulfilledAmountMinor:
        row.fulfilledAmountMinor !== null
          ? row.fulfilledAmountMinor.toString()
          : null,
    };
  }

  private serializeExpected<T extends { expectedAmountMinor: bigint }>(row: T) {
    return {
      ...row,
      expectedAmountMinor: row.expectedAmountMinor.toString(),
    };
  }

  async reportOutcome(
    workspaceId: string,
    dto: ReportOutcomeDto,
    context: {
      idempotencyHeader?: string;
      apiKeyEnvironment?: KeyEnvironment;
    } = {},
  ) {
    const reference = dto.reference.trim();
    if (reference.includes('..')) {
      throw new BadRequestException('Invalid payment reference');
    }

    const idempotencyKey = (dto.idempotencyKey ?? context.idempotencyHeader)?.trim();
    if (!idempotencyKey) {
      throw new BadRequestException(
        'idempotencyKey (body field or Idempotency-Key header) is required',
      );
    }

    // Idempotent duplicate check scoped strictly to workspaceId
    const existing = await this.prisma.paymentOutcome.findUnique({
      where: {
        workspaceId_idempotencyKey: {
          workspaceId,
          idempotencyKey,
        },
      },
    });

    if (existing) {
      return {
        duplicate: true,
        outcome: this.serializeOutcome(existing),
        reconciliation: null,
      };
    }

    const provider = dto.provider ?? PaymentProviderType.PAYSTACK;
    const environment =
      context.apiKeyEnvironment ?? dto.environment ?? KeyEnvironment.TEST;
    const currency = dto.currency?.trim().toUpperCase() ?? null;
    const fulfilledAmountMinor =
      dto.amountMinor !== undefined && dto.amountMinor !== null
        ? BigInt(Math.round(dto.amountMinor))
        : null;
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();

    const payment = await this.prisma.payment.findUnique({
      where: {
        workspaceId_provider_environment_providerReference: {
          workspaceId,
          provider,
          environment,
          providerReference: reference,
        },
      },
    });

    const outcome = await this.prisma.paymentOutcome.create({
      data: {
        workspaceId,
        paymentId: payment?.id ?? null,
        provider,
        environment,
        providerReference: reference,
        status: dto.status,
        fulfilledAmountMinor,
        currency,
        idempotencyKey,
        failureReason: dto.failureReason?.trim() ?? null,
        metadata: dto.metadata ?? undefined,
        occurredAt,
      },
    });

    let reconciliation: any = null;

    if (payment) {
      const nextAppStatus = mapOutcomeToApplicationStatus(dto.status);
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { applicationStatus: nextAppStatus },
      });

      await this.prisma.paymentTimelineEvent.upsert({
        where: {
          paymentId_dedupKey: {
            paymentId: payment.id,
            dedupKey: `OUTCOME:${outcome.id}`,
          },
        },
        create: {
          workspaceId,
          paymentId: payment.id,
          source: TimelineSource.MERCHANT_API,
          eventType: `outcome.${dto.status.toLowerCase()}`,
          summary: `Merchant application reported ${dto.status}${dto.failureReason ? ` (${dto.failureReason.trim()})` : ''}`,
          evidence: {
            outcomeId: outcome.id,
            status: dto.status,
            fulfilledAmountMinor: fulfilledAmountMinor?.toString() ?? null,
            currency,
            failureReason: dto.failureReason?.trim() ?? null,
          },
          dedupKey: `OUTCOME:${outcome.id}`,
          occurredAt,
        },
        update: {},
      });

      reconciliation = await this.reconciliationService.evaluatePayment(
        workspaceId,
        payment.id,
      );
    }

    return {
      duplicate: false,
      linkedPaymentId: payment?.id ?? null,
      outcome: this.serializeOutcome(outcome),
      reconciliation,
    };
  }

  async registerExpectedPayment(
    workspaceId: string,
    dto: RegisterExpectedPaymentDto,
    context: { apiKeyEnvironment?: KeyEnvironment } = {},
  ) {
    const reference = dto.reference.trim();
    if (reference.includes('..')) {
      throw new BadRequestException('Invalid payment reference');
    }

    const provider = dto.provider ?? PaymentProviderType.PAYSTACK;
    const environment =
      context.apiKeyEnvironment ?? dto.environment ?? KeyEnvironment.TEST;
    const currency = (dto.currency ?? 'NGN').trim().toUpperCase();
    const expectedAmountMinor = BigInt(Math.round(dto.expectedAmountMinor));
    const expiresInMinutes = dto.expiresInMinutes ?? 30;
    const expiresAt = new Date(Date.now() + expiresInMinutes * 60 * 1000);

    const payment = await this.prisma.payment.findUnique({
      where: {
        workspaceId_provider_environment_providerReference: {
          workspaceId,
          provider,
          environment,
          providerReference: reference,
        },
      },
    });

    const expected = await this.prisma.expectedPayment.upsert({
      where: {
        workspaceId_provider_environment_providerReference: {
          workspaceId,
          provider,
          environment,
          providerReference: reference,
        },
      },
      create: {
        workspaceId,
        paymentId: payment?.id ?? null,
        provider,
        environment,
        providerReference: reference,
        expectedAmountMinor,
        currency,
        customerEmailMasked: maskEmail(dto.customerEmail),
        metadata: dto.metadata ?? undefined,
        expiresAt,
      },
      update: {
        paymentId: payment?.id ?? undefined,
        expectedAmountMinor,
        currency,
        expiresAt,
      },
    });

    let reconciliation: any = null;

    if (payment) {
      if (payment.applicationStatus === ApplicationFulfilmentStatus.UNKNOWN) {
        await this.prisma.payment.update({
          where: { id: payment.id },
          data: { applicationStatus: ApplicationFulfilmentStatus.EXPECTED },
        });
      }

      await this.prisma.paymentTimelineEvent.upsert({
        where: {
          paymentId_dedupKey: {
            paymentId: payment.id,
            dedupKey: `EXPECTED:${expected.id}`,
          },
        },
        create: {
          workspaceId,
          paymentId: payment.id,
          source: TimelineSource.MERCHANT_API,
          eventType: 'payment.expected',
          summary: `Merchant registered expected payment (${currency} ${expectedAmountMinor.toString()} minor)`,
          evidence: {
            expectedPaymentId: expected.id,
            expectedAmountMinor: expectedAmountMinor.toString(),
            currency,
          },
          dedupKey: `EXPECTED:${expected.id}`,
          occurredAt: expected.createdAt,
        },
        update: {},
      });

      reconciliation = await this.reconciliationService.evaluatePayment(
        workspaceId,
        payment.id,
      );
    }

    return {
      expectedPayment: this.serializeExpected(expected),
      reconciliation,
    };
  }

  async listOutcomes(workspaceId: string, reference?: string) {
    const rows = await this.prisma.paymentOutcome.findMany({
      where: {
        workspaceId,
        ...(reference ? { providerReference: reference.trim() } : {}),
      },
      orderBy: [{ occurredAt: 'desc' }, { receivedAt: 'desc' }],
      take: 100,
    });

    return rows.map((row) => this.serializeOutcome(row));
  }

  async listExpectedPayments(workspaceId: string, reference?: string) {
    const rows = await this.prisma.expectedPayment.findMany({
      where: {
        workspaceId,
        ...(reference ? { providerReference: reference.trim() } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });

    return rows.map((row) => this.serializeExpected(row));
  }
}
