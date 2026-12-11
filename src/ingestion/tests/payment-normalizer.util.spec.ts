import { PaymentProviderStatus } from '@prisma/client';
import {
  maskEmail,
  normalizePaystackStatus,
  resolveNextProviderStatus,
  sanitizePaystackTransaction,
  serializePaymentRecord,
  toBigIntMinorUnits,
} from '../payment-normalizer.util';

describe('payment-normalizer utilities', () => {
  it('normalizes Paystack statuses accurately', () => {
    expect(normalizePaystackStatus('success')).toBe(PaymentProviderStatus.SUCCEEDED);
    expect(normalizePaystackStatus('failed')).toBe(PaymentProviderStatus.FAILED);
    expect(normalizePaystackStatus('reversed')).toBe(PaymentProviderStatus.REVERSED);
    expect(normalizePaystackStatus('abandoned')).toBe(PaymentProviderStatus.ABANDONED);
    expect(normalizePaystackStatus('ongoing')).toBe(PaymentProviderStatus.PENDING);
    expect(normalizePaystackStatus('unknown')).toBe(PaymentProviderStatus.PENDING);
  });

  it('prevents out-of-order regression from SUCCEEDED to PENDING/FAILED while allowing REVERSED', () => {
    expect(
      resolveNextProviderStatus(
        PaymentProviderStatus.SUCCEEDED,
        PaymentProviderStatus.PENDING,
      ),
    ).toBe(PaymentProviderStatus.SUCCEEDED);

    expect(
      resolveNextProviderStatus(
        PaymentProviderStatus.SUCCEEDED,
        PaymentProviderStatus.FAILED,
      ),
    ).toBe(PaymentProviderStatus.SUCCEEDED);

    expect(
      resolveNextProviderStatus(
        PaymentProviderStatus.SUCCEEDED,
        PaymentProviderStatus.REVERSED,
      ),
    ).toBe(PaymentProviderStatus.REVERSED);

    expect(
      resolveNextProviderStatus(
        PaymentProviderStatus.PENDING,
        PaymentProviderStatus.SUCCEEDED,
      ),
    ).toBe(PaymentProviderStatus.SUCCEEDED);
  });

  it('masks customer emails safely', () => {
    expect(maskEmail('beingchris21@gmail.com')).toBe('be***@gmail.com');
    expect(maskEmail('a@test.io')).toBe('a***@test.io');
    expect(maskEmail(null)).toBeNull();
  });

  it('strips card authorization details and converts minor units to BigInt safely', () => {
    const raw: any = {
      id: 99123,
      reference: 'ps_ref_001',
      status: 'success',
      amount: 1500000,
      currency: 'ngn',
      channel: 'card',
      customer: { email: 'buyer@merchant.ng', bvn: '12345678901' },
      authorization: {
        authorization_code: 'AUTH_sensitive_token',
        bin: '408408',
        last4: '4081',
      },
    };

    const sanitized = sanitizePaystackTransaction(raw);
    expect(sanitized.amountMinor).toBe('1500000');
    expect(sanitized.currency).toBe('NGN');
    expect(sanitized.customerEmailMasked).toBe('bu***@merchant.ng');
    expect(JSON.stringify(sanitized)).not.toContain('AUTH_sensitive_token');
    expect(JSON.stringify(sanitized)).not.toContain('12345678901');
    expect(toBigIntMinorUnits(1500000)).toBe(1500000n);
    expect(serializePaymentRecord({ id: 'p1', amountMinor: 1500000n }).amountMinor).toBe(
      '1500000',
    );
  });
});
