export interface InitializePaymentData {
  email: string;
  amount: number;
  currency: string;
  reference: string;
  description?: string;
}

export interface PaymentResponse {
  provider: string;
  reference: string;
  paymentUrl: string;
  status: string;
}

export interface VerifiedPaymentResponse {
  provider: string;
  reference: string;
  status: string;
  amount: number;
  currency: string;
}

export interface PaymentProvider {
  initializePayment(data: InitializePaymentData): Promise<PaymentResponse>;
  verifyPayment(reference: string): Promise<VerifiedPaymentResponse>;
  verifyWebhookSignature(signature: string | undefined, rawBody?: Buffer | string): boolean;
}