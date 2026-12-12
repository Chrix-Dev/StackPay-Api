import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import {
  ApplicationFulfilmentStatus,
  ConnectionStatus,
  OutcomeStatus,
  PaymentProviderStatus,
  RecoveryActionStatus,
  TimelineSource,
} from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditLogService } from '../common/audit-log.service';
import { assertSafeOutboundUrl } from '../common/ssrf.util';
import { ProviderConnectionsService } from '../provider-connections/provider-connections.service';
import { PaystackClientService } from '../provider-connections/paystack-client.service';
import {
  normalizePaystackStatus,
  toBigIntMinorUnits,
} from '../ingestion/payment-normalizer.util';
import { TriggerRecoveryDto } from './dto/trigger-recovery.dto';

@Injectable()
export class RecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly http: HttpService,
    private readonly auditLog: AuditLogService,
    private readonly connectionsService: ProviderConnectionsService,
    private readonly paystackClient: PaystackClientService,
  ) {}

  private serializeAction<T extends { providerVerifiedAmountMinor: bigint | null }>(
    row: T,
  ) {
    return {
      ...row,
      providerVerifiedAmountMinor:
        row.providerVerifiedAmountMinor !== null
          ? row.providerVerifiedAmountMinor.toString()
          : null,
    };
  }

  async listRecoveryActions(workspaceId: string, incidentId: string) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, workspaceId },
      select: { id: true },
    });
    if (!incident) throw new NotFoundException('Incident not found');

    const actions = await this.prisma.recoveryAction.findMany({
      where: { workspaceId, incidentId },
      orderBy: { createdAt: 'desc' },
      include: {
        initiatedBy: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });

    return actions.map((a) => this.serializeAction(a));
  }

  /**
   * Manual, authorised, strictly non-custodial recovery notification.
   * Never moves money, issues refunds, or mutates merchant balances.
   *
   * Mandatory 5-gate safety check:
   * 1. Confirm incident, payment, and webhook belong to the authorised workspace.
   * 2. Verify existing fulfilment state & prevent duplicate fulfilment/recovery.
   * 3. Independently re-verify the payment live with Paystack (status, amount, currency).
   * 4. Dispatch a signed (HMAC-SHA256), SSRF-safe webhook with a stable eventId.
   * 5. Record full evidence in RecoveryAction, PaymentTimelineEvent, and AuditLog.
   */
  async triggerSafeRecovery(
    workspaceId: string,
    actorDeveloperId: string,
    incidentId: string,
    dto: TriggerRecoveryDto,
  ) {
    const incident = await this.prisma.incident.findFirst({
      where: { id: incidentId, workspaceId },
      include: { payment: true },
    });

    if (!incident) {
      throw new NotFoundException('Incident not found');
    }

    if (!incident.payment) {
      throw new BadRequestException(
        'Cannot run recovery on an incident without a linked provider payment',
      );
    }

    const payment = incident.payment;
    if (payment.workspaceId !== workspaceId) {
      throw new NotFoundException('Payment not found in this workspace');
    }

    const webhook = await this.prisma.webhook.findFirst({
      where: { id: dto.webhookId, workspaceId, isActive: true },
    });

    if (!webhook) {
      throw new NotFoundException(
        'Active target webhook not found in this workspace',
      );
    }

    // Validate outbound URL against SSRF before any network operation
    await assertSafeOutboundUrl(webhook.url);

    const eventId = `rec_evt_${crypto.randomUUID()}`;
    const reason = dto.reason.trim();

    // Gate 2: Check existing fulfilment state & prevent duplicate recovery dispatch
    const [fulfilledOutcome, priorDispatched] = await Promise.all([
      this.prisma.paymentOutcome.findFirst({
        where: {
          workspaceId,
          paymentId: payment.id,
          status: OutcomeStatus.FULFILLED,
        },
        select: { id: true },
      }),
      this.prisma.recoveryAction.findFirst({
        where: {
          workspaceId,
          paymentId: payment.id,
          status: RecoveryActionStatus.DISPATCHED,
        },
        select: { id: true, eventId: true },
      }),
    ]);

    if (
      payment.applicationStatus === ApplicationFulfilmentStatus.FULFILLED ||
      fulfilledOutcome
    ) {
      await this.recordRejectedAction({
        workspaceId,
        incidentId: incident.id,
        paymentId: payment.id,
        actorDeveloperId,
        webhookId: webhook.id,
        eventId,
        providerReference: payment.providerReference,
        reason,
        rejectionReason: 'Payment is already marked as FULFILLED',
      });
      throw new ConflictException(
        'Recovery blocked: payment is already fulfilled — duplicate fulfilment prevented',
      );
    }

    if (priorDispatched) {
      await this.recordRejectedAction({
        workspaceId,
        incidentId: incident.id,
        paymentId: payment.id,
        actorDeveloperId,
        webhookId: webhook.id,
        eventId,
        providerReference: payment.providerReference,
        reason,
        rejectionReason: `Recovery already dispatched via eventId=${priorDispatched.eventId}`,
      });
      throw new ConflictException(
        `Recovery blocked: a recovery event (${priorDispatched.eventId}) was already dispatched for this payment`,
      );
    }

    // Gate 3: Independent live verification with Paystack using workspace connection
    const loadedConn =
      await this.connectionsService.loadConnectionWithDecryptedSecrets(
        payment.providerConnectionId,
      );

    if (
      !loadedConn ||
      loadedConn.connection.workspaceId !== workspaceId ||
      loadedConn.connection.status === ConnectionStatus.DISABLED
    ) {
      throw new BadRequestException(
        'Associated provider connection is missing or disabled',
      );
    }

    const liveTx = await this.paystackClient.fetchTransactionByReference(
      loadedConn.secretKey,
      payment.providerReference,
    );

    if (!liveTx) {
      await this.recordRejectedAction({
        workspaceId,
        incidentId: incident.id,
        paymentId: payment.id,
        actorDeveloperId,
        webhookId: webhook.id,
        eventId,
        providerReference: payment.providerReference,
        reason,
        rejectionReason: 'Provider did not return a transaction for this reference',
      });
      throw new ConflictException(
        'Recovery blocked: Paystack could not find this payment reference',
      );
    }

    const liveStatus = normalizePaystackStatus(liveTx.status);
    const liveAmountMinor = toBigIntMinorUnits(liveTx.amount);
    const liveCurrency = (liveTx.currency ?? 'NGN').trim().toUpperCase();

    if (
      liveStatus !== PaymentProviderStatus.SUCCEEDED ||
      liveAmountMinor !== payment.amountMinor ||
      liveCurrency !== payment.currency.toUpperCase()
    ) {
      const rejectionReason = `Live Paystack verification mismatch (status=${liveStatus}, amount=${liveAmountMinor.toString()} ${liveCurrency})`;
      await this.recordRejectedAction({
        workspaceId,
        incidentId: incident.id,
        paymentId: payment.id,
        actorDeveloperId,
        webhookId: webhook.id,
        eventId,
        providerReference: payment.providerReference,
        reason,
        rejectionReason,
        verifiedStatus: liveStatus,
        verifiedAmountMinor: liveAmountMinor,
        verifiedCurrency: liveCurrency,
      });
      throw new ConflictException(`Recovery blocked: ${rejectionReason}`);
    }

    // Gate 4: Dispatch signed, stable-event-ID webhook notification (non-custodial)
    const payload = {
      eventId,
      event: 'recovery.fulfilment_requested',
      workspaceId,
      incidentId: incident.id,
      paymentId: payment.id,
      reference: payment.providerReference,
      verifiedProvider: {
        provider: payment.provider,
        environment: payment.environment,
        status: liveStatus,
        amountMinor: liveAmountMinor.toString(),
        currency: liveCurrency,
        verifiedAt: new Date().toISOString(),
      },
      reason,
      timestamp: new Date().toISOString(),
    };

    const serializedBody = JSON.stringify(payload);
    const signature = crypto
      .createHmac('sha256', webhook.secret)
      .update(serializedBody)
      .digest('hex');

    let httpStatusCode: number | null = null;
    let dispatched = false;
    let failureMsg: string | null = null;

    try {
      const response = await firstValueFrom(
        this.http.post(webhook.url, serializedBody, {
          headers: {
            'Content-Type': 'application/json',
            'x-stackpay-signature': signature,
            'x-stackpay-event-id': eventId,
          },
          timeout: 10_000,
          maxRedirects: 0,
        }),
      );
      httpStatusCode = response.status;
      dispatched = response.status >= 200 && response.status < 300;
      if (!dispatched) {
        failureMsg = `Merchant webhook returned HTTP ${response.status}`;
      }
    } catch (error: any) {
      httpStatusCode = error?.response?.status ?? null;
      failureMsg = error?.message ?? 'Webhook dispatch failed';
    }

    const now = new Date();
    const action = await this.prisma.recoveryAction.create({
      data: {
        workspaceId,
        incidentId: incident.id,
        paymentId: payment.id,
        initiatedByDeveloperId: actorDeveloperId,
        webhookId: webhook.id,
        eventId,
        providerReference: payment.providerReference,
        providerVerifiedStatus: liveStatus,
        providerVerifiedAmountMinor: liveAmountMinor,
        providerVerifiedCurrency: liveCurrency,
        status: dispatched
          ? RecoveryActionStatus.DISPATCHED
          : RecoveryActionStatus.FAILED,
        reason,
        rejectionReason: failureMsg,
        dispatchedToUrl: webhook.url,
        httpStatusCode,
        completedAt: now,
      },
    });

    // Gate 5: Record in PaymentTimelineEvent and AuditLog
    await this.prisma.paymentTimelineEvent.create({
      data: {
        workspaceId,
        paymentId: payment.id,
        source: TimelineSource.USER_ACTION,
        eventType: dispatched ? 'recovery.dispatched' : 'recovery.failed',
        summary: dispatched
          ? `Safe recovery webhook dispatched (${eventId}, HTTP ${httpStatusCode}) after live Paystack verification`
          : `Safe recovery webhook failed (${eventId}): ${failureMsg}`,
        evidence: {
          recoveryActionId: action.id,
          eventId,
          actorDeveloperId,
          httpStatusCode,
          verifiedAmountMinor: liveAmountMinor.toString(),
          verifiedCurrency: liveCurrency,
        },
        occurredAt: now,
      },
    });

    await this.auditLog.log(
      actorDeveloperId,
      dispatched ? 'SAFE_RECOVERY_DISPATCHED' : 'SAFE_RECOVERY_FAILED',
      {
        recoveryActionId: action.id,
        incidentId: incident.id,
        paymentId: payment.id,
        eventId,
        httpStatusCode,
        reason,
      },
      { workspaceId, resourceType: 'RecoveryAction', resourceId: action.id },
    );

    return this.serializeAction(action);
  }

  private async recordRejectedAction(params: {
    workspaceId: string;
    incidentId: string;
    paymentId: string;
    actorDeveloperId: string;
    webhookId: string;
    eventId: string;
    providerReference: string;
    reason: string;
    rejectionReason: string;
    verifiedStatus?: PaymentProviderStatus;
    verifiedAmountMinor?: bigint;
    verifiedCurrency?: string;
  }) {
    const action = await this.prisma.recoveryAction.create({
      data: {
        workspaceId: params.workspaceId,
        incidentId: params.incidentId,
        paymentId: params.paymentId,
        initiatedByDeveloperId: params.actorDeveloperId,
        webhookId: params.webhookId,
        eventId: params.eventId,
        providerReference: params.providerReference,
        providerVerifiedStatus: params.verifiedStatus ?? null,
        providerVerifiedAmountMinor: params.verifiedAmountMinor ?? null,
        providerVerifiedCurrency: params.verifiedCurrency ?? null,
        status: RecoveryActionStatus.REJECTED,
        reason: params.reason,
        rejectionReason: params.rejectionReason,
        completedAt: new Date(),
      },
    });

    await this.auditLog.log(
      params.actorDeveloperId,
      'SAFE_RECOVERY_REJECTED',
      {
        recoveryActionId: action.id,
        incidentId: params.incidentId,
        paymentId: params.paymentId,
        rejectionReason: params.rejectionReason,
      },
      {
        workspaceId: params.workspaceId,
        resourceType: 'RecoveryAction',
        resourceId: action.id,
      },
    );
  }
}
