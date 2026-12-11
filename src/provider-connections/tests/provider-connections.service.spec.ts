import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConnectionStatus, KeyEnvironment, PaymentProviderType } from '@prisma/client';
import { ProviderConnectionsService } from '../provider-connections.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CryptoService } from '../../common/crypto.service';
import { AuditLogService } from '../../common/audit-log.service';
import { PaystackClientService } from '../paystack-client.service';

describe('ProviderConnectionsService', () => {
  const mockPrisma = {
    providerConnection: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  } as unknown as PrismaService;

  const mockCrypto = {
    encrypt: jest.fn().mockReturnValue({ ciphertext: 'v1:iv:tag:ct', keyVersion: 1 }),
    decrypt: jest.fn().mockReturnValue('sk_test_decrypted_secret_123456'),
    maskSecretLast4: jest.fn().mockReturnValue('3456'),
  } as unknown as CryptoService;

  const mockAuditLog = { log: jest.fn() } as unknown as AuditLogService;

  const mockPaystackClient = {
    validateKeyPrefix: jest.fn(),
    verifyCredentials: jest.fn(),
  } as unknown as PaystackClientService;

  const mockConfig = {
    get: jest.fn((key: string) =>
      key === 'API_PUBLIC_URL' ? 'https://api.stackpay.dev' : undefined,
    ),
  } as unknown as ConfigService;

  let service: ProviderConnectionsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new ProviderConnectionsService(
      mockPrisma,
      mockCrypto,
      mockAuditLog,
      mockPaystackClient,
      mockConfig,
    );
  });

  it('should reject non-Paystack providers in current MVP', async () => {
    await expect(
      service.createConnection('dev-1', 'ws-1', {
        label: 'Flw Test',
        provider: PaymentProviderType.FLUTTERWAVE,
        environment: KeyEnvironment.TEST,
        secretKey: 'FLWSECK_TEST-12345678901234567890',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('should verify credentials, encrypt secret, and never return secret in API response', async () => {
    const rawSecret = 'sk_test_real_looking_key_123456';
    (mockPrisma.providerConnection.findFirst as jest.Mock).mockResolvedValue(null);
    (mockPaystackClient.verifyCredentials as jest.Mock).mockResolvedValue({ ok: true });
    (mockPrisma.providerConnection.create as jest.Mock).mockResolvedValue({
      id: 'conn-1',
      workspaceId: 'ws-1',
      provider: PaymentProviderType.PAYSTACK,
      environment: KeyEnvironment.TEST,
      label: 'Primary Test',
      status: ConnectionStatus.ACTIVE,
      encryptedSecret: 'v1:iv:tag:ct',
      encryptionKeyVersion: 1,
      secretLast4: '3456',
      webhookSecretEncrypted: null,
      lastSyncedAt: null,
      lastErrorCode: null,
      lastErrorMessage: null,
      healthCheckedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await service.createConnection('dev-1', 'ws-1', {
      label: 'Primary Test',
      environment: KeyEnvironment.TEST,
      secretKey: rawSecret,
    });

    expect(mockCrypto.encrypt).toHaveBeenCalledWith(rawSecret);
    expect(result.secretLast4).toBe('3456');
    expect(result.webhookIngestUrl).toBe(
      'https://api.stackpay.dev/api/v1/ingest/webhooks/paystack/conn-1',
    );
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(rawSecret);
    expect(serialized).not.toContain('encryptedSecret');
    expect(serialized).not.toContain('v1:iv:tag:ct');
  });

  it('should mark connection INVALID_CREDENTIALS when health check returns HTTP_401', async () => {
    (mockPrisma.providerConnection.findFirst as jest.Mock).mockResolvedValue({
      id: 'conn-1',
      workspaceId: 'ws-1',
      provider: PaymentProviderType.PAYSTACK,
      environment: KeyEnvironment.TEST,
      label: 'Test',
      status: ConnectionStatus.ACTIVE,
      encryptedSecret: 'v1:iv:tag:ct',
      secretLast4: '3456',
      webhookSecretEncrypted: null,
    });
    (mockPaystackClient.verifyCredentials as jest.Mock).mockResolvedValue({
      ok: false,
      errorCode: 'HTTP_401',
      errorMessage: 'Paystack credentials are invalid or revoked',
    });
    (mockPrisma.providerConnection.update as jest.Mock).mockResolvedValue({
      id: 'conn-1',
      workspaceId: 'ws-1',
      provider: PaymentProviderType.PAYSTACK,
      environment: KeyEnvironment.TEST,
      label: 'Test',
      status: ConnectionStatus.INVALID_CREDENTIALS,
      encryptedSecret: 'v1:iv:tag:ct',
      secretLast4: '3456',
      webhookSecretEncrypted: null,
      lastSyncedAt: null,
      lastErrorCode: 'HTTP_401',
      lastErrorMessage: 'Paystack credentials are invalid or revoked',
      healthCheckedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const res = await service.checkHealth('dev-1', 'ws-1', 'conn-1');
    expect(res.status).toBe(ConnectionStatus.INVALID_CREDENTIALS);
    expect(mockAuditLog.log).toHaveBeenCalledWith(
      'dev-1',
      'PROVIDER_CONNECTION_HEALTH_CHANGED',
      expect.objectContaining({ newStatus: ConnectionStatus.INVALID_CREDENTIALS }),
      expect.objectContaining({ workspaceId: 'ws-1' }),
    );
  });

  it('enforces workspace isolation on get, rotate, health-check, and delete', async () => {
    (mockPrisma.providerConnection.findFirst as jest.Mock).mockResolvedValue(null);

    await expect(service.getConnection('ws-a', 'conn-in-ws-b')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      service.rotateSecret('dev-a', 'ws-a', 'conn-in-ws-b', {
        secretKey: 'sk_test_12345678901234567890',
      }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.checkHealth('dev-a', 'ws-a', 'conn-in-ws-b'),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.deleteConnection('dev-a', 'ws-a', 'conn-in-ws-b'),
    ).rejects.toThrow(NotFoundException);
  });
});
