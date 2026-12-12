import {
  ApplicationFulfilmentStatus,
  IncidentSeverity,
  IncidentType,
  OutcomeStatus,
  PaymentProviderStatus,
} from '@prisma/client';

export interface DiscrepancyThresholds {
  paidNotFulfilledGraceMs: number;
  fulfilledNotPaidGraceMs: number;
  stuckPendingThresholdMs: number;
  missingWebhookGraceMs: number;
}

export const DEFAULT_DISCREPANCY_THRESHOLDS: DiscrepancyThresholds = {
  paidNotFulfilledGraceMs: 5 * 60 * 1000, // 5 minutes
  fulfilledNotPaidGraceMs: 5 * 60 * 1000, // 5 minutes
  stuckPendingThresholdMs: 30 * 60 * 1000, // 30 minutes
  missingWebhookGraceMs: 10 * 60 * 1000, // 10 minutes
};

export interface PaymentEvaluationInput {
  now: Date;
  payment: {
    id: string;
    providerReference: string;
    providerStatus: PaymentProviderStatus;
    applicationStatus: ApplicationFulfilmentStatus;
    amountMinor: bigint;
    currency: string;
    paidAt?: Date | null;
    firstSeenAt: Date;
  };
  latestOutcome: {
    id: string;
    status: OutcomeStatus;
    fulfilledAmountMinor?: bigint | null;
    currency?: string | null;
    failureReason?: string | null;
    occurredAt: Date;
  } | null;
  expectedPayment: {
    id: string;
    expectedAmountMinor: bigint;
    currency: string;
    expiresAt?: Date | null;
  } | null;
  hasPollConfirmation: boolean;
  hasWebhookEvent: boolean;
  thresholds?: Partial<DiscrepancyThresholds>;
}

export interface DetectedDiscrepancy {
  type: IncidentType;
  severity: IncidentSeverity;
  title: string;
  description: string;
  evidence: Record<string, any>;
}

export function evaluatePaymentDiscrepancies(
  input: PaymentEvaluationInput,
): DetectedDiscrepancy[] {
  const thresholds: DiscrepancyThresholds = {
    ...DEFAULT_DISCREPANCY_THRESHOLDS,
    ...(input.thresholds ?? {}),
  };

  const { now, payment, latestOutcome, expectedPayment } = input;
  const discrepancies: DetectedDiscrepancy[] = [];
  const paymentCurrency = payment.currency.toUpperCase();
  const settledReferenceTime = payment.paidAt ?? payment.firstSeenAt;
  const elapsedSinceSettlementMs = now.getTime() - settledReferenceTime.getTime();

  // 1. PAID_NOT_FULFILLED
  if (payment.providerStatus === PaymentProviderStatus.SUCCEEDED) {
    const explicitlyFailed =
      latestOutcome?.status === OutcomeStatus.FAILED ||
      latestOutcome?.status === OutcomeStatus.NOT_FOUND;

    const unfulfilledPastGrace =
      payment.applicationStatus !== ApplicationFulfilmentStatus.FULFILLED &&
      latestOutcome?.status !== OutcomeStatus.FULFILLED &&
      elapsedSinceSettlementMs >= thresholds.paidNotFulfilledGraceMs;

    if (explicitlyFailed || unfulfilledPastGrace) {
      discrepancies.push({
        type: IncidentType.PAID_NOT_FULFILLED,
        severity: IncidentSeverity.CRITICAL,
        title: `Customer paid (${paymentCurrency} ${payment.amountMinor.toString()} minor) but application did not fulfil`,
        description: explicitlyFailed
          ? `Provider confirmed payment ${payment.providerReference} as SUCCEEDED, while merchant application reported ${latestOutcome?.status}${latestOutcome?.failureReason ? `: ${latestOutcome.failureReason}` : ''}.`
          : `Provider confirmed payment ${payment.providerReference} as SUCCEEDED, but no successful application fulfilment was reported within the grace window.`,
        evidence: {
          providerReference: payment.providerReference,
          providerStatus: payment.providerStatus,
          applicationStatus: payment.applicationStatus,
          providerAmountMinor: payment.amountMinor.toString(),
          providerCurrency: paymentCurrency,
          latestOutcomeStatus: latestOutcome?.status ?? null,
          failureReason: latestOutcome?.failureReason ?? null,
          paidAt: payment.paidAt?.toISOString() ?? null,
          elapsedSinceSettlementMs,
        },
      });
    }
  }

  // 2. FULFILLED_NOT_PAID
  if (latestOutcome?.status === OutcomeStatus.FULFILLED) {
    const providerNegativelyFinal =
      payment.providerStatus === PaymentProviderStatus.FAILED ||
      payment.providerStatus === PaymentProviderStatus.REVERSED ||
      payment.providerStatus === PaymentProviderStatus.ABANDONED;

    const providerUnconfirmedPastGrace =
      (payment.providerStatus === PaymentProviderStatus.PENDING ||
        payment.providerStatus === PaymentProviderStatus.INITIALIZED) &&
      now.getTime() - latestOutcome.occurredAt.getTime() >=
        thresholds.fulfilledNotPaidGraceMs;

    if (providerNegativelyFinal || providerUnconfirmedPastGrace) {
      discrepancies.push({
        type: IncidentType.FULFILLED_NOT_PAID,
        severity: IncidentSeverity.CRITICAL,
        title: `Application fulfilled order for unconfirmed/failed payment ${payment.providerReference}`,
        description: `Merchant application reported FULFILLED for ${payment.providerReference}, but payment provider status is ${payment.providerStatus}.`,
        evidence: {
          providerReference: payment.providerReference,
          providerStatus: payment.providerStatus,
          latestOutcomeStatus: latestOutcome.status,
          outcomeOccurredAt: latestOutcome.occurredAt.toISOString(),
          fulfilledAmountMinor: latestOutcome.fulfilledAmountMinor?.toString() ?? null,
        },
      });
    }
  }

  // 3. AMOUNT_MISMATCH
  if (payment.providerStatus === PaymentProviderStatus.SUCCEEDED) {
    const outcomeAmountMismatch =
      latestOutcome?.status === OutcomeStatus.FULFILLED &&
      latestOutcome.fulfilledAmountMinor !== null &&
      latestOutcome.fulfilledAmountMinor !== undefined &&
      latestOutcome.fulfilledAmountMinor !== payment.amountMinor;

    const expectedAmountMismatch =
      expectedPayment !== null &&
      expectedPayment.expectedAmountMinor !== payment.amountMinor;

    if (outcomeAmountMismatch || expectedAmountMismatch) {
      discrepancies.push({
        type: IncidentType.AMOUNT_MISMATCH,
        severity: IncidentSeverity.HIGH,
        title: `Amount mismatch detected for payment ${payment.providerReference}`,
        description: `Provider settled ${payment.amountMinor.toString()} minor units (${paymentCurrency}), which does not match expected/fulfilled amount.`,
        evidence: {
          providerReference: payment.providerReference,
          providerAmountMinor: payment.amountMinor.toString(),
          expectedAmountMinor: expectedPayment?.expectedAmountMinor.toString() ?? null,
          fulfilledAmountMinor:
            latestOutcome?.fulfilledAmountMinor?.toString() ?? null,
          currency: paymentCurrency,
        },
      });
    }
  }

  // 4. CURRENCY_MISMATCH
  if (payment.providerStatus === PaymentProviderStatus.SUCCEEDED) {
    const outcomeCurrency = latestOutcome?.currency?.trim().toUpperCase() ?? null;
    const expectedCurrency = expectedPayment?.currency?.trim().toUpperCase() ?? null;

    const outcomeCurrencyMismatch =
      outcomeCurrency !== null && outcomeCurrency !== paymentCurrency;
    const expectedCurrencyMismatch =
      expectedCurrency !== null && expectedCurrency !== paymentCurrency;

    if (outcomeCurrencyMismatch || expectedCurrencyMismatch) {
      discrepancies.push({
        type: IncidentType.CURRENCY_MISMATCH,
        severity: IncidentSeverity.HIGH,
        title: `Currency mismatch detected for payment ${payment.providerReference}`,
        description: `Provider settled payment in ${paymentCurrency}, while application/expected currency was ${outcomeCurrency ?? expectedCurrency}.`,
        evidence: {
          providerReference: payment.providerReference,
          providerCurrency: paymentCurrency,
          expectedCurrency,
          outcomeCurrency,
        },
      });
    }
  }

  // 5. STUCK_PENDING (Never flags ABANDONED checkouts!)
  if (
    payment.providerStatus === PaymentProviderStatus.PENDING &&
    now.getTime() - payment.firstSeenAt.getTime() >=
      thresholds.stuckPendingThresholdMs
  ) {
    discrepancies.push({
      type: IncidentType.STUCK_PENDING,
      severity: IncidentSeverity.MEDIUM,
      title: `Payment ${payment.providerReference} stuck in PENDING state`,
      description: `Payment has remained PENDING since ${payment.firstSeenAt.toISOString()}, exceeding the ${Math.round(thresholds.stuckPendingThresholdMs / 60000)} minute threshold.`,
      evidence: {
        providerReference: payment.providerReference,
        providerStatus: payment.providerStatus,
        firstSeenAt: payment.firstSeenAt.toISOString(),
        elapsedMs: now.getTime() - payment.firstSeenAt.getTime(),
      },
    });
  }

  // 6. MISSING_PROVIDER_EVENT (ONLY after independent poll confirmed SUCCEEDED + grace elapsed)
  if (
    payment.providerStatus === PaymentProviderStatus.SUCCEEDED &&
    input.hasPollConfirmation &&
    !input.hasWebhookEvent &&
    elapsedSinceSettlementMs >= thresholds.missingWebhookGraceMs
  ) {
    discrepancies.push({
      type: IncidentType.MISSING_PROVIDER_EVENT,
      severity: IncidentSeverity.LOW,
      title: `Provider webhook not received for settled payment ${payment.providerReference}`,
      description: `Independent Paystack polling confirmed payment ${payment.providerReference} as SUCCEEDED, but no provider webhook event was received within the grace period.`,
      evidence: {
        providerReference: payment.providerReference,
        providerStatus: payment.providerStatus,
        hasPollConfirmation: true,
        hasWebhookEvent: false,
        elapsedSinceSettlementMs,
      },
    });
  }

  return discrepancies;
}

export function evaluateExpectedPaymentTimeout(
  expected: {
    id: string;
    providerReference: string;
    expectedAmountMinor: bigint;
    currency: string;
    expiresAt: Date | null;
    paymentId: string | null;
  },
  now: Date,
): DetectedDiscrepancy | null {
  if (expected.paymentId || !expected.expiresAt || expected.expiresAt > now) {
    return null;
  }

  return {
    type: IncidentType.EXPECTED_NOT_OBSERVED,
    severity: IncidentSeverity.MEDIUM,
    title: `Expected payment ${expected.providerReference} was not observed at provider`,
    description: `Registered expected payment ${expected.providerReference} (${expected.currency} ${expected.expectedAmountMinor.toString()} minor) expired at ${expected.expiresAt.toISOString()} without appearing at the payment provider.`,
    evidence: {
      expectedPaymentId: expected.id,
      providerReference: expected.providerReference,
      expectedAmountMinor: expected.expectedAmountMinor.toString(),
      currency: expected.currency,
      expiresAt: expected.expiresAt.toISOString(),
    },
  };
}
