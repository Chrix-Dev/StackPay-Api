import { Injectable, BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { KeyEnvironment } from '@prisma/client';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';

const SAFE_REFERENCE_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export interface PaystackRawTransaction {
  id: number | string;
  reference: string;
  status: string;
  amount: number;
  currency: string;
  channel?: string | null;
  gateway_response?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
  customer?: {
    email?: string | null;
  } | null;
}

export interface PaystackListResult {
  transactions: PaystackRawTransaction[];
  meta: {
    total: number;
    page: number;
    pageCount: number;
  };
}

export interface CredentialCheckResult {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
}

@Injectable()
export class PaystackClientService {
  private readonly baseUrl = 'https://api.paystack.co';
  private readonly timeoutMs = 10_000;

  constructor(private readonly http: HttpService) {}

  validateKeyPrefix(secretKey: string, environment: KeyEnvironment): void {
    const trimmed = secretKey.trim();
    if (environment === KeyEnvironment.TEST && !trimmed.startsWith('sk_test_')) {
      throw new BadRequestException(
        'TEST Paystack connection requires a key starting with sk_test_',
      );
    }
    if (environment === KeyEnvironment.LIVE && !trimmed.startsWith('sk_live_')) {
      throw new BadRequestException(
        'LIVE Paystack connection requires a key starting with sk_live_',
      );
    }
    if (trimmed.length < 20) {
      throw new BadRequestException('Paystack secret key appears malformed');
    }
  }

  private assertValidReference(reference: string): void {
    if (
      !reference ||
      !SAFE_REFERENCE_PATTERN.test(reference) ||
      reference.includes('..')
    ) {
      throw new BadRequestException('Invalid payment reference format');
    }
  }

  private buildHeaders(secretKey: string) {
    return {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    };
  }

  async verifyCredentials(secretKey: string): Promise<CredentialCheckResult> {
    try {
      const response = await firstValueFrom(
        this.http.get(`${this.baseUrl}/transaction`, {
          params: { perPage: 1, page: 1 },
          headers: this.buildHeaders(secretKey),
          timeout: this.timeoutMs,
          maxRedirects: 0,
        }),
      );

      if (response.data?.status === true) {
        return { ok: true };
      }

      return {
        ok: false,
        errorCode: 'PAYSTACK_REJECTED',
        errorMessage: response.data?.message ?? 'Paystack rejected credentials',
      };
    } catch (error: any) {
      const status = error?.response?.status;
      if (status === 401 || status === 403) {
        return {
          ok: false,
          errorCode: `HTTP_${status}`,
          errorMessage: 'Paystack credentials are invalid or revoked',
        };
      }
      return {
        ok: false,
        errorCode: status ? `HTTP_${status}` : 'NETWORK_ERROR',
        errorMessage:
          error?.response?.data?.message ??
          error?.message ??
          'Unable to reach Paystack API',
      };
    }
  }

  async listTransactions(
    secretKey: string,
    params: { from?: Date; to?: Date; page?: number; perPage?: number } = {},
  ): Promise<PaystackListResult> {
    const query: Record<string, string | number> = {
      perPage: Math.min(Math.max(params.perPage ?? 50, 1), 100),
      page: Math.max(params.page ?? 1, 1),
    };

    if (params.from) {
      query.from = params.from.toISOString();
    }
    if (params.to) {
      query.to = params.to.toISOString();
    }

    const response = await firstValueFrom(
      this.http.get(`${this.baseUrl}/transaction`, {
        params: query,
        headers: this.buildHeaders(secretKey),
        timeout: this.timeoutMs,
        maxRedirects: 0,
      }),
    );

    const data = Array.isArray(response.data?.data) ? response.data.data : [];
    const meta = response.data?.meta ?? {};

    return {
      transactions: data,
      meta: {
        total: Number(meta.total ?? data.length),
        page: Number(meta.page ?? query.page),
        pageCount: Number(meta.pageCount ?? 1),
      },
    };
  }

  async fetchTransactionByReference(
    secretKey: string,
    reference: string,
  ): Promise<PaystackRawTransaction | null> {
    this.assertValidReference(reference);

    const encodedRef = encodeURIComponent(reference);
    try {
      const response = await firstValueFrom(
        this.http.get(`${this.baseUrl}/transaction/verify/${encodedRef}`, {
          headers: this.buildHeaders(secretKey),
          timeout: this.timeoutMs,
          maxRedirects: 0,
        }),
      );

      return response.data?.data ?? null;
    } catch (error: any) {
      if (error?.response?.status === 404) {
        return null;
      }
      throw error;
    }
  }

  verifyRawWebhookSignature(
    secretKey: string,
    signature: string | undefined,
    rawBody: Buffer | undefined,
  ): boolean {
    if (!secretKey || !signature || !rawBody || rawBody.length === 0) {
      return false;
    }

    const expectedHex = crypto
      .createHmac('sha512', secretKey)
      .update(rawBody)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedHex, 'utf8');
    const providedBuf = Buffer.from(signature, 'utf8');

    if (expectedBuf.length !== providedBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  }
}
