import { Injectable, CanActivate, ExecutionContext, UnauthorizedException, HttpException, HttpStatus } from '@nestjs/common';
import { KeysService } from '../keys.service';
import { RedisService } from '../../common/redis.service';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly PLAN_LIMITS: Record<string, number> = {
    FREE: 1000,
    PRO: 10000,
    STARTER: 10000,
    GROWTH: 100000,
  };

  constructor(
    private keysService: KeysService,
    private redis: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    const apiKey = request.headers['x-api-key'];

    if (!apiKey || typeof apiKey !== 'string') {
      throw new UnauthorizedException('API key required. Pass it in the x-api-key header.');
    }

    const key = await this.keysService.validateKey(apiKey);

    if (!key) {
      throw new UnauthorizedException('Invalid or revoked API key');
    }

    if (!key.developer?.isVerified) {
      throw new UnauthorizedException('Account is inactive or unverified');
    }

    const now = new Date();
    const workspaceScope = key.workspaceId ?? 'legacy';
    const quotaKey = `quota:usage:${workspaceScope}:${key.id}:${now.getUTCFullYear()}:${now.getUTCMonth() + 1}`;
    const secondsUntilMonthEnd = this.getSecondsUntilMonthEnd(now);

    const plan = (key as any).workspace?.plan ?? key.developer.plan;
    const count = await this.redis.increment(quotaKey, secondsUntilMonthEnd);
    const limit = this.PLAN_LIMITS[plan] ?? this.PLAN_LIMITS.FREE;

    if (count > limit) {
      throw new HttpException(
        {
          statusCode: 429,
          error: 'Quota Exceeded',
          message: `Monthly request limit of ${limit} reached. Upgrade your plan for higher limits.`,
          currentUsage: count,
          limit,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    request.user = {
      id: key.developer.id,
      email: key.developer.email,
      role: key.developer.role,
      apiKeyId: key.id,
      workspaceId: key.workspaceId ?? undefined,
      scopes: key.scopes ?? [],
      plan,
      keyEnvironment: key.environment,
    };

    return true;
  }

  private getSecondsUntilMonthEnd(now: Date): number {
    const endOfMonthUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    return Math.max(1, Math.floor((endOfMonthUtc - now.getTime()) / 1000));
  }
}