import {
  Injectable,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ConnectionStatus,
  PaymentProviderType,
  ProviderConnection,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../common/crypto.service';
import { AuditLogService } from '../common/audit-log.service';
import { PaystackClientService } from './paystack-client.service';
import { CreateConnectionDto } from './dto/create-connection.dto';
import { RotateConnectionSecretDto } from './dto/rotate-connection-secret.dto';

export interface SafeProviderConnection {
  id: string;
  workspaceId: string;
  provider: PaymentProviderType;
  environment: string;
  label: string;
  status: ConnectionStatus;
  secretLast4: string;
  hasWebhookSecret: boolean;
  webhookIngestUrl: string;
  lastSyncedAt: Date | null;
  lastErrorCode: string | null;
  lastErrorMessage: string | null;
  healthCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class ProviderConnectionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cryptoService: CryptoService,
    private readonly auditLog: AuditLogService,
    private readonly paystackClient: PaystackClientService,
    private readonly config: ConfigService,
  ) {}

  private buildWebhookIngestUrl(connectionId: string): string {
    const apiBase =
      this.config.get<string>('API_PUBLIC_URL')?.replace(/\/+$/, '') ??
      'http://localhost:3000';
    return `${apiBase}/api/v1/ingest/webhooks/paystack/${connectionId}`;
  }

  toSafeConnection(conn: ProviderConnection): SafeProviderConnection {
    return {
      id: conn.id,
      workspaceId: conn.workspaceId,
      provider: conn.provider,
      environment: conn.environment,
      label: conn.label,
      status: conn.status,
      secretLast4: conn.secretLast4,
      hasWebhookSecret: Boolean(conn.webhookSecretEncrypted),
      webhookIngestUrl: this.buildWebhookIngestUrl(conn.id),
      lastSyncedAt: conn.lastSyncedAt,
      lastErrorCode: conn.lastErrorCode,
      lastErrorMessage: conn.lastErrorMessage,
      healthCheckedAt: conn.healthCheckedAt,
      createdAt: conn.createdAt,
      updatedAt: conn.updatedAt,
    };
  }

  async createConnection(
    developerId: string,
    workspaceId: string,
    dto: CreateConnectionDto,
  ): Promise<SafeProviderConnection> {
    const provider = dto.provider ?? PaymentProviderType.PAYSTACK;
    if (provider !== PaymentProviderType.PAYSTACK) {
      throw new BadRequestException(
        'Only Paystack provider connections are supported in the current MVP',
      );
    }

    const label = dto.label.trim();
    const secretKey = dto.secretKey.trim();

    this.paystackClient.validateKeyPrefix(secretKey, dto.environment);

    const existing = await this.prisma.providerConnection.findFirst({
      where: {
        workspaceId,
        provider,
        environment: dto.environment,
        label,
      },
    });
    if (existing) {
      throw new ConflictException(
        `A ${dto.environment} ${provider} connection labeled "${label}" already exists in this workspace`,
      );
    }

    const check = await this.paystackClient.verifyCredentials(secretKey);
    if (!check.ok) {
      throw new BadRequestException(
        `Paystack credential verification failed: ${check.errorMessage ?? 'Invalid key'}`,
      );
    }

    const encrypted = this.cryptoService.encrypt(secretKey);
    const webhookEncrypted = dto.webhookSecret?.trim()
      ? this.cryptoService.encrypt(dto.webhookSecret.trim()).ciphertext
      : null;

    const created = await this.prisma.providerConnection.create({
      data: {
        workspaceId,
        provider,
        environment: dto.environment,
        label,
        status: ConnectionStatus.ACTIVE,
        encryptedSecret: encrypted.ciphertext,
        encryptionKeyVersion: encrypted.keyVersion,
        secretLast4: this.cryptoService.maskSecretLast4(secretKey),
        webhookSecretEncrypted: webhookEncrypted,
        healthCheckedAt: new Date(),
      },
    });

    await this.auditLog.log(
      developerId,
      'PROVIDER_CONNECTION_CREATED',
      {
        provider,
        environment: dto.environment,
        label,
        secretLast4: created.secretLast4,
      },
      {
        workspaceId,
        resourceType: 'ProviderConnection',
        resourceId: created.id,
      },
    );

    return this.toSafeConnection(created);
  }

  async listConnections(workspaceId: string): Promise<SafeProviderConnection[]> {
    const connections = await this.prisma.providerConnection.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });

    return connections.map((c) => this.toSafeConnection(c));
  }

  async getConnection(
    workspaceId: string,
    connectionId: string,
  ): Promise<SafeProviderConnection> {
    const connection = await this.prisma.providerConnection.findFirst({
      where: { id: connectionId, workspaceId },
    });

    if (!connection) {
      throw new NotFoundException('Provider connection not found');
    }

    return this.toSafeConnection(connection);
  }

  async rotateSecret(
    developerId: string,
    workspaceId: string,
    connectionId: string,
    dto: RotateConnectionSecretDto,
  ): Promise<SafeProviderConnection> {
    const connection = await this.prisma.providerConnection.findFirst({
      where: { id: connectionId, workspaceId },
    });

    if (!connection) {
      throw new NotFoundException('Provider connection not found');
    }

    const secretKey = dto.secretKey.trim();
    this.paystackClient.validateKeyPrefix(secretKey, connection.environment);

    const check = await this.paystackClient.verifyCredentials(secretKey);
    if (!check.ok) {
      throw new BadRequestException(
        `New Paystack credential verification failed: ${check.errorMessage ?? 'Invalid key'}`,
      );
    }

    const encrypted = this.cryptoService.encrypt(secretKey);
    const webhookEncrypted = dto.webhookSecret?.trim()
      ? this.cryptoService.encrypt(dto.webhookSecret.trim()).ciphertext
      : connection.webhookSecretEncrypted;

    const updated = await this.prisma.providerConnection.update({
      where: { id: connection.id },
      data: {
        encryptedSecret: encrypted.ciphertext,
        encryptionKeyVersion: encrypted.keyVersion,
        secretLast4: this.cryptoService.maskSecretLast4(secretKey),
        webhookSecretEncrypted: webhookEncrypted,
        status: ConnectionStatus.ACTIVE,
        lastErrorCode: null,
        lastErrorMessage: null,
        healthCheckedAt: new Date(),
      },
    });

    await this.auditLog.log(
      developerId,
      'PROVIDER_CONNECTION_ROTATED',
      {
        connectionId: connection.id,
        previousLast4: connection.secretLast4,
        newLast4: updated.secretLast4,
      },
      {
        workspaceId,
        resourceType: 'ProviderConnection',
        resourceId: connection.id,
      },
    );

    return this.toSafeConnection(updated);
  }

  async checkHealth(
    developerId: string,
    workspaceId: string,
    connectionId: string,
  ): Promise<SafeProviderConnection> {
    const connection = await this.prisma.providerConnection.findFirst({
      where: { id: connectionId, workspaceId },
    });

    if (!connection) {
      throw new NotFoundException('Provider connection not found');
    }

    const secretKey = this.cryptoService.decrypt(connection.encryptedSecret);
    const check = await this.paystackClient.verifyCredentials(secretKey);

    let nextStatus = connection.status;
    if (check.ok) {
      nextStatus =
        connection.status === ConnectionStatus.DISABLED
          ? ConnectionStatus.DISABLED
          : ConnectionStatus.ACTIVE;
    } else if (check.errorCode === 'HTTP_401' || check.errorCode === 'HTTP_403') {
      nextStatus = ConnectionStatus.INVALID_CREDENTIALS;
    } else {
      nextStatus = ConnectionStatus.DEGRADED;
    }

    const updated = await this.prisma.providerConnection.update({
      where: { id: connection.id },
      data: {
        status: nextStatus,
        healthCheckedAt: new Date(),
        lastErrorCode: check.ok ? null : (check.errorCode ?? 'UNKNOWN_ERROR'),
        lastErrorMessage: check.ok ? null : (check.errorMessage ?? 'Health check failed'),
      },
    });

    if (nextStatus !== connection.status) {
      await this.auditLog.log(
        developerId,
        'PROVIDER_CONNECTION_HEALTH_CHANGED',
        { previousStatus: connection.status, newStatus: nextStatus },
        {
          workspaceId,
          resourceType: 'ProviderConnection',
          resourceId: connection.id,
        },
      );
    }

    return this.toSafeConnection(updated);
  }

  async updateStatus(
    developerId: string,
    workspaceId: string,
    connectionId: string,
    status: 'ACTIVE' | 'DISABLED',
  ): Promise<SafeProviderConnection> {
    const connection = await this.prisma.providerConnection.findFirst({
      where: { id: connectionId, workspaceId },
    });

    if (!connection) {
      throw new NotFoundException('Provider connection not found');
    }

    const updated = await this.prisma.providerConnection.update({
      where: { id: connection.id },
      data: { status },
    });

    await this.auditLog.log(
      developerId,
      'PROVIDER_CONNECTION_STATUS_UPDATED',
      { previousStatus: connection.status, status },
      {
        workspaceId,
        resourceType: 'ProviderConnection',
        resourceId: connection.id,
      },
    );

    return this.toSafeConnection(updated);
  }

  async deleteConnection(
    developerId: string,
    workspaceId: string,
    connectionId: string,
  ) {
    const connection = await this.prisma.providerConnection.findFirst({
      where: { id: connectionId, workspaceId },
    });

    if (!connection) {
      throw new NotFoundException('Provider connection not found');
    }

    await this.prisma.providerConnection.delete({ where: { id: connection.id } });

    await this.auditLog.log(
      developerId,
      'PROVIDER_CONNECTION_DELETED',
      { label: connection.label, environment: connection.environment },
      {
        workspaceId,
        resourceType: 'ProviderConnection',
        resourceId: connection.id,
      },
    );

    return { message: 'Provider connection deleted' };
  }

  /**
   * Internal-only helper for background polling and webhook verification.
   * Never expose the return value over HTTP or persist it in Redis/logs.
   */
  async loadConnectionWithDecryptedSecrets(connectionId: string): Promise<{
    connection: ProviderConnection;
    secretKey: string;
    webhookSecret: string;
  } | null> {
    const connection = await this.prisma.providerConnection.findUnique({
      where: { id: connectionId },
    });

    if (!connection) return null;

    const secretKey = this.cryptoService.decrypt(connection.encryptedSecret);
    const webhookSecret = connection.webhookSecretEncrypted
      ? this.cryptoService.decrypt(connection.webhookSecretEncrypted)
      : secretKey;

    return { connection, secretKey, webhookSecret };
  }
}
