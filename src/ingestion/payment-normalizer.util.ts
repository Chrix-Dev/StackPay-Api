import { PaymentProviderStatus } from '@prisma/client';
import * as crypto from 'crypto';
import type { PaystackRawTransaction } from '../provider-connections/paystack-client.service';

export function normalizePaystackStatus(
  rawStatus: string | undefined | null,
): PaymentProviderStatus {
  switch ((rawStatus ?? '').trim().toLowerCase()) {
    case 'success':
    case 'succeeded':
      return PaymentProviderStatus.SUCCEEDED;
    case 'failed':
    case 'declined':
      return PaymentProviderStatus.FAILED;
    case 'reversed':
    case 'refunded':
      return PaymentProviderStatus.REVERSED;
    case 'abandoned':
      return PaymentProviderStatus.ABANDONED;
    case 'initialized':
      return PaymentProviderStatus.INITIALIZED;
    case 'pending':
    case 'ongoing':
    case 'processing':
    case 'queued':
    default:
      return PaymentProviderStatus.PENDING;
  }
}

const STATUS_PRECEDENCE: Record<PaymentProviderStatus, number> = {
  [PaymentProviderStatus.INITIALIZED]: 1,
  [PaymentProviderStatus.PENDING]: 2,
  [PaymentProviderStatus.ABANDONED]: 3,
  [PaymentProviderStatus.FAILED]: 3,
  [PaymentProviderStatus.SUCCEEDED]: 4,
  [PaymentProviderStatus.REVERSED]: 5,
};

/**
 * Prevents out-of-order events/polls from regressing a confirmed settlement
 * (e.g., SUCCEEDED -> PENDING or REVERSED -> SUCCEEDED).
 */
export function resolveNextProviderStatus(
  current: PaymentProviderStatus | undefined,
  incoming: PaymentProviderStatus,
): PaymentProviderStatus {
  if (!current) return incoming;
  if (current === incoming) return current;

  if (STATUS_PRECEDENCE[incoming] >= STATUS_PRECEDENCE[current]) {
    return incoming;
  }

  return current;
}

export function maskEmail(email: string | undefined | null): string | null {
  if (!email || typeof email !== 'string') return null;
  const trimmed = email.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return null;

  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function toBigIntMinorUnits(rawAmount: unknown): bigint {
  if (typeof rawAmount === 'bigint') {
    return rawAmount < 0n ? 0n : rawAmount;
  }
  const num = Number(rawAmount);
  if (!Number.isFinite(num) || num < 0) {
    return 0n;
  }
  return BigInt(Math.round(num));
}

/**
 * Stores only operational payment evidence; explicitly strips card authorization
 * artifacts, tokens, or PII beyond a masked email.
 */
export function sanitizePaystackTransaction(
  tx: PaystackRawTransaction,
): Record<string, any> {
  return {
    id: tx.id !== undefined && tx.id !== null ? String(tx.id) : null,
    reference: tx.reference ?? null,
    status: tx.status ?? null,
    amountMinor: toBigIntMinorUnits(tx.amount).toString(),
    currency: (tx.currency ?? 'NGN').toUpperCase(),
    channel: tx.channel ?? null,
    gatewayResponse: tx.gateway_response ?? null,
    paidAt: tx.paid_at ?? null,
    createdAt: tx.created_at ?? null,
    customerEmailMasked: maskEmail(tx.customer?.email),
  };
}

export function computeEventPayloadHash(parts: {
  source: string;
  eventType: string;
  reference: string;
  status: string;
  amountMinor: bigint;
  currency: string;
  providerEventId?: string | null;
}): string {
  const canonical = [
    parts.source,
    parts.eventType,
    parts.reference,
    parts.status,
    parts.amountMinor.toString(),
    parts.currency.toUpperCase(),
    parts.providerEventId ?? '',
  ].join('|');

  return crypto.createHash('sha256').update(canonical).digest('hex');
}

export function serializePaymentRecord<T extends { amountMinor: bigint }>(
  payment: T,
): Omit<T, 'amountMinor'> & { amountMinor: string } {
  return {
    ...payment,
    amountMinor: payment.amountMinor.toString(),
  };
}
