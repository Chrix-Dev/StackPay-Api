import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bull';
import type { Queue } from 'bull';
import {
  ApplicationFulfilmentStatus,
  ConnectionStatus,
  IngestionSource,
  OutcomeStatus,
  PaymentProviderType,
  ProviderConnection,
  TimelineSource,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis.service';
import { ProviderConnectionsService } from '../provider-connections/provider-connections.service';
import {
  PaystackClientService,
  PaystackRawTransaction,
} from '../provider-connections/paystack-client.service';
import { ReconciliationService } from '../reconciliation/reconciliation.service';
import {
  computeEventPayloadHash,
  maskEmail,
  normalizePaystackStatus,
  resolveNextProviderStatus,
  sanitizePaystackTransaction,
  toBigIntMinorUnits,
} from './payment-normalizer.util';

export interface IngestTransactionResult {
  duplicate: boolean;
  paymentId: string | null;
  providerEventId: string | null;
}

const MAX_POLL_PAGES_PER_RUN = 5;
const POLL_PAGE_SIZE = 50;
const LOOKBACK_OVERLAP_MS = 5 * 60 * 1000; // 5-minute overlap prevents missed edge transactions
const INITIAL_LOOKBACK_MS = 24 * 60 * 60 * 1000; // 24 hours on first sync

@Injectable()
export class IngestionService {
  private readonly logger = new Logger(IngestionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly connectionsService: ProviderConnectionsService,
    private readonly paystackClient: PaystackClientService,
    @InjectQueue('ingestion') private readonly ingestionQueue: Queue,
    private readonly reconciliationService?: ReconciliationService,
  ) {}

  async ingestPaystackTransaction(
    connection: Pick<
      ProviderConnection,
      'id' | 'workspaceId' | 'provider' | 'environment'
    >,
    tx: PaystackRawTransaction,
    options: {
      source: IngestionSource;
      eventType: string;
      providerEventId?: string | null;
    },
  ): Promise<IngestTransactionResult> {
    const reference = tx?.reference?.trim();
    if (!reference) {
      return { duplicate: false, paymentId: null, providerEventId: null };
    }

    const incomingStatus = normalizePaystackStatus(tx.status);
    const amountMinor = toBigIntMinorUnits(tx.amount);
    const currency = (tx.currency ?? 'NGN').trim().toUpperCase();
    const sanitized = sanitizePaystackTransaction(tx);
    const providerTxId =
      tx.id !== undefined && tx.id !== null ? String(tx.id) : null;

    const payloadHash = computeEventPayloadHash({
      source: options.source,
      eventType: options.eventType,
      reference,
      status: incomingStatus,
      amountMinor,
      currency,
      providerEventId: options.providerEventId ?? providerTxId,
    });

    const existingEvent = await this.prisma.providerEvent.findUnique({
      where: {
        workspaceId_providerConnectionId_payloadHash: {
          workspaceId: connection.workspaceId,
          providerConnectionId: connection.id,
          payloadHash,
        },
      },
      select: { id: true, paymentId: true },
    });

    if (existingEvent) {
      return {
        duplicate: true,
        paymentId: existingEvent.paymentId,
        providerEventId: existingEvent.id,
      };
    }

    const now = new Date();
    const paidAt = tx.paid_at ? new Date(tx.paid_at) : null;
    const validPaidAt =
      paidAt && !Number.isNaN(paidAt.getTime()) ? paidAt : null;
    const createdAtRaw = tx.created_at ? new Date(tx.created_at) : null;
    const occurredAt =
      validPaidAt ??
      (createdAtRaw && !Number.isNaN(createdAtRaw.getTime())
        ? createdAtRaw
        : now);

    const existingPayment = await this.prisma.payment.findUnique({
      where: {
        workspaceId_provider_environment_providerReference: {
          workspaceId: connection.workspaceId,
          provider: connection.provider,
          environment: connection.environment,
          providerReference: reference,
        },
      },
    });

    const nextProviderStatus = resolveNextProviderStatus(
      existingPayment?.providerStatus,
      incomingStatus,
    );

    const payment = existingPayment
      ? await this.prisma.payment.update({
          where: { id: existingPayment.id },
          data: {
            providerStatus: nextProviderStatus,
            providerTransactionId:
              providerTxId ?? existingPayment.providerTransactionId,
            amountMinor:
              amountMinor > 0n ? amountMinor : existingPayment.amountMinor,
            currency,
            customerEmailMasked:
              maskEmail(tx.customer?.email) ??
              existingPayment.customerEmailMasked,
            channel: tx.channel ?? existingPayment.channel,
            paidAt: validPaidAt ?? existingPayment.paidAt,
            lastProviderCheckedAt: now,
          },
        })
      : await this.prisma.payment.create({
          data: {
            workspaceId: connection.workspaceId,
            providerConnectionId: connection.id,
            provider: connection.provider,
            environment: connection.environment,
            providerReference: reference,
            providerTransactionId: providerTxId,
            amountMinor,
            currency,
            providerStatus: nextProviderStatus,
            customerEmailMasked: maskEmail(tx.customer?.email),
            channel: tx.channel ?? null,
            paidAt: validPaidAt,
            firstSeenAt: now,
            lastProviderCheckedAt: now,
          },
        });

    const providerEvent = await this.prisma.providerEvent.create({
      data: {
        workspaceId: connection.workspaceId,
        providerConnectionId: connection.id,
        paymentId: payment.id,
        provider: connection.provider,
        source: options.source,
        providerEventType: options.eventType,
        providerEventId: options.providerEventId ?? providerTxId,
        providerReference: reference,
        payloadHash,
        rawPayload: sanitized,
        receivedAt: now,
        processedAt: now,
      },
    });

    const timelineSource =
      options.source === IngestionSource.WEBHOOK
        ? TimelineSource.PROVIDER_WEBHOOK
        : TimelineSource.PROVIDER_POLL;
    const dedupKey = `${timelineSource}:${options.eventType}:${incomingStatus}:${amountMinor.toString()}`;

    await this.prisma.paymentTimelineEvent.upsert({
      where: {
        paymentId_dedupKey: {
          paymentId: payment.id,
          dedupKey,
        },
      },
      create: {
        workspaceId: connection.workspaceId,
        paymentId: payment.id,
        source: timelineSource,
        eventType: options.eventType,
        summary: `Paystack ${options.source === IngestionSource.WEBHOOK ? 'webhook' : 'poll'} reported status ${incomingStatus} (${currency} ${amountMinor.toString()} minor units)`,
        evidence: sanitized,
        dedupKey,
        occurredAt,
      },
      update: {},
    });

    // Out-of-order linking: bind any outcomes or expected payments reported before provider ingestion
    await this.linkOutOfOrderMerchantRecords(
      connection.workspaceId,
      payment.id,
      connection.provider,
      connection.environment,
      reference,
      payment.applicationStatus,
    );

    if (this.reconciliationService) {
      await this.reconciliationService.evaluatePayment(
        connection.workspaceId,
        payment.id,
      );
    }

    return {
      duplicate: false,
      paymentId: payment.id,
      providerEventId: providerEvent.id,
    };
  }

  private async linkOutOfOrderMerchantRecords(
    workspaceId: string,
    paymentId: string,
    provider: PaymentProviderType,
    environment: ProviderConnection['environment'],
    providerReference: string,
    currentApplicationStatus: ApplicationFulfilmentStatus,
  ): Promise<void> {
    if (!this.prisma.expectedPayment || !this.prisma.paymentOutcome) {
      return;
    }

    const [linkedExpected, linkedOutcomes] = await Promise.all([
      this.prisma.expectedPayment.updateMany({
        where: {
          workspaceId,
          provider,
          environment,
          providerReference,
          paymentId: null,
        },
        data: { paymentId },
      }),
      this.prisma.paymentOutcome.updateMany({
        where: {
          workspaceId,
          provider,
          environment,
          providerReference,
          paymentId: null,
        },
        data: { paymentId },
      }),
    ]);

    if (linkedOutcomes.count > 0) {
      const latestOutcome = await this.prisma.paymentOutcome.findFirst({
        where: { workspaceId, paymentId },
        orderBy: [{ occurredAt: 'desc' }, { receivedAt: 'desc' }],
      });

      if (latestOutcome) {
        const mappedStatus =
          latestOutcome.status === OutcomeStatus.FULFILLED
            ? ApplicationFulfilmentStatus.FULFILLED
            : latestOutcome.status === OutcomeStatus.FAILED
              ? ApplicationFulfilmentStatus.FAILED
              : latestOutcome.status === OutcomeStatus.PENDING
                ? ApplicationFulfilmentStatus.PENDING
                : ApplicationFulfilmentStatus.UNKNOWN;

        await this.prisma.payment.update({
          where: { id: paymentId },
          data: { applicationStatus: mappedStatus },
        });
      }
    } else if (
      linkedExpected.count > 0 &&
      currentApplicationStatus === ApplicationFulfilmentStatus.UNKNOWN
    ) {
      await this.prisma.payment.update({
        where: { id: paymentId },
        data: { applicationStatus: ApplicationFulfilmentStatus.EXPECTED },
      });
    }
  }

  async handlePaystackWebhook(
    connectionId: string,
    signature: string | undefined,
    payload: any,
    rawBody: Buffer | undefined,
  ) {
    const loaded =
      await this.connectionsService.loadConnectionWithDecryptedSecrets(
        connectionId,
      );

    if (!loaded || loaded.connection.status === ConnectionStatus.DISABLED) {
      throw new NotFoundException('Provider connection not found or disabled');
    }

    if (loaded.connection.provider !== PaymentProviderType.PAYSTACK) {
      throw new BadRequestException('Connection is not a Paystack connection');
    }

    const isValid = this.paystackClient.verifyRawWebhookSignature(
      loaded.webhookSecret,
      signature,
      rawBody,
    );

    if (!isValid) {
      throw new BadRequestException('Invalid webhook signature');
    }

    const eventType =
      typeof payload?.event === 'string' ? payload.event : 'unknown';
    const data = payload?.data;

    if (!data || typeof data.reference !== 'string') {
      return { received: true, ignored: true };
    }

    const result = await this.ingestPaystackTransaction(loaded.connection, data, {
      source: IngestionSource.WEBHOOK,
      eventType,
      providerEventId:
        data.id !== undefined && data.id !== null ? String(data.id) : null,
    });

    return {
      received: true,
      duplicate: result.duplicate,
      paymentId: result.paymentId,
    };
  }

  async pollConnection(connectionId: string): Promise<{
    polled: boolean;
    ingestedCount: number;
    duplicateCount: number;
  }> {
    const lockKey = `lock:poll:${connectionId}`;
    const lockAcquired = await this.redis.acquireLock(lockKey, 55);
    if (!lockAcquired) {
      return { polled: false, ingestedCount: 0, duplicateCount: 0 };
    }

    const loaded =
      await this.connectionsService.loadConnectionWithDecryptedSecrets(
        connectionId,
      );

    if (
      !loaded ||
      loaded.connection.status === ConnectionStatus.DISABLED ||
      loaded.connection.status === ConnectionStatus.INVALID_CREDENTIALS
    ) {
      return { polled: false, ingestedCount: 0, duplicateCount: 0 };
    }

    const { connection, secretKey } = loaded;
    const now = new Date();
    const from = connection.lastSyncedAt
      ? new Date(connection.lastSyncedAt.getTime() - LOOKBACK_OVERLAP_MS)
      : new Date(now.getTime() - INITIAL_LOOKBACK_MS);

    let ingestedCount = 0;
    let duplicateCount = 0;

    try {
      for (let page = 1; page <= MAX_POLL_PAGES_PER_RUN; page++) {
        const result = await this.paystackClient.listTransactions(secretKey, {
          from,
          to: now,
          page,
          perPage: POLL_PAGE_SIZE,
        });

        for (const tx of result.transactions) {
          const outcome = await this.ingestPaystackTransaction(connection, tx, {
            source: IngestionSource.POLL,
            eventType: 'transaction.polled',
          });
          if (outcome.duplicate) {
            duplicateCount += 1;
          } else if (outcome.paymentId) {
            ingestedCount += 1;
          }
        }

        if (
          page >= result.meta.pageCount ||
          result.transactions.length < POLL_PAGE_SIZE
        ) {
          break;
        }
      }

      await this.prisma.providerConnection.update({
        where: { id: connection.id },
        data: {
          status: ConnectionStatus.ACTIVE,
          lastSyncedAt: now,
          healthCheckedAt: now,
          lastErrorCode: null,
          lastErrorMessage: null,
        },
      });

      return { polled: true, ingestedCount, duplicateCount };
    } catch (error: any) {
      const status = error?.response?.status;
      const nextStatus =
        status === 401 || status === 403
          ? ConnectionStatus.INVALID_CREDENTIALS
          : ConnectionStatus.DEGRADED;

      await this.prisma.providerConnection.update({
        where: { id: connection.id },
        data: {
          status: nextStatus,
          healthCheckedAt: now,
          lastErrorCode: status ? `HTTP_${status}` : 'POLL_ERROR',
          lastErrorMessage:
            error?.response?.data?.message ??
            error?.message ??
            'Polling failed',
        },
      });

      this.logger.warn(
        `Paystack poll failed for connection=${connection.id} workspace=${connection.workspaceId}: ${status ?? error?.message}`,
      );

      throw error;
    }
  }

  async enqueueConnectionPoll(workspaceId: string, connectionId: string) {
    const connection = await this.prisma.providerConnection.findFirst({
      where: { id: connectionId, workspaceId },
      select: { id: true, workspaceId: true, status: true },
    });

    if (!connection) {
      throw new NotFoundException('Provider connection not found');
    }

    if (connection.status === ConnectionStatus.DISABLED) {
      throw new BadRequestException('Cannot sync a disabled provider connection');
    }

    await this.ingestionQueue.add(
      'poll-connection',
      { connectionId: connection.id, workspaceId: connection.workspaceId },
      {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );

    return { queued: true, connectionId: connection.id };
  }

  async enqueueAllActiveConnections(): Promise<number> {
    const connections = await this.prisma.providerConnection.findMany({
      where: {
        provider: PaymentProviderType.PAYSTACK,
        status: { in: [ConnectionStatus.ACTIVE, ConnectionStatus.DEGRADED] },
      },
      select: { id: true, workspaceId: true },
    });

    for (const conn of connections) {
      await this.ingestionQueue.add(
        'poll-connection',
        { connectionId: conn.id, workspaceId: conn.workspaceId },
        {
          attempts: 2,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: 50,
          removeOnFail: 50,
        },
      );
    }

    return connections.length;
  }

  async enqueueReconciliationSweep(): Promise<void> {
    await this.ingestionQueue.add(
      'reconcile-sweep',
      {},
      {
        attempts: 2,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: 50,
        removeOnFail: 50,
      },
    );
  }
}
