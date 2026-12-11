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
export class PaystackProvider implements PaymentProvider {
  private readonly baseUrl = 'https://api.paystack.co';

  constructor(
    private http: HttpService,
    @InjectPinoLogger(PaystackProvider.name)
    private readonly logger: PinoLogger,
  ) {}

  private get headers() {
    return {
      Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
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
    this.logger.info({ reference: data.reference }, 'Initializing Paystack payment');

    const response = await firstValueFrom(
      this.http.post(
        `${this.baseUrl}/transaction/initialize`,
        {
          email: data.email,
          amount: Math.round(data.amount * 100),
          currency: data.currency,
          reference: data.reference,
          metadata: { description: data.description },
        },
        { headers: this.headers },
      ),
    );

    return {
      provider: 'paystack',
      reference: data.reference,
      paymentUrl: response.data.data.authorization_url,
      status: 'pending',
    };
  }

  async verifyPayment(reference: string): Promise<VerifiedPaymentResponse> {
    this.assertValidReference(reference);
    this.logger.info({ reference }, 'Verifying Paystack payment');

    const encodedRef = encodeURIComponent(reference);
    const response = await firstValueFrom(
      this.http.get(
        `${this.baseUrl}/transaction/verify/${encodedRef}`,
        { headers: this.headers },
      ),
    );

    const tx = response.data?.data;

    return {
      provider: 'paystack',
      reference,
      status: tx?.status ?? 'unknown',
      amount: typeof tx?.amount === 'number' ? tx.amount / 100 : 0,
      currency: tx?.currency ?? 'NGN',
    };
  }

  verifyWebhookSignature(
    signature: string | undefined,
    rawBody?: Buffer | string,
  ): boolean {
    const secret = process.env.PAYSTACK_SECRET_KEY;
    if (!secret || !signature || rawBody === undefined || rawBody === null) {
      return false;
    }

    const payloadBuffer = Buffer.isBuffer(rawBody)
      ? rawBody
      : Buffer.from(rawBody, 'utf8');

    const expectedHash = crypto
      .createHmac('sha512', secret)
      .update(payloadBuffer)
      .digest('hex');

    const expectedBuf = Buffer.from(expectedHash, 'utf8');
    const providedBuf = Buffer.from(signature, 'utf8');

    if (expectedBuf.length !== providedBuf.length) {
      return false;
    }

    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  }
}