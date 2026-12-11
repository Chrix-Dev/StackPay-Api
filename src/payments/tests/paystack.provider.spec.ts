import { BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import * as crypto from 'crypto';
import { PaystackProvider } from '../providers/paystack.provider';

describe('PaystackProvider security & verification', () => {
  const mockHttp = {
    get: jest.fn(),
    post: jest.fn(),
  } as unknown as HttpService;

  const mockLogger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as any;

  let provider: PaystackProvider;
  const originalSecret = process.env.PAYSTACK_SECRET_KEY;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy_secret_for_unit_tests';
    provider = new PaystackProvider(mockHttp, mockLogger);
  });

  afterAll(() => {
    process.env.PAYSTACK_SECRET_KEY = originalSecret;
  });

  describe('verifyPayment path traversal prevention', () => {
    it.each([
      '../../balance',
      '../../customer',
      '..%2F..%2Fbalance',
      'sp_123/extra',
      'sp_123?foo=bar',
      'sp_123#fragment',
      '..',
      'sp..123',
      'sp 123',
      '',
    ])('should reject malicious reference "%s" before any HTTP call', async (badRef) => {
      await expect(provider.verifyPayment(badRef)).rejects.toThrow(BadRequestException);
      expect(mockHttp.get).not.toHaveBeenCalled();
    });

    it('should allow valid reference, encode URL, and omit raw provider payload', async () => {
      (mockHttp.get as jest.Mock).mockReturnValue(
        of({
          data: {
            status: true,
            data: {
              status: 'success',
              amount: 1500000,
              currency: 'NGN',
              secretInternalField: 'should-not-leak',
            },
          },
        }),
      );

      const result = await provider.verifyPayment('sp_1710000000_ab12cd34');

      expect(mockHttp.get).toHaveBeenCalledWith(
        'https://api.paystack.co/transaction/verify/sp_1710000000_ab12cd34',
        expect.any(Object),
      );
      expect(result).toEqual({
        provider: 'paystack',
        reference: 'sp_1710000000_ab12cd34',
        status: 'success',
        amount: 15000,
        currency: 'NGN',
      });
      expect((result as any).raw).toBeUndefined();
    });
  });

  describe('verifyWebhookSignature', () => {
    it('should verify valid HMAC-SHA512 over exact rawBody buffer', () => {
      const rawBody = Buffer.from('{"event":"charge.success","data":{"reference":"sp_123"}}', 'utf8');
      const sig = crypto
        .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!)
        .update(rawBody)
        .digest('hex');

      expect(provider.verifyWebhookSignature(sig, rawBody)).toBe(true);
    });

    it('should reject when rawBody differs in formatting/whitespace from signed bytes', () => {
      const signedBytes = Buffer.from('{"event": "charge.success"}', 'utf8');
      const reserialized = Buffer.from('{"event":"charge.success"}', 'utf8');
      const sig = crypto
        .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!)
        .update(signedBytes)
        .digest('hex');

      expect(provider.verifyWebhookSignature(sig, reserialized)).toBe(false);
    });

    it('should return false (not throw) when signature, rawBody, or secret is missing', () => {
      const rawBody = Buffer.from('{}', 'utf8');
      expect(provider.verifyWebhookSignature(undefined, rawBody)).toBe(false);
      expect(provider.verifyWebhookSignature('abc', undefined)).toBe(false);

      delete process.env.PAYSTACK_SECRET_KEY;
      expect(provider.verifyWebhookSignature('abc', rawBody)).toBe(false);
    });
  });
});
