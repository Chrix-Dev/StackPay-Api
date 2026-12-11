import { Injectable, BadRequestException } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { firstValueFrom } from 'rxjs';
import * as crypto from 'crypto';
import {
  PaymentProvider,
  InitializePaymentData,
  PaymentResponse,
  VerifiedPaymentResponse,
} from './payment-provider.interface';

const SAFE_REFERENCE_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

@Injectable()
export class FlutterwaveProvider implements PaymentProvider {
  private readonly baseUrl = 'https://api.flutterwave.com/v3';

  constructor(
    private http: HttpService,
    @InjectPinoLogger(FlutterwaveProvider.name)
    private readonly logger: PinoLogger,
  ) {}

  private get headers() {
    return {
      Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`,
      'Content-Type': 'application/json',
    };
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

  async initializePayment(data: InitializePaymentData): Promise<PaymentResponse> {
    this.assertValidReference(data.reference);
    this.logger.info({ reference: data.reference }, 'Initializing Flutterwave payment');

    const response = await firstValueFrom(
      this.http.post(
        `${this.baseUrl}/payments`,
        {
          tx_ref: data.reference,
          amount: data.amount,
          currency: data.currency,
          redirect_url:
            process.env.FLUTTERWAVE_REDIRECT_URL ??
            `${process.env.APP_URL ?? 'http://localhost:3000'}/payments/callback`,
          customer: {
            email: data.email,
          },
          meta: {
            description: data.description,
          },
        },
        { headers: this.headers },
      ),
    );

    return {
      provider: 'flutterwave',
      reference: data.reference,
      paymentUrl: response.data.data.link,
      status: 'pending',
    };
  }

  async verifyPayment(reference: string): Promise<VerifiedPaymentResponse> {
    this.assertValidReference(reference);
    this.logger.info({ reference }, 'Verifying Flutterwave payment');

    const encodedRef = encodeURIComponent(reference);
    const response = await firstValueFrom(
      this.http.get(
        `${this.baseUrl}/transactions/verify_by_reference?tx_ref=${encodedRef}`,
        { headers: this.headers },
      ),
    );

    const tx = response.data?.data;

    return {
      provider: 'flutterwave',
      reference,
      status: tx?.status ?? 'unknown',
      amount: typeof tx?.amount === 'number' ? tx.amount : 0,
      currency: tx?.currency ?? 'NGN',
    };
  }

  verifyWebhookSignature(signature: string | undefined): boolean {
    const expectedHash = process.env.FLUTTERWAVE_WEBHOOK_HASH;
    if (!expectedHash || !signature) {
      return false;
    }

    const expectedBuf = Buffer.from(expectedHash, 'utf8');
    const providedBuf = Buffer.from(signature, 'utf8');

    if (expectedBuf.length !== providedBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  }
}