import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtStrategy } from '../jwt.strategy';
import { PrismaService } from '../../prisma/prisma.service';

describe('JwtStrategy', () => {
  const mockPrisma = {
    developer: {
      findUnique: jest.fn(),
    },
  } as unknown as PrismaService;

  const mockConfig = {
    get: jest.fn((key: string) =>
      key === 'JWT_SECRET' ? 'test-secret-key-at-least-32-characters' : undefined,
    ),
  } as unknown as ConfigService;

  let strategy: JwtStrategy;

  beforeEach(() => {
    jest.clearAllMocks();
    strategy = new JwtStrategy(mockPrisma, mockConfig);
  });

  it('should throw on construction if JWT_SECRET is missing', () => {
    const emptyConfig = { get: jest.fn().mockReturnValue(undefined) } as unknown as ConfigService;
    expect(() => new JwtStrategy(mockPrisma, emptyConfig)).toThrow(
      'JWT_SECRET environment variable is required',
    );
  });

  it('should reject when payload.sub is missing', async () => {
    await expect(strategy.validate({})).rejects.toThrow(UnauthorizedException);
  });

  it('should reject when developer is deactivated (isVerified=false)', async () => {
    (mockPrisma.developer.findUnique as jest.Mock).mockResolvedValue({
      id: 'd1',
      email: 'user@test.com',
      role: 'USER',
      isVerified: false,
    });

    await expect(strategy.validate({ sub: 'd1' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('should reject when developer does not exist', async () => {
    (mockPrisma.developer.findUnique as jest.Mock).mockResolvedValue(null);

    await expect(strategy.validate({ sub: 'missing' })).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('should return user context for active verified developer', async () => {
    (mockPrisma.developer.findUnique as jest.Mock).mockResolvedValue({
      id: 'd1',
      email: 'user@test.com',
      role: 'USER',
      isVerified: true,
    });

    const result = await strategy.validate({ sub: 'd1' });
    expect(result).toEqual({ id: 'd1', email: 'user@test.com', role: 'USER' });
  });
});
