import { ExecutionContext, HttpException, UnauthorizedException } from '@nestjs/common';
import { ApiKeyGuard } from '../guards/api-key.guard';
import { KeysService } from '../keys.service';
import { RedisService } from '../../common/redis.service';

describe('ApiKeyGuard', () => {
  const mockKeysService = {
    validateKey: jest.fn(),
  } as unknown as KeysService;

  const mockRedis = {
    increment: jest.fn(),
  } as unknown as RedisService;

  let guard: ApiKeyGuard;

  function createContext(headers: Record<string, string> = {}) {
    const request: any = { headers };
    const ctx = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { ctx, request };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    guard = new ApiKeyGuard(mockKeysService, mockRedis);
  });

  it('should throw UnauthorizedException if x-api-key header is missing', async () => {
    const { ctx } = createContext();
    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should throw UnauthorizedException if key is invalid', async () => {
    (mockKeysService.validateKey as jest.Mock).mockResolvedValue(null);
    const { ctx } = createContext({ 'x-api-key': 'sk_test_bad' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
  });

  it('should reject API key belonging to deactivated developer', async () => {
    (mockKeysService.validateKey as jest.Mock).mockResolvedValue({
      id: 'k1',
      environment: 'TEST',
      developer: {
        id: 'd1',
        email: 'user@test.com',
        role: 'USER',
        plan: 'FREE',
        isVerified: false,
      },
    });
    const { ctx } = createContext({ 'x-api-key': 'sk_test_valid' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(UnauthorizedException);
    expect(mockRedis.increment).not.toHaveBeenCalled();
  });

  it('should throw 429 when monthly quota is exceeded', async () => {
    (mockKeysService.validateKey as jest.Mock).mockResolvedValue({
      id: 'k1',
      environment: 'TEST',
      developer: {
        id: 'd1',
        email: 'user@test.com',
        role: 'USER',
        plan: 'FREE',
        isVerified: true,
      },
    });
    (mockRedis.increment as jest.Mock).mockResolvedValue(1001);
    const { ctx } = createContext({ 'x-api-key': 'sk_test_valid' });

    await expect(guard.canActivate(ctx)).rejects.toThrow(HttpException);
  });

  it('should attach workspace-scoped user context and use UTC quota key for valid verified developer', async () => {
    (mockKeysService.validateKey as jest.Mock).mockResolvedValue({
      id: 'k1',
      workspaceId: 'ws-1',
      scopes: ['outcomes:write', 'payments:read'],
      environment: 'LIVE',
      workspace: { plan: 'STARTER' },
      developer: {
        id: 'd1',
        email: 'user@test.com',
        role: 'USER',
        plan: 'PRO',
        isVerified: true,
      },
    });
    (mockRedis.increment as jest.Mock).mockResolvedValue(10);
    const { ctx, request } = createContext({ 'x-api-key': 'sk_live_valid' });

    const allowed = await guard.canActivate(ctx);
    expect(allowed).toBe(true);
    expect(request.user).toEqual({
      id: 'd1',
      email: 'user@test.com',
      role: 'USER',
      apiKeyId: 'k1',
      workspaceId: 'ws-1',
      scopes: ['outcomes:write', 'payments:read'],
      plan: 'STARTER',
      keyEnvironment: 'LIVE',
    });

    const now = new Date();
    const expectedKey = `quota:usage:ws-1:k1:${now.getUTCFullYear()}:${now.getUTCMonth() + 1}`;
    expect(mockRedis.increment).toHaveBeenCalledWith(expectedKey, expect.any(Number));
  });
});
