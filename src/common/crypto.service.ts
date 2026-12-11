import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH_BYTES = 12;
const AUTH_TAG_LENGTH_BYTES = 16;

export interface EncryptedPayload {
  ciphertext: string;
  keyVersion: number;
}

@Injectable()
export class CryptoService {
  private readonly logger = new Logger(CryptoService.name);
  private readonly activeVersion: number;
  private readonly keys = new Map<number, Buffer>();

  constructor(private readonly config: ConfigService) {
    const versionRaw = this.config.get<string>('CREDENTIAL_ENCRYPTION_KEY_VERSION') ?? '1';
    const parsedVersion = Number.parseInt(versionRaw, 10);
    if (!Number.isInteger(parsedVersion) || parsedVersion < 1) {
      throw new Error('CREDENTIAL_ENCRYPTION_KEY_VERSION must be a positive integer');
    }
    this.activeVersion = parsedVersion;

    const rawActiveKey = this.config.get<string>('CREDENTIAL_ENCRYPTION_KEY');
    const nodeEnv = this.config.get<string>('NODE_ENV') ?? 'development';

    if (rawActiveKey && rawActiveKey.trim().length > 0) {
      this.keys.set(this.activeVersion, this.parseKeyMaterial(rawActiveKey.trim()));
    } else if (nodeEnv === 'production') {
      throw new Error(
        'CREDENTIAL_ENCRYPTION_KEY is required in production (32-byte hex or base64 key)',
      );
    } else {
      // Non-production fallback derived from JWT_SECRET or static dev seed — never used in prod
      const seed =
        this.config.get<string>('JWT_SECRET') ?? 'stackpay-local-dev-encryption-seed';
      this.keys.set(
        this.activeVersion,
        crypto.createHash('sha256').update(seed).digest(),
      );
      this.logger.warn(
        'CREDENTIAL_ENCRYPTION_KEY not set — using derived local dev key (forbidden in production)',
      );
    }

    const rawPreviousKey = this.config.get<string>('CREDENTIAL_ENCRYPTION_KEY_PREVIOUS');
    if (rawPreviousKey && rawPreviousKey.trim().length > 0 && this.activeVersion > 1) {
      this.keys.set(
        this.activeVersion - 1,
        this.parseKeyMaterial(rawPreviousKey.trim()),
      );
    }
  }

  private parseKeyMaterial(raw: string): Buffer {
    // 64 hex chars = 32 bytes
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, 'hex');
    }

    // Standard base64 decoding to 32 bytes
    const base64Buf = Buffer.from(raw, 'base64');
    if (base64Buf.length === 32) {
      return base64Buf;
    }

    throw new Error(
      'CREDENTIAL_ENCRYPTION_KEY must decode to exactly 32 bytes (64 hex chars or 32-byte base64)',
    );
  }

  getActiveKeyVersion(): number {
    return this.activeVersion;
  }

  encrypt(plaintext: string): EncryptedPayload {
    const key = this.keys.get(this.activeVersion);
    if (!key) {
      throw new Error(`Encryption key version ${this.activeVersion} is not loaded`);
    }

    const iv = crypto.randomBytes(IV_LENGTH_BYTES);
    const cipher = crypto.createCipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });

    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    const envelope = `v${this.activeVersion}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;

    return {
      ciphertext: envelope,
      keyVersion: this.activeVersion,
    };
  }

  decrypt(envelope: string): string {
    const parts = envelope.split(':');
    if (parts.length !== 4 || !parts[0].startsWith('v')) {
      throw new Error('Invalid encrypted credential envelope format');
    }

    const version = Number.parseInt(parts[0].slice(1), 10);
    const key = this.keys.get(version);
    if (!key) {
      throw new Error(`Decryption key version v${version} is not configured`);
    }

    const iv = Buffer.from(parts[1], 'hex');
    const authTag = Buffer.from(parts[2], 'hex');
    const ciphertext = Buffer.from(parts[3], 'hex');

    if (iv.length !== IV_LENGTH_BYTES || authTag.length !== AUTH_TAG_LENGTH_BYTES) {
      throw new Error('Malformed IV or authentication tag in encrypted envelope');
    }

    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv, {
      authTagLength: AUTH_TAG_LENGTH_BYTES,
    });
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return decrypted.toString('utf8');
  }

  reEncrypt(envelope: string): EncryptedPayload {
    const plaintext = this.decrypt(envelope);
    return this.encrypt(plaintext);
  }

  maskSecretLast4(secret: string): string {
    const trimmed = secret.trim();
    if (trimmed.length <= 4) {
      return '****';
    }
    return trimmed.slice(-4);
  }
}
