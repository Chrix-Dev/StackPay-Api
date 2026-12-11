import { BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { KeyEnvironment } from '@prisma/client';
import { of, throwError } from 'rxjs';
import * as crypto from 'crypto';
import { PaystackClientService } from '../paystack-client.service';

describe('PaystackClientService (read-only per-connection client)', () => {
  const mockHttp = {
    get: jest.fn(),
  } as unknown as HttpService;

  let client: PaystackClientService;

  beforeEach(() => {
    jest.clearAllMocks();
    client = new PaystackClientService(mockHttp);
  });

  describe('validateKeyPrefix', () => {
    it('should accept sk_test_ for TEST and sk_live_ for LIVE', () => {
      expect(() =>
        client.validateKeyPrefix('sk_test_1234567890abcdef123456', KeyEnvironment.TEST),
      ).not.toThrow();
      expect(() =>
        client.validateKeyPrefix('sk_live_1234567890abcdef123456', KeyEnvironment.LIVE),
      ).not.toThrow();
    });

    it('should reject mismatched environment prefixes', () => {
      expect(() =>
        client.validateKeyPrefix('sk_live_1234567890abcdef123456', KeyEnvironment.TEST),
      ).toThrow(BadRequestException);
      expect(() =>
        client.validateKeyPrefix('sk_test_1234567890abcdef123456', KeyEnvironment.LIVE),
      ).toThrow(BadRequestException);
    });
  });

  describe('verifyCredentials', () => {
    it('should return ok=true on successful Paystack response', async () => {
      (mockHttp.get as jest.Mock).mockReturnValue(
        of({ data: { status: true, data: [] } }),
      );

      const res = await client.verifyCredentials('sk_test_valid_12345678901234');
      expect(res).toEqual({ ok: true });
    });

    it('should return sanitized HTTP_401 error without leaking secret key', async () => {
      const secret = 'sk_test_super_secret_do_not_leak';
      (mockHttp.get as jest.Mock).mockReturnValue(
        throwError(() => ({ response: { status: 401, data: { message: 'Invalid key' } } })),
      );

      const res = await client.verifyCredentials(secret);
      expect(res.ok).toBe(false);
      expect(res.errorCode).toBe('HTTP_401');
      expect(JSON.stringify(res)).not.toContain(secret);
    });
  });

  describe('fetchTransactionByReference', () => {
    it.each(['../../balance', '..%2F..%2Fcustomer', '..', 'ref?a=1', 'ref/sub'])(
      'should reject path traversal reference "%s" before any HTTP call',
      async (badRef) => {
        await expect(
          client.fetchTransactionByReference('sk_test_1234567890123456', badRef),
        ).rejects.toThrow(BadRequestException);
        expect(mockHttp.get).not.toHaveBeenCalled();
      },
    );
  });

  describe('verifyRawWebhookSignature', () => {
    it('should verify exact rawBody HMAC-SHA512 using connection secret', () => {
      const secret = 'sk_test_workspace_specific_secret';
      const rawBody = Buffer.from('{"event":"charge.success","data":{"reference":"tx_1"}}', 'utf8');
      const sig = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');

      expect(client.verifyRawWebhookSignature(secret, sig, rawBody)).toBe(true);
      expect(client.verifyRawWebhookSignature('sk_test_other_secret', sig, rawBody)).toBe(false);
      expect(client.verifyRawWebhookSignature(secret, undefined, rawBody)).toBe(false);
      expect(client.verifyRawWebhookSignature(secret, sig, undefined)).toBe(false);
    });
  });
});
