import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

jest.setTimeout(30000);

describe('StackPay E2E (Phase 0 Security Containment)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let accessToken: string;
  let refreshToken: string;

  const testEmail = `e2e_${Date.now()}@test.com`;
  const testPassword = 'password123';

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
  }, 30000);

  afterAll(async () => {
    await prisma.requestLog.deleteMany({ where: { developer: { email: testEmail } } });
    await prisma.auditLog.deleteMany({ where: { developer: { email: testEmail } } });
    await prisma.refreshToken.deleteMany({ where: { developer: { email: testEmail } } });
    await prisma.webhookDelivery.deleteMany({
      where: { webhook: { developer: { email: testEmail } } },
    });
    await prisma.webhook.deleteMany({ where: { developer: { email: testEmail } } });
    await prisma.apiKey.deleteMany({ where: { developer: { email: testEmail } } });
    await prisma.developer.deleteMany({ where: { email: testEmail } });
    await app.close();
  }, 30000);

  describe('Auth Flow', () => {
    it('POST /api/v1/auth/register — should register and verify email', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send({
          firstName: 'E2E',
          lastName: 'Test',
          email: testEmail,
          password: testPassword,
        });

      expect(res.status).toBe(201);
      expect(res.body.verifyToken).toBeDefined();

      const verifyRes = await request(app.getHttpServer()).post(
        `/api/v1/auth/verify-email/${res.body.verifyToken}`,
      );
      expect(verifyRes.status).toBe(201);
    });

    it('POST /api/v1/auth/login — should login and return tokens', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/login')
        .send({ email: testEmail, password: testPassword });

      expect(res.status).toBe(201);
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();

      accessToken = res.body.accessToken;
      refreshToken = res.body.refreshToken;
    });

    it('POST /api/v1/auth/refresh — should rotate tokens and reject replayed refresh token', async () => {
      const oldRefreshToken = refreshToken;

      const res = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefreshToken });

      expect(res.status).toBe(201);
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();

      accessToken = res.body.accessToken;
      refreshToken = res.body.refreshToken;

      // Replaying revoked refresh token must fail
      const replayRes = await request(app.getHttpServer())
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: oldRefreshToken });
      expect(replayRes.status).toBe(401);
    });

    it('GET /api/v1/auth/me — should return current developer', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.email).toBe(testEmail);
    });
  });

  describe('Security Containment & RBAC', () => {
    it('GET /api/v1/admin/dashboard — should reject regular USER with 403 Forbidden', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/admin/dashboard')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(403);
    });

    it('GET /api/v1/admin/developers — should reject regular USER with 403 Forbidden', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/admin/developers')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(403);
    });

    it('Legacy modules (wallet, identity, messaging) should be disabled by default (404)', async () => {
      const [walletRes, bvnRes, otpRes] = await Promise.all([
        request(app.getHttpServer())
          .get('/api/v1/wallet/me')
          .set('Authorization', `Bearer ${accessToken}`),
        request(app.getHttpServer())
          .post('/api/v1/identity/bvn/verify')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ bvn: '12345678901' }),
        request(app.getHttpServer())
          .post('/api/v1/messaging/otp/send')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ recipient: '+2348012345678', channel: 'sms' }),
      ]);

      expect(walletRes.status).toBe(404);
      expect(bvnRes.status).toBe(404);
      expect(otpRes.status).toBe(404);
    });

    it('Legacy payment proxy endpoints should be disabled by default (404)', async () => {
      const [initRes, verifyRes] = await Promise.all([
        request(app.getHttpServer())
          .post('/api/v1/payments/initialize')
          .set('Authorization', `Bearer ${accessToken}`)
          .send({ email: testEmail, amount: 5000 }),
        request(app.getHttpServer())
          .get('/api/v1/payments/verify/..%2F..%2Fbalance')
          .set('Authorization', `Bearer ${accessToken}`),
      ]);

      expect(initRes.status).toBe(404);
      expect(verifyRes.status).toBe(404);
    });

    it('POST /api/v1/webhooks — should reject private/metadata SSRF URLs with 400', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/webhooks')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ url: 'http://169.254.169.254/latest/meta-data' });

      expect(res.status).toBe(400);
    });
  });

  describe('Dashboard Flow', () => {
    it('GET /api/v1/dashboard/stats — should return usage stats', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/dashboard/stats')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.totalRequests).toBeDefined();
      expect(res.body.successRate).toBeDefined();
    });
  });
});
