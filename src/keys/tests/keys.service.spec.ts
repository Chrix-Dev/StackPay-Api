import { Test, TestingModule } from '@nestjs/testing';
import { KeysService } from '../keys.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditLogService } from '../../common/audit-log.service';
import { RedisService } from '../../common/redis.service';
import { NotFoundException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';

const mockPrisma = {
  apiKey: {
    create: jest.fn(),
    findMany: jest.fn(),
    findFirst: jest.fn(),
    update: jest.fn(),
  },
  requestLog: {
    count: jest.fn(),
    findFirst: jest.fn(),
  },
};

const mockAuditLog = { log: jest.fn() };
const mockRedis = { getCount: jest.fn() };

describe('KeysService', () => {
  let keysService: KeysService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        KeysService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: AuditLogService, useValue: mockAuditLog },
        { provide: RedisService, useValue: mockRedis },
      ],
    }).compile();

    keysService = module.get<KeysService>(KeysService);
    jest.clearAllMocks();
    mockPrisma.apiKey.update.mockResolvedValue({});
  });

  describe('createKey', () => {
    it('should create a test key with sk_test_ prefix, keyPrefix, and workspaceId', async () => {
      mockPrisma.apiKey.create.mockResolvedValue({
        id: 'k1',
        name: 'Production',
        keyPrefix: 'sk_test_12345678',
        environment: 'TEST',
        scopes: ['outcomes:write', 'payments:read'],
        createdAt: new Date(),
      });

      const result = await keysService.createKey('d1', 'ws-1', { name: 'Production' });

      expect(result.message).toContain('Store this key safely');
      expect(result.key.key).toMatch(/^sk_test_/);
      expect(result.key.environment).toBe('TEST');
      expect(mockPrisma.apiKey.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            workspaceId: 'ws-1',
            keyPrefix: result.key.key.slice(0, 16),
          }),
        }),
      );
    });

    it('should create a live key with sk_live_ prefix when environment is LIVE', async () => {
      mockPrisma.apiKey.create.mockResolvedValue({
        id: 'k2',
        name: 'Production',
        keyPrefix: 'sk_live_12345678',
        environment: 'LIVE',
        scopes: ['outcomes:write'],
        createdAt: new Date(),
      });

      const result = await keysService.createKey('d1', 'ws-1', {
        name: 'Production',
        environment: 'LIVE' as any,
        scopes: ['outcomes:write'],
      });

      expect(result.key.key).toMatch(/^sk_live_/);
      expect(result.key.environment).toBe('LIVE');
    });
  });

  describe('revokeKey', () => {
    it('should throw NotFoundException if key is not in workspace', async () => {
      mockPrisma.apiKey.findFirst.mockResolvedValue(null);

      await expect(keysService.revokeKey('d1', 'ws-1', 'k1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should revoke workspace key and log workspace-scoped audit event', async () => {
      mockPrisma.apiKey.findFirst.mockResolvedValue({
        id: 'k1',
        developerId: 'd1',
        workspaceId: 'ws-1',
      });

      const result = await keysService.revokeKey('d1', 'ws-1', 'k1');

      expect(result.message).toBe('API key revoked');
      expect(mockPrisma.apiKey.update).toHaveBeenCalledWith({
        where: { id: 'k1' },
        data: { isActive: false, revokedAt: expect.any(Date) },
      });
      expect(mockAuditLog.log).toHaveBeenCalledWith(
        'd1',
        'API_KEY_REVOKED',
        { keyId: 'k1' },
        { workspaceId: 'ws-1', resourceType: 'ApiKey', resourceId: 'k1' },
      );
    });
  });

  describe('validateKey (O(1) keyPrefix lookup)', () => {
    it('should query by keyPrefix first and return null if no keys match', async () => {
      mockPrisma.apiKey.findMany.mockResolvedValue([]);

      const result = await keysService.validateKey('sk_live_invalidkey123456');
      expect(result).toBeNull();
      expect(mockPrisma.apiKey.findMany).toHaveBeenNthCalledWith(1, {
        where: { keyPrefix: 'sk_live_invalidk', isActive: true },
        include: { developer: true, workspace: true },
      });
    });

    it('should return key immediately via keyPrefix match without scanning legacy keys', async () => {
      const rawKey = 'sk_live_testkey1234567890abcdef';
      const hashedKey = await bcrypt.hash(rawKey, 10);

      mockPrisma.apiKey.findMany.mockResolvedValueOnce([
        {
          id: 'k1',
          key: hashedKey,
          keyPrefix: rawKey.slice(0, 16),
          workspaceId: 'ws-1',
          developer: { id: 'd1', email: 'test@test.com', isVerified: true },
        },
      ]);

      const result = await keysService.validateKey(rawKey);
      expect(result?.id).toBe('k1');
      expect(mockPrisma.apiKey.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('getQuota', () => {
    it('should throw if key not found in workspace', async () => {
      mockPrisma.apiKey.findFirst.mockResolvedValue(null);

      await expect(keysService.getQuota('ws-1', 'k1')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return workspace-scoped quota info for FREE plan', async () => {
      mockPrisma.apiKey.findFirst.mockResolvedValue({
        id: 'k1',
        workspaceId: 'ws-1',
        workspace: { plan: 'FREE' },
        developer: { plan: 'FREE' },
      });
      mockRedis.getCount.mockResolvedValue(250);

      const result = await keysService.getQuota('ws-1', 'k1');

      expect(result.plan).toBe('FREE');
      expect(result.limit).toBe(1000);
      expect(result.used).toBe(250);
      expect(result.remaining).toBe(750);
    });
  });
});
