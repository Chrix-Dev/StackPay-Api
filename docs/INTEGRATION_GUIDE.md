# StackPay Merchant Integration Guide

StackPay sits **outside** your checkout flow. Your customers continue paying through Paystack normally; your backend simply reports what happened after payment so StackPay can alert you if a customer pays and doesn't receive value.

## 1. Prerequisites

1. Create a workspace in the StackPay Dashboard.
2. Connect your Paystack **Test** or **Live** secret key under **Connections** (read-only verification is used; StackPay never moves funds).
3. Generate a workspace API key (`sk_test_...` or `sk_live_...`) under **API Keys**.

---

## 2. Report Post-Payment Fulfilment Outcomes

Call `POST /api/v1/outcomes` right after your application attempts to fulfil an order or activate a subscription. Always pass a unique `Idempotency-Key` so retries are safe.

### Node.js / TypeScript Example

```ts
export async function reportStackPayOutcome(params: {
  reference: string;
  status: 'FULFILLED' | 'FAILED' | 'PENDING' | 'NOT_FOUND';
  amountMinor?: number; // Integer kobo (e.g. ₦15,000 = 1500000)
  currency?: string;
  failureReason?: string;
  idempotencyKey: string;
}) {
  const res = await fetch(`${process.env.STACKPAY_API_URL}/api/v1/outcomes`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.STACKPAY_API_KEY!,
      'Idempotency-Key': params.idempotencyKey,
    },
    body: JSON.stringify({
      reference: params.reference,
      status: params.status,
      amountMinor: params.amountMinor,
      currency: params.currency ?? 'NGN',
      failureReason: params.failureReason,
      occurredAt: new Date().toISOString(),
    }),
  });

  if (!res.ok) {
    // Log and continue — never block your customer checkout on StackPay
    console.warn('StackPay outcome report failed', res.status);
  }
}
```

### cURL Example

```bash
curl -X POST https://api.your-stackpay-domain.com/api/v1/outcomes \
  -H "Content-Type: application/json" \
  -H "x-api-key: sk_test_your_workspace_key" \
  -H "Idempotency-Key: order_9812_attempt_1" \
  -d '{
    "reference": "ps_ref_15000_abc",
    "status": "FAILED",
    "amountMinor": 1500000,
    "currency": "NGN",
    "failureReason": "Subscription activation timed out"
  }'
```

---

## 3. Optional: Register Expected Payments Before Checkout

If you want StackPay to also detect amount/currency mismatches before fulfilment or alert when an expected payment expires unobserved:

```bash
curl -X POST https://api.your-stackpay-domain.com/api/v1/expected-payments \
  -H "Content-Type: application/json" \
  -H "x-api-key: sk_test_your_workspace_key" \
  -d '{
    "reference": "ps_ref_15000_abc",
    "expectedAmountMinor": 1500000,
    "currency": "NGN",
    "expiresInMinutes": 30
  }'
```

---

## 4. Handling Signed Safe Manual Recovery Webhooks

When an authorised workspace Owner/Admin triggers **Safe Manual Recovery** on an incident, StackPay re-verifies the payment live with Paystack and sends an HMAC-SHA256 signed POST request to your registered webhook URL with a stable `x-stackpay-event-id`.

```ts
import * as crypto from 'crypto';

export function verifyStackPaySignature(
  rawBody: Buffer,
  signatureHeader: string,
  webhookSecret: string,
): boolean {
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(rawBody)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(signatureHeader ?? '', 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

// Inside your Express/NestJS handler (using rawBody):
// 1. Verify verifyStackPaySignature(req.rawBody, req.headers['x-stackpay-signature'], process.env.STACKPAY_WEBHOOK_SECRET)
// 2. Deduplicate using req.headers['x-stackpay-event-id'] (store processed eventIds in your DB)
// 3. Re-check that the order/subscription isn't already fulfilled, then fulfil idempotently
// 4. Report FULFILLED back to POST /api/v1/outcomes
```

---

## 5. Optional Secondary Paystack Webhook

StackPay automatically polls your connected Paystack account on a schedule, so you **never** need to replace your primary Paystack webhook endpoint. If you want sub-second detection, you can optionally forward Paystack events to the per-connection ingest URL shown in **Connections**:

```text
POST https://api.your-stackpay-domain.com/api/v1/ingest/webhooks/paystack/<connectionId>
```
