import {
  ApplicationFulfilmentStatus,
  IncidentSeverity,
  IncidentType,
  OutcomeStatus,
  PaymentProviderStatus,
} from '@prisma/client';
import {
  evaluateExpectedPaymentTimeout,
  evaluatePaymentDiscrepancies,
} from '../discrepancy-rules.util';

describe('Discrepancy Detection Engine (pure rules)', () => {
  const now = new Date('2026-12-12T12:00:00.000Z');
  const minsAgo = (m: number) => new Date(now.getTime() - m * 60 * 1000);

  it('produces zero discrepancies on healthy fulfilled payment with matching amount & currency', () => {
    const result = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p1',
        providerReference: 'ps_ok_1',
        providerStatus: PaymentProviderStatus.SUCCEEDED,
        applicationStatus: ApplicationFulfilmentStatus.FULFILLED,
        amountMinor: 1500000n,
        currency: 'NGN',
        paidAt: minsAgo(20),
        firstSeenAt: minsAgo(21),
      },
      latestOutcome: {
        id: 'o1',
        status: OutcomeStatus.FULFILLED,
        fulfilledAmountMinor: 1500000n,
        currency: 'NGN',
        occurredAt: minsAgo(19),
      },
      expectedPayment: {
        id: 'e1',
        expectedAmountMinor: 1500000n,
        currency: 'NGN',
      },
      hasPollConfirmation: true,
      hasWebhookEvent: true,
    });

    expect(result).toEqual([]);
  });

  it('detects PAID_NOT_FULFILLED immediately when app reports FAILED after provider SUCCEEDED', () => {
    const result = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p1',
        providerReference: 'ps_sub_15000',
        providerStatus: PaymentProviderStatus.SUCCEEDED,
        applicationStatus: ApplicationFulfilmentStatus.FAILED,
        amountMinor: 1500000n,
        currency: 'NGN',
        paidAt: minsAgo(1), // even within grace period, explicit FAILED triggers immediately
        firstSeenAt: minsAgo(1),
      },
      latestOutcome: {
        id: 'o1',
        status: OutcomeStatus.FAILED,
        failureReason: 'Subscription activation error',
        occurredAt: minsAgo(1),
      },
      expectedPayment: null,
      hasPollConfirmation: false,
      hasWebhookEvent: true,
    });

    expect(result).toHaveLength(1);
    expect(result[0].type).toBe(IncidentType.PAID_NOT_FULFILLED);
    expect(result[0].severity).toBe(IncidentSeverity.CRITICAL);
  });

  it('respects 5-minute grace period before raising PAID_NOT_FULFILLED when no outcome yet', () => {
    const withinGrace = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p1',
        providerReference: 'ps_grace_1',
        providerStatus: PaymentProviderStatus.SUCCEEDED,
        applicationStatus: ApplicationFulfilmentStatus.UNKNOWN,
        amountMinor: 1500000n,
        currency: 'NGN',
        paidAt: minsAgo(2),
        firstSeenAt: minsAgo(2),
      },
      latestOutcome: null,
      expectedPayment: null,
      hasPollConfirmation: false,
      hasWebhookEvent: true,
    });
    expect(withinGrace).toEqual([]);

    const pastGrace = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p1',
        providerReference: 'ps_grace_1',
        providerStatus: PaymentProviderStatus.SUCCEEDED,
        applicationStatus: ApplicationFulfilmentStatus.UNKNOWN,
        amountMinor: 1500000n,
        currency: 'NGN',
        paidAt: minsAgo(6),
        firstSeenAt: minsAgo(6),
      },
      latestOutcome: null,
      expectedPayment: null,
      hasPollConfirmation: false,
      hasWebhookEvent: true,
    });
    expect(pastGrace.map((d) => d.type)).toContain(IncidentType.PAID_NOT_FULFILLED);
  });

  it('detects FULFILLED_NOT_PAID when app fulfilled a FAILED or REVERSED payment', () => {
    const result = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p2',
        providerReference: 'ps_rev_1',
        providerStatus: PaymentProviderStatus.REVERSED,
        applicationStatus: ApplicationFulfilmentStatus.FULFILLED,
        amountMinor: 1500000n,
        currency: 'NGN',
        firstSeenAt: minsAgo(10),
      },
      latestOutcome: {
        id: 'o2',
        status: OutcomeStatus.FULFILLED,
        fulfilledAmountMinor: 1500000n,
        currency: 'NGN',
        occurredAt: minsAgo(1),
      },
      expectedPayment: null,
      hasPollConfirmation: true,
      hasWebhookEvent: true,
    });

    expect(result.map((d) => d.type)).toEqual([IncidentType.FULFILLED_NOT_PAID]);
    expect(result[0].severity).toBe(IncidentSeverity.CRITICAL);
  });

  it('detects AMOUNT_MISMATCH and CURRENCY_MISMATCH', () => {
    const result = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p3',
        providerReference: 'ps_mismatch_1',
        providerStatus: PaymentProviderStatus.SUCCEEDED,
        applicationStatus: ApplicationFulfilmentStatus.FULFILLED,
        amountMinor: 1500000n,
        currency: 'NGN',
        paidAt: minsAgo(2),
        firstSeenAt: minsAgo(2),
      },
      latestOutcome: {
        id: 'o3',
        status: OutcomeStatus.FULFILLED,
        fulfilledAmountMinor: 1000000n,
        currency: 'USD',
        occurredAt: minsAgo(1),
      },
      expectedPayment: null,
      hasPollConfirmation: false,
      hasWebhookEvent: true,
    });

    expect(result.map((d) => d.type)).toEqual([
      IncidentType.AMOUNT_MISMATCH,
      IncidentType.CURRENCY_MISMATCH,
    ]);
  });

  it('detects STUCK_PENDING past 30m, but NEVER flags ABANDONED checkouts as failures', () => {
    const abandoned = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p4',
        providerReference: 'ps_abandoned',
        providerStatus: PaymentProviderStatus.ABANDONED,
        applicationStatus: ApplicationFulfilmentStatus.UNKNOWN,
        amountMinor: 500000n,
        currency: 'NGN',
        firstSeenAt: minsAgo(90),
      },
      latestOutcome: null,
      expectedPayment: null,
      hasPollConfirmation: true,
      hasWebhookEvent: false,
    });
    expect(abandoned).toEqual([]);

    const stuck = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p5',
        providerReference: 'ps_stuck',
        providerStatus: PaymentProviderStatus.PENDING,
        applicationStatus: ApplicationFulfilmentStatus.UNKNOWN,
        amountMinor: 500000n,
        currency: 'NGN',
        firstSeenAt: minsAgo(35),
      },
      latestOutcome: null,
      expectedPayment: null,
      hasPollConfirmation: true,
      hasWebhookEvent: false,
    });
    expect(stuck.map((d) => d.type)).toEqual([IncidentType.STUCK_PENDING]);
  });

  it('detects MISSING_PROVIDER_EVENT only after independent poll confirmed SUCCEEDED + grace elapsed', () => {
    const withoutPoll = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p6',
        providerReference: 'ps_nopoll',
        providerStatus: PaymentProviderStatus.SUCCEEDED,
        applicationStatus: ApplicationFulfilmentStatus.FULFILLED,
        amountMinor: 500000n,
        currency: 'NGN',
        paidAt: minsAgo(20),
        firstSeenAt: minsAgo(20),
      },
      latestOutcome: {
        id: 'o6',
        status: OutcomeStatus.FULFILLED,
        fulfilledAmountMinor: 500000n,
        currency: 'NGN',
        occurredAt: minsAgo(19),
      },
      expectedPayment: null,
      hasPollConfirmation: false,
      hasWebhookEvent: false,
    });
    expect(withoutPoll).toEqual([]);

    const withPoll = evaluatePaymentDiscrepancies({
      now,
      payment: {
        id: 'p6',
        providerReference: 'ps_polled',
        providerStatus: PaymentProviderStatus.SUCCEEDED,
        applicationStatus: ApplicationFulfilmentStatus.FULFILLED,
        amountMinor: 500000n,
        currency: 'NGN',
        paidAt: minsAgo(20),
        firstSeenAt: minsAgo(20),
      },
      latestOutcome: {
        id: 'o6',
        status: OutcomeStatus.FULFILLED,
        fulfilledAmountMinor: 500000n,
        currency: 'NGN',
        occurredAt: minsAgo(19),
      },
      expectedPayment: null,
      hasPollConfirmation: true,
      hasWebhookEvent: false,
    });
    expect(withPoll.map((d) => d.type)).toEqual([IncidentType.MISSING_PROVIDER_EVENT]);
  });

  it('detects EXPECTED_NOT_OBSERVED only after expiry when unlinked', () => {
    const expired = evaluateExpectedPaymentTimeout(
      {
        id: 'exp-1',
        providerReference: 'ps_exp_1',
        expectedAmountMinor: 1500000n,
        currency: 'NGN',
        expiresAt: minsAgo(5),
        paymentId: null,
      },
      now,
    );
    expect(expired?.type).toBe(IncidentType.EXPECTED_NOT_OBSERVED);

    const observed = evaluateExpectedPaymentTimeout(
      {
        id: 'exp-2',
        providerReference: 'ps_exp_2',
        expectedAmountMinor: 1500000n,
        currency: 'NGN',
        expiresAt: minsAgo(5),
        paymentId: 'pay-2',
      },
      now,
    );
    expect(observed).toBeNull();
  });
});
