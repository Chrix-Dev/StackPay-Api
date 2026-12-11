import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService } from '../common/audit-log.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../common/redis.service';
import { CreateKeyDto, KeyEnvironment } from './dto/create-key.dto';
import * as crypto from 'crypto';
import * as bcrypt from 'bcrypt';

const DEFAULT_SCOPES = ['outcomes:write', 'payments:read'];
const KEY_PREFIX_LENGTH = 16; // e.g., "sk_test_a1b2c3d4"

@Injectable()
export class KeysService {
  constructor(
    private prisma: PrismaService,
    private auditLog: AuditLogService,
    private redis: RedisService,
  ) {}

  private generateKey(environment: KeyEnvironment = KeyEnvironment.TEST): string {
    const random = crypto.randomBytes(32).toString('hex');
    const prefix = environment === KeyEnvironment.LIVE ? 'sk_live' : 'sk_test';
    return `${prefix}_${random}`;
  }

  extractPrefix(rawKey: string): string {
    return rawKey.slice(0, KEY_PREFIX_LENGTH);
  }

  async createKey(developerId: string, workspaceId: string, dto: CreateKeyDto) {
    const environment = dto.environment ?? KeyEnvironment.TEST;
    const rawKey = this.generateKey(environment);
    const keyPrefix = this.extractPrefix(rawKey);
    const hashedKey = await bcrypt.hash(rawKey, 10);
    const scopes = dto.scopes && dto.scopes.length > 0 ? dto.scopes : DEFAULT_SCOPES;

    const key = await this.prisma.apiKey.create({
      data: {
        key: hashedKey,
        keyPrefix,
        name: dto.name,
        developerId,
        workspaceId,
        environment,
        scopes,
      },
    });

    await this.auditLog.log(
      developerId,
      'API_KEY_CREATED',
      { keyId: key.id, environment, scopes },
      { workspaceId, resourceType: 'ApiKey', resourceId: key.id },
    );

    return {
      message: 'API key created. Store this key safely — it will not be shown again.',
      key: {
        id: key.id,
        name: key.name,
        key: rawKey,
        keyPrefix: key.keyPrefix,
        environment: key.environment,
        scopes: key.scopes,
        createdAt: key.createdAt,
      },
    };
  }

  async listKeys(workspaceId: string) {
    return this.prisma.apiKey.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        environment: true,
        scopes: true,
        isActive: true,
        lastUsedAt: true,
        revokedAt: true,
        createdAt: true,
      },
    });
  }

  async revokeKey(developerId: string, workspaceId: string, keyId: string) {
    const apiKey = await this.prisma.apiKey.findFirst({
      where: { id: keyId, workspaceId },
    });

    if (!apiKey) throw new NotFoundException('Key not found');

    await this.prisma.apiKey.update({
      where: { id: keyId },
      data: { isActive: false, revokedAt: new Date() },
    });

    await this.auditLog.log(
      developerId,
      'API_KEY_REVOKED',
      { keyId },
      { workspaceId, resourceType: 'ApiKey', resourceId: keyId },
    );

    return { message: 'API key revoked' };
  }

  async validateKey(rawKey: string) {
    if (!rawKey || rawKey.length < KEY_PREFIX_LENGTH) {
      return null;
    }

    const keyPrefix = this.extractPrefix(rawKey);

    // O(1) indexed lookup by keyPrefix
    let candidates = await this.prisma.apiKey.findMany({
      where: { keyPrefix, isActive: true },
      include: { developer: true, workspace: true },
    });

    // Backward-compatible fallback only for legacy pre-Phase-1 keys without keyPrefix
    if (candidates.length === 0) {
      candidates = await this.prisma.apiKey.findMany({
        where: { keyPrefix: null, isActive: true },
        include: { developer: true, workspace: true },
      });
    }

    for (const key of candidates) {
      const match = await bcrypt.compare(rawKey, key.key);
      if (match) {
        if (key.developer?.isVerified === false) {
          return null;
        }
        // Best-effort non-blocking lastUsedAt update
        void this.prisma.apiKey
          .update({
            where: { id: key.id },
            data: { lastUsedAt: new Date() },
          })
          .catch(() => undefined);
        return key;
      }
    }

    return null;
  }

  async getUsage(workspaceId: string, keyId: string) {
    const apiKey = await this.prisma.apiKey.findFirst({
      where: { id: keyId, workspaceId },
    });

    if (!apiKey) throw new NotFoundException('API key not found');

    const now = new Date();
    const startOfDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const startOfMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );

    const [totalRequests, todayRequests, monthRequests, successRequests, lastLog] =
      await Promise.all([
        this.prisma.requestLog.count({ where: { apiKeyId: keyId, workspaceId } }),
        this.prisma.requestLog.count({
          where: { apiKeyId: keyId, workspaceId, createdAt: { gte: startOfDay } },
        }),
        this.prisma.requestLog.count({
          where: { apiKeyId: keyId, workspaceId, createdAt: { gte: startOfMonth } },
        }),
        this.prisma.requestLog.count({
          where: {
            apiKeyId: keyId,
            workspaceId,
            statusCode: { gte: 200, lt: 300 },
          },
        }),
        this.prisma.requestLog.findFirst({
          where: { apiKeyId: keyId, workspaceId },
          orderBy: { createdAt: 'desc' },
        }),
      ]);

    const successRate =
      totalRequests > 0
        ? ((successRequests / totalRequests) * 100).toFixed(2)
        : '0.00';

    return {
      keyId,
      name: apiKey.name,
      keyPrefix: apiKey.keyPrefix,
      environment: apiKey.environment,
      isActive: apiKey.isActive,
      totalRequests,
      todayRequests,
      monthRequests,
      successRate: `${successRate}%`,
      lastUsedAt: lastLog?.createdAt ?? apiKey.lastUsedAt ?? null,
    };
  }

  async getQuota(workspaceId: string, keyId: string) {
    const apiKey = await this.prisma.apiKey.findFirst({
      where: { id: keyId, workspaceId },
      include: { developer: true, workspace: true },
    });

    if (!apiKey) throw new NotFoundException('API key not found');

    const now = new Date();
    const quotaKey = `quota:usage:${workspaceId}:${keyId}:${now.getUTCFullYear()}:${now.getUTCMonth() + 1}`;
    const used = await this.redis.getCount(quotaKey);

    const plan = apiKey.workspace?.plan ?? apiKey.developer.plan;
    const limits: Record<string, number> = {
      FREE: 1000,
      PRO: 10000,
      STARTER: 10000,
      GROWTH: 100000,
    };
    const limit = limits[plan] ?? 1000;

    return {
      keyId,
      workspaceId,
      plan,
      limit,
      used,
      remaining: Math.max(0, limit - used),
      resetsAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)),
    };
  }
}