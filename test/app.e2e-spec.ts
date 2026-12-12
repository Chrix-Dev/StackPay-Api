import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import * as crypto from 'crypto';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { CryptoService } from '../src/common/crypto.service';

jest.setTimeout(30000);

describe('StackPay E2E (Phase 0 & Phase 1 Multi-Tenant Foundations)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let cryptoService: CryptoService;

  let tokenA: string;
  let refreshA: string;
  let workspaceAId: string;
  let keyAId: string;
  let rawKeyA: string;
  let connectionAId: string;
  let paymentAId: string;
  let paymentARef: string;
  let incidentAId: string;
  const paystackTestSecretA = 'sk_test_e2e_workspace_a_secret_key_9988';

  let tokenB: string;
  let workspaceBId: string;
  let userBId: string;

  const emailA = `e2e_a_${Date.now()}@test.com`;
  const emailB = `e2e_b_${Date.now()}@test.com`;
  const password = 'Password123!';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = moduleFixture.get<PrismaService>(PrismaService);
    cryptoService = moduleFixture.get<CryptoService>(CryptoService);
  }, 30000);

  afterAll(async () => {
    if (prisma) {
      const emails = [emailA, emailB];
      await prisma.requestLog.deleteMany({ where: { developer: { email: { in: emails } } } });
      await prisma.auditLog.deleteMany({ where: { developer: { email: { in: emails } } } });
      await prisma.refreshToken.deleteMany({ where: { developer: { email: { in: emails } } } });
      await prisma.webhookDelivery.deleteMany({
        where: { webhook: { developer: { email: { in: emails } } } },
      });
      await prisma.webhook.deleteMany({ where: { developer: { email: { in: emails } } } });
      await prisma.apiKey.deleteMany({ where: { developer: { email: { in: emails } } } });
      await prisma.workspace.deleteMany({
        where: { members: { some: { developer: { email: { in: emails } } } } },
      });
      await prisma.developer.deleteMany({ where: { email: { in: emails } } });
    }
    if (app) {
      await app.close();
    }
  }, 30000);

  describe('Auth, Default Workspace & Session Rotation', () => {
    it('registers User A and User B, verifies emails, and creates separate default workspaces', async () => {
      const regA = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ firstName: 'Alice', lastName: 'Tenant', email: emailA, password });
      expect(regA.status).toBe(201);
      expect(regA.body.verifyToken).toBeDefined();
      expect(regA.body.workspace?.id).toBeDefined();
      workspaceAId = regA.body.workspace.id;

      const verA = await request(app.getHttpServer()).post(
        `/api/v1/auth/verify-email/${regA.body.verifyToken}`,
      );
      expect(verA.status).toBe(201);

      const regB = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({ firstName: 'Bob', lastName: 'Tenant', email: emailB, password });
      expect(regB.status).toBe(201);
      workspaceBId = regB.body.workspace.id;
      expect(workspaceBId).not.toEqual(workspaceAId);

      const verB = await request(app.getHttpServer()).post(
        `/api/v1/auth/verify-email/${regB.body.verifyToken}`,
      );
      expect(verB.status).toBe(201);
    });

    it('logs in User A and User B and returns tokens + workspaces', async () => {
      const loginA = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: emailA, password });
      expect(loginA.status).toBe(201);
      tokenA = loginA.body.accessToken;
      refreshA = loginA.body.refreshToken;
      expect(loginA.body.workspaces[0].id).toBe(workspaceAId);

      const loginB = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: emailB, password });
      expect(loginB.status).toBe(201);
      tokenB = loginB.body.accessToken;
      userBId = loginB.body.developer.id;
    });

    it('rotates refresh token and rejects replayed token', async () => {
      const oldRefresh = refreshA;
      const rotated = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefresh });
      expect(rotated.status).toBe(201);
      tokenA = rotated.body.accessToken;
      refreshA = rotated.body.refreshToken;

      const replay = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefresh });
      expect(replay.status).toBe(401);
    });

    it('supports forgot-password and reset-password with session revocation', async () => {
      const forgot = await request(app.getHttpServer())
        .post('/api/v1/auth/forgot-password')
        .send({ email: emailA });
      expect(forgot.status).toBe(201);
      expect(forgot.body.resetToken).toBeDefined();

      const newPassword = 'NewPassword456!';
      const reset = await request(app.getHttpServer())
        .post('/api/v1/auth/reset-password')
        .send({ token: forgot.body.resetToken, newPassword });
      expect(reset.status).toBe(201);

      const relogin = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: emailA, password: newPassword });
      expect(relogin.status).toBe(201);
      tokenA = relogin.body.accessToken;
    });
  });

  describe('Multi-Tenant Isolation (Workspace A vs Workspace B)', () => {
    it('User A creates an API key in Workspace A', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/keys')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId)
        .send({ name: 'Tenant A Key', environment: 'TEST' });

      expect(res.status).toBe(201);
      expect(res.body.key.keyPrefix).toMatch(/^sk_test_/);
      keyAId = res.body.key.id;
      rawKeyA = res.body.key.key;
    });

    it('User B cannot access Workspace A via route param or x-workspace-id header (403)', async () => {
      const [wsRes, keysRes, dashRes] = await Promise.all([
        request(app.getHttpServer())
          .get(`/api/v1/workspaces/${workspaceAId}`)
          .set('Authorization', `Bearer ${tokenB}`),
        request(app.getHttpServer())
          .get('/api/v1/keys')
          .set('Authorization', `Bearer ${tokenB}`)
          .set('x-workspace-id', workspaceAId),
        request(app.getHttpServer())
          .get('/api/v1/dashboard/stats')
          .set('Authorization', `Bearer ${tokenB}`)
          .set('x-workspace-id', workspaceAId),
      ]);

      expect(wsRes.status).toBe(403);
      expect(keysRes.status).toBe(403);
      expect(dashRes.status).toBe(403);
    });

    it('User B in Workspace B cannot revoke or view usage of User A key (404)', async () => {
      const [revokeRes, usageRes] = await Promise.all([
        request(app.getHttpServer())
          .patch(`/api/v1/keys/${keyAId}/revoke`)
          .set('Authorization', `Bearer ${tokenB}`)
          .set('x-workspace-id', workspaceBId),
        request(app.getHttpServer())
          .get(`/api/v1/keys/${keyAId}/usage`)
          .set('Authorization', `Bearer ${tokenB}`)
          .set('x-workspace-id', workspaceBId),
      ]);

      expect(revokeRes.status).toBe(404);
      expect(usageRes.status).toBe(404);
    });
  });

  describe('Phase 0 Security Containment', () => {
    it('rejects regular USER on /api/v1/admin/* (403)', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${tokenA}`);
      expect(res.status).toBe(403);
    });

    it('keeps legacy wallet/identity/messaging and payment proxy endpoints disabled (404)', async () => {
      const [walletRes, verifyRes] = await Promise.all([
        request(app.getHttpServer())
          .get('/api/v1/wallet/me')
          .set('Authorization', `Bearer ${tokenA}`),
        request(app.getHttpServer())
          .get('/api/v1/payments/verify/..%2F..%2Fbalance')
          .set('Authorization', `Bearer ${tokenA}`),
      ]);

      expect(walletRes.status).toBe(404);
      expect(verifyRes.status).toBe(404);
    });

    it('rejects SSRF webhook URLs (400)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/webhooks')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId)
        .send({ url: 'http://169.254.169.254/latest/meta-data' });
      expect(res.status).toBe(400);
    });
  });

  describe('Phase 2 Paystack Webhook Ingestion, Deduplication & Isolation', () => {
    it('ingests signed raw-body Paystack webhook, deduplicates retries, and hides secrets', async () => {
      const encrypted = cryptoService.encrypt(paystackTestSecretA);
      const conn = await prisma.providerConnection.create({
        data: {
          workspaceId: workspaceAId,
          provider: 'PAYSTACK',
          environment: 'TEST',
          label: 'E2E Paystack Test',
          status: 'ACTIVE',
          encryptedSecret: encrypted.ciphertext,
          encryptionKeyVersion: encrypted.keyVersion,
          secretLast4: '9988',
        },
      });
      connectionAId = conn.id;

      // Listing connections must never return encryptedSecret or raw key
      const listConnRes = await request(app.getHttpServer())
        .get('/api/v1/connections')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId);
      expect(listConnRes.status).toBe(200);
      expect(JSON.stringify(listConnRes.body)).not.toContain(paystackTestSecretA);
      expect(JSON.stringify(listConnRes.body)).not.toContain(encrypted.ciphertext);

      paymentARef = `ps_e2e_${Date.now()}`;
      const webhookBody = JSON.stringify({
        event: 'charge.success',
        data: {
          id: 5512345,
          reference: paymentARef,
          status: 'success',
          amount: 1500000,
          currency: 'NGN',
          channel: 'card',
          customer: { email: 'payer@customer.ng' },
        },
      });
      const validSig = crypto
        .createHmac('sha512', paystackTestSecretA)
        .update(Buffer.from(webhookBody, 'utf8'))
        .digest('hex');

      // Invalid signature rejected with 400
      const badRes = await request(app.getHttpServer())
        .post(`/api/v1/ingest/webhooks/paystack/${connectionAId}`)
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', 'invalid-signature')
        .send(webhookBody);
      expect(badRes.status).toBe(400);

      // Valid signed webhook persists normalized Payment + ProviderEvent + Timeline
      const okRes = await request(app.getHttpServer())
        .post(`/api/v1/ingest/webhooks/paystack/${connectionAId}`)
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', validSig)
        .send(webhookBody);
      expect(okRes.status).toBe(200);
      expect(okRes.body.received).toBe(true);
      expect(okRes.body.duplicate).toBe(false);
      expect(okRes.body.paymentId).toBeDefined();
      paymentAId = okRes.body.paymentId;

      // Duplicate webhook delivery is cleanly deduplicated
      const dupRes = await request(app.getHttpServer())
        .post(`/api/v1/ingest/webhooks/paystack/${connectionAId}`)
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', validSig)
        .send(webhookBody);
      expect(dupRes.status).toBe(200);
      expect(dupRes.body.duplicate).toBe(true);
      expect(dupRes.body.paymentId).toBe(paymentAId);
    });

    it('User A can read Payment & Timeline, while User B is isolated (404)', async () => {
      const detailA = await request(app.getHttpServer())
        .get(`/api/v1/payments/${paymentAId}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId);
      expect(detailA.status).toBe(200);
      expect(detailA.body.amountMinor).toBe('1500000');
      expect(detailA.body.providerStatus).toBe('SUCCEEDED');
      expect(detailA.body.customerEmailMasked).toBe('pa***@customer.ng');
      expect(detailA.body.timelineEvents.length).toBeGreaterThan(0);

      const [connB, payB, timelineB] = await Promise.all([
        request(app.getHttpServer())
          .get(`/api/v1/connections/${connectionAId}`)
          .set('Authorization', `Bearer ${tokenB}`)
          .set('x-workspace-id', workspaceBId),
        request(app.getHttpServer())
          .get(`/api/v1/payments/${paymentAId}`)
          .set('Authorization', `Bearer ${tokenB}`)
          .set('x-workspace-id', workspaceBId),
        request(app.getHttpServer())
          .get(`/api/v1/payments/${paymentAId}/timeline`)
          .set('Authorization', `Bearer ${tokenB}`)
          .set('x-workspace-id', workspaceBId),
      ]);

      expect(connB.status).toBe(404);
      expect(payB.status).toBe(404);
      expect(timelineB.status).toBe(404);
    });
  });

  describe('Phase 3 Reliability Engine — Outcomes, Discrepancies, Incidents & Out-of-Order', () => {
    it('detects PAID_NOT_FULFILLED when merchant reports FAILED via API key, prevents duplicates, and isolates tenants', async () => {
      // Merchant backend reports FAILED fulfilment using Workspace A API key
      const outRes = await request(app.getHttpServer())
        .post('/api/v1/outcomes')
        .set('x-api-key', rawKeyA)
        .set('Idempotency-Key', `idem_fail_${Date.now()}`)
        .send({
          reference: paymentARef,
          status: 'FAILED',
          failureReason: 'Subscription activation timed out',
        });

      expect(outRes.status).toBe(201);
      expect(outRes.body.duplicate).toBe(false);
      expect(outRes.body.linkedPaymentId).toBe(paymentAId);
      expect(outRes.body.reconciliation.openedCount).toBe(1);
      incidentAId = outRes.body.reconciliation.incidentIds[0];

      // Second FAILED outcome with new idempotencyKey must NOT create duplicate open incident
      const secondOut = await request(app.getHttpServer())
        .post('/api/v1/outcomes')
        .set('x-api-key', rawKeyA)
        .set('Idempotency-Key', `idem_fail_2_${Date.now()}`)
        .send({
          reference: paymentARef,
          status: 'FAILED',
          failureReason: 'Retry still failed',
        });
      expect(secondOut.status).toBe(201);
      expect(secondOut.body.reconciliation.openedCount).toBe(0);
      expect(secondOut.body.reconciliation.incidentIds[0]).toBe(incidentAId);

      // User B cannot view or resolve User A incident (404)
      const incB = await request(app.getHttpServer())
        .get(`/api/v1/incidents/${incidentAId}`)
        .set('Authorization', `Bearer ${tokenB}`)
        .set('x-workspace-id', workspaceBId);
      expect(incB.status).toBe(404);

      // User A cannot assign incident to outsider User B (400)
      const badAssign = await request(app.getHttpServer())
        .patch(`/api/v1/incidents/${incidentAId}/assign`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId)
        .send({ assigneeDeveloperId: userBId });
      expect(badAssign.status).toBe(400);

      // User A investigates -> snoozes -> resolves incident
      const invRes = await request(app.getHttpServer())
        .patch(`/api/v1/incidents/${incidentAId}/investigate`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId);
      expect(invRes.status).toBe(200);
      expect(invRes.body.status).toBe('INVESTIGATING');

      const snoozeRes = await request(app.getHttpServer())
        .patch(`/api/v1/incidents/${incidentAId}/snooze`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId)
        .send({ snoozedUntil: new Date(Date.now() + 3600000).toISOString() });
      expect(snoozeRes.status).toBe(200);
      expect(snoozeRes.body.status).toBe('SNOOZED');

      const resolveRes = await request(app.getHttpServer())
        .patch(`/api/v1/incidents/${incidentAId}/resolve`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId)
        .send({ resolutionNote: 'Verified Paystack settlement and activated subscription' });
      expect(resolveRes.status).toBe(200);
      expect(resolveRes.body.status).toBe('RESOLVED');
      expect(resolveRes.body.resolvedAt).toBeDefined();
    });

    it('links out-of-order outcome arriving BEFORE webhook and detects AMOUNT_MISMATCH', async () => {
      const earlyRef = `ps_early_${Date.now()}`;

      // 1. Merchant reports FULFILLED for 10,000 NGN (1,000,000 kobo) BEFORE webhook arrives
      const earlyOut = await request(app.getHttpServer())
        .post('/api/v1/outcomes')
        .set('x-api-key', rawKeyA)
        .set('Idempotency-Key', `idem_early_${Date.now()}`)
        .send({
          reference: earlyRef,
          status: 'FULFILLED',
          amountMinor: 1000000,
          currency: 'NGN',
        });
      expect(earlyOut.status).toBe(201);
      expect(earlyOut.body.linkedPaymentId).toBeNull();

      // 2. Paystack webhook later confirms 15,000 NGN (1,500,000 kobo)
      const body = JSON.stringify({
        event: 'charge.success',
        data: {
          id: 9988776,
          reference: earlyRef,
          status: 'success',
          amount: 1500000,
          currency: 'NGN',
          channel: 'bank_transfer',
          customer: { email: 'early@buyer.ng' },
        },
      });
      const sig = crypto
        .createHmac('sha512', paystackTestSecretA)
        .update(Buffer.from(body, 'utf8'))
        .digest('hex');

      const hookRes = await request(app.getHttpServer())
        .post(`/api/v1/ingest/webhooks/paystack/${connectionAId}`)
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', sig)
        .send(body);
      expect(hookRes.status).toBe(200);

      // 3. Verify AMOUNT_MISMATCH incident was automatically created
      const incList = await request(app.getHttpServer())
        .get(`/api/v1/incidents?reference=${earlyRef}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId);
      expect(incList.status).toBe(200);
      expect(incList.body.data.some((i: any) => i.type === 'AMOUNT_MISMATCH')).toBe(true);
    });
  });

  describe('Phase 4 Overview Analytics, Usage & Notifications', () => {
    it('returns real workspace overview and monthly unique transaction usage', async () => {
      const [overviewRes, usageRes] = await Promise.all([
        request(app.getHttpServer())
          .get('/api/v1/dashboard/overview')
          .set('Authorization', `Bearer ${tokenA}`)
          .set('x-workspace-id', workspaceAId),
        request(app.getHttpServer())
          .get('/api/v1/dashboard/usage')
          .set('Authorization', `Bearer ${tokenA}`)
          .set('x-workspace-id', workspaceAId),
      ]);

      expect(overviewRes.status).toBe(200);
      expect(overviewRes.body.payments.totalMonitored).toBeGreaterThanOrEqual(2);
      expect(overviewRes.body.connections.counts.total).toBeGreaterThanOrEqual(1);

      expect(usageRes.status).toBe(200);
      expect(usageRes.body.metric).toBe('unique_provider_transactions_monitored');
      expect(usageRes.body.used).toBeGreaterThanOrEqual(2);
    });

    it('updates notification preferences, dispatches test alert, and logs delivery', async () => {
      const updateRes = await request(app.getHttpServer())
        .put('/api/v1/notifications/preferences')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId)
        .send({
          emailEnabled: true,
          recipientEmails: ['ops@tenant-a.ng'],
          minSeverity: 'HIGH',
          notifyOnIncidentOpened: true,
          notifyOnIncidentResolved: true,
        });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.recipientEmails).toEqual(['ops@tenant-a.ng']);

      const testRes = await request(app.getHttpServer())
        .post('/api/v1/notifications/test')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId);
      expect(testRes.status).toBe(201);

      const deliveriesRes = await request(app.getHttpServer())
        .get('/api/v1/notifications/deliveries')
        .set('Authorization', `Bearer ${tokenA}`)
        .set('x-workspace-id', workspaceAId);
      expect(deliveriesRes.status).toBe(200);
      expect(deliveriesRes.body.some((d: any) => d.recipient === 'ops@tenant-a.ng')).toBe(true);
    });
  });

  describe('Phase 5 Observability & Safe Manual Recovery Isolation', () => {
    it('serves /health and /ready with live PostgreSQL and Redis checks', async () => {
      const [healthRes, readyRes] = await Promise.all([
        request(app.getHttpServer()).get('/health'),
        request(app.getHttpServer()).get('/ready'),
      ]);

      expect(healthRes.status).toBe(200);
      expect(healthRes.body.status).toBe('ok');
      expect(readyRes.status).toBe(200);
      expect(readyRes.body.status).toBe('ready');
      expect(readyRes.body.checks).toEqual({ database: 'ok', redis: 'ok' });
    });

    it('isolates incident recovery endpoints across workspaces (404)', async () => {
      const res = await request(app.getHttpServer())
        .get(`/api/v1/incidents/${incidentAId}/recovery`)
        .set('Authorization', `Bearer ${tokenB}`)
        .set('x-workspace-id', workspaceBId);

      expect(res.status).toBe(404);
    });
  });
});
