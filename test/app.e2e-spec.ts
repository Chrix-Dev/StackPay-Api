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
  let connectionAId: string;
  let paymentAId: string;
  const paystackTestSecretA = 'sk_test_e2e_workspace_a_secret_key_9988';

  let tokenB: string;
  let workspaceBId: string;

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
    await app.close();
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

      const webhookBody = JSON.stringify({
        event: 'charge.success',
        data: {
          id: 5512345,
          reference: `ps_e2e_${Date.now()}`,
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
});
