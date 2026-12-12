import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ApplicationFulfilmentStatus,
  IncidentSeverity,
  IncidentType,
  IngestionSource,
  OutcomeStatus,
  PaymentProviderStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { IncidentsService } from '../incidents/incidents.service';
import {
  DEFAULT_DISCREPANCY_THRESHOLDS,
  evaluateExpectedPaymentTimeout,
  evaluatePaymentDiscrepancies,
} from './discrepancy-rules.util';

@Injectable()
export class ReconciliationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly incidentsService: IncidentsService,
  ) {}

  async evaluatePayment(
    workspaceId: string,
    paymentId: string,
    now: Date = new Date(),
  ) {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, workspaceId },
    });

    if (!payment) {
      throw new NotFoundException('Payment record not found');
    }

    const [latestOutcome, expectedPayment, pollEvent, webhookEvent] =
      await Promise.all([
        this.prisma.paymentOutcome.findFirst({
          where: {
            workspaceId,
            OR: [
              { paymentId: payment.id },
              {
                provider: payment.provider,
                environment: payment.environment,
                providerReference: payment.providerReference,
              },
            ],
          },
          orderBy: [{ occurredAt: 'desc' }, { receivedAt: 'desc' }],
        }),
        this.prisma.expectedPayment.findFirst({
          where: {
            workspaceId,
            provider: payment.provider,
            environment: payment.environment,
            providerReference: payment.providerReference,
          },
        }),
        this.prisma.providerEvent.findFirst({
          where: {
            workspaceId,
            paymentId: payment.id,
            source: IngestionSource.POLL,
          },
          select: { id: true },
        }),
        this.prisma.providerEvent.findFirst({
          where: {
            workspaceId,
            paymentId: payment.id,
            source: IngestionSource.WEBHOOK,
          },
          select: { id: true },
        }),
      ]);

    const detected = evaluatePaymentDiscrepancies({
      now,
      payment,
      latestOutcome,
      expectedPayment,
      hasPollConfirmation: Boolean(pollEvent),
      hasWebhookEvent: Boolean(webhookEvent),
    });

    const incidentIds: string[] = [];
    let openedCount = 0;

    for (const discrepancy of detected) {
      const result = await this.incidentsService.openOrUpdateIncident({
        workspaceId,
        paymentId: payment.id,
        expectedPaymentId: expectedPayment?.id ?? null,
        providerReference: payment.providerReference,
        type: discrepancy.type,
        severity: discrepancy.severity,
        title: discrepancy.title,
        description: discrepancy.description,
        evidence: discrepancy.evidence,
      });

      incidentIds.push(result.incident.id);
      if (result.created) {
        openedCount += 1;
      }
    }

    return {
      paymentId: payment.id,
      detectedCount: detected.length,
      openedCount,
      incidentIds,
    };
  }

  async runSweep(options: { workspaceId?: string; now?: Date } = {}) {
    const now = options.now ?? new Date();
    const workspaceFilter = options.workspaceId
      ? { workspaceId: options.workspaceId }
      : {};

    const unsnoozedCount = await this.incidentsService.unsnoozeExpiredIncidents(now);

    const lookbackCutoff = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const candidatePayments = await this.prisma.payment.findMany({
      where: {
        ...workspaceFilter,
        createdAt: { gte: lookbackCutoff },
        OR: [
          {
            providerStatus: PaymentProviderStatus.SUCCEEDED,
            applicationStatus: { not: ApplicationFulfilmentStatus.FULFILLED },
          },
          {
            providerStatus: PaymentProviderStatus.PENDING,
          },
          {
            applicationStatus: ApplicationFulfilmentStatus.FULFILLED,
            providerStatus: { not: PaymentProviderStatus.SUCCEEDED },
          },
        ],
      },
      select: { id: true, workspaceId: true },
      take: 250,
    });

    let incidentsOpened = 0;

    for (const p of candidatePayments) {
      const res = await this.evaluatePayment(p.workspaceId, p.id, now);
      incidentsOpened += res.openedCount;
    }

    // Evaluate expired ExpectedPayment records that never appeared at provider
    const expiredExpected = await this.prisma.expectedPayment.findMany({
      where: {
        ...workspaceFilter,
        paymentId: null,
        expiresAt: { lte: now },
      },
      take: 100,
    });

    for (const exp of expiredExpected) {
      const discrepancy = evaluateExpectedPaymentTimeout(exp, now);
      if (discrepancy) {
        const res = await this.incidentsService.openOrUpdateIncident({
          workspaceId: exp.workspaceId,
          expectedPaymentId: exp.id,
          providerReference: exp.providerReference,
          type: discrepancy.type,
          severity: discrepancy.severity,
          title: discrepancy.title,
          description: discrepancy.description,
          evidence: discrepancy.evidence,
        });
        if (res.created) incidentsOpened += 1;
      }
    }

    // Evaluate orphan FULFILLED outcomes (application fulfilled without any observed provider payment)
    const graceCutoff = new Date(
      now.getTime() - DEFAULT_DISCREPANCY_THRESHOLDS.fulfilledNotPaidGraceMs,
    );
    const orphanFulfilledOutcomes = await this.prisma.paymentOutcome.findMany({
      where: {
        ...workspaceFilter,
        paymentId: null,
        status: OutcomeStatus.FULFILLED,
        occurredAt: { lte: graceCutoff },
      },
      take: 100,
    });

    for (const outcome of orphanFulfilledOutcomes) {
      const res = await this.incidentsService.openOrUpdateIncident({
        workspaceId: outcome.workspaceId,
        providerReference: outcome.providerReference,
        type: IncidentType.FULFILLED_NOT_PAID,
        severity: IncidentSeverity.CRITICAL,
        title: `Application fulfilled order for unobserved payment ${outcome.providerReference}`,
        description: `Merchant application reported FULFILLED for ${outcome.providerReference}, but no matching payment has been observed from ${outcome.provider} within the grace window.`,
        evidence: {
          outcomeId: outcome.id,
          providerReference: outcome.providerReference,
          provider: outcome.provider,
          environment: outcome.environment,
          fulfilledAmountMinor: outcome.fulfilledAmountMinor?.toString() ?? null,
          currency: outcome.currency ?? null,
          occurredAt: outcome.occurredAt.toISOString(),
        },
      });
      if (res.created) incidentsOpened += 1;
    }

    return {
      unsnoozedCount,
      evaluatedPayments: candidatePayments.length,
      evaluatedExpectedPayments: expiredExpected.length,
      evaluatedOrphanOutcomes: orphanFulfilledOutcomes.length,
      incidentsOpened,
    };
  }
}
