import { BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { FlutterwaveProvider } from '../providers/flutterwave.provider';

describe('FlutterwaveProvider security & verification', () => {
  const mockHttp = {
    get: jest.fn(),
    post: jest.fn(),
  } as unknown as HttpService;

  const mockLogger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as any;

  let provider: FlutterwaveProvider;
  const originalSecret = process.env.FLUTTERWAVE_SECRET_KEY;
  const originalWebhookHash = process.env.FLUTTERWAVE_WEBHOOK_HASH;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.FLUTTERWAVE_SECRET_KEY = 'FLWSECK_TEST-api-secret-do-not-use-for-webhooks';
    process.env.FLUTTERWAVE_WEBHOOK_HASH = 'flw-webhook-secret-hash-12345';
    provider = new FlutterwaveProvider(mockHttp, mockLogger);
  });

  afterAll(() => {
    process.env.FLUTTERWAVE_SECRET_KEY = originalSecret;
    process.env.FLUTTERWAVE_WEBHOOK_HASH = originalWebhookHash;
  });

  describe('verifyPayment reference validation', () => {
    it.each([
      'sp_123&extra=true',
      '../../transactions',
      '..',
      'sp_123?x=1',
      'sp 123',
      '',
    ])('should reject invalid reference "%s" before any HTTP call', async (badRef) => {
      await expect(provider.verifyPayment(badRef)).rejects.toThrow(BadRequestException);
      expect(mockHttp.get).not.toHaveBeenCalled();
    });

    it('should allow valid reference and omit raw provider payload', async () => {
      (mockHttp.get as jest.Mock).mockReturnValue(
        of({
          data: {
            data: { status: 'successful', amount: 15000, currency: 'NGN' },
          },
        }),
      );

      const result = await provider.verifyPayment('sp_valid_ref_123');
      expect(result).toEqual({
        provider: 'flutterwave',
        reference: 'sp_valid_ref_123',
        status: 'successful',
        amount: 15000,
        currency: 'NGN',
      });
      expect((result as any).raw).toBeUndefined();
    });
  });

  describe('verifyWebhookSignature', () => {
    it('should accept exact matching FLUTTERWAVE_WEBHOOK_HASH', () => {
      expect(provider.verifyWebhookSignature('flw-webhook-secret-hash-12345')).toBe(true);
    });

    it('should reject FLUTTERWAVE_SECRET_KEY or mismatched verif-hash', () => {
      expect(provider.verifyWebhookSignature(process.env.FLUTTERWAVE_SECRET_KEY)).toBe(false);
      expect(provider.verifyWebhookSignature('wrong-hash')).toBe(false);
    });

    it('should return false when signature or FLUTTERWAVE_WEBHOOK_HASH is missing', () => {
      expect(provider.verifyWebhookSignature(undefined)).toBe(false);
      delete process.env.FLUTTERWAVE_WEBHOOK_HASH;
      expect(provider.verifyWebhookSignature('flw-webhook-secret-hash-12345')).toBe(false);
    });
  });
});
