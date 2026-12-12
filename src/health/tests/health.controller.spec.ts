import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from '../health.controller';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../common/redis.service';

describe('HealthController (/health & /ready)', () => {
  const mockPrisma = {
    $queryRaw: jest.fn(),
  } as unknown as PrismaService;

  const mockRedis = {
    ping: jest.fn(),
  } as unknown as RedisService;

  let controller: HealthController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new HealthController(mockPrisma, mockRedis);
  });

  it('returns liveness status ok', () => {
    const res = controller.liveness();
    expect(res.status).toBe('ok');
    expect(res.service).toBe('stackpay-api');
  });

  it('returns ready when PostgreSQL and Redis respond', async () => {
    (mockPrisma.$queryRaw as jest.Mock).mockResolvedValue([{ '?column?': 1 }]);
    (mockRedis.ping as jest.Mock).mockResolvedValue('PONG');

    const res = await controller.readiness();
    expect(res.status).toBe('ready');
    expect(res.checks).toEqual({ database: 'ok', redis: 'ok' });
  });

  it('throws 503 ServiceUnavailableException when database or Redis is unreachable', async () => {
    (mockPrisma.$queryRaw as jest.Mock).mockRejectedValue(new Error('conn refused'));
    (mockRedis.ping as jest.Mock).mockResolvedValue('PONG');

    await expect(controller.readiness()).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
