import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { CryptoService } from '../crypto.service';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('CryptoService (AES-256-GCM credential encryption)', () => {
  const keyHexV1 = crypto.randomBytes(32).toString('hex');
  const keyBase64V2 = crypto.randomBytes(32).toString('base64');

  it('should encrypt and decrypt round-trip with random IVs', () => {
    const service = new CryptoService(
      makeConfig({
        NODE_ENV: 'production',
        CREDENTIAL_ENCRYPTION_KEY: keyHexV1,
        CREDENTIAL_ENCRYPTION_KEY_VERSION: '1',
      }),
    );

    const secret = 'sk_test_paystack_readonly_99887766';
    const enc1 = service.encrypt(secret);
    const enc2 = service.encrypt(secret);

    expect(enc1.keyVersion).toBe(1);
    expect(enc1.ciphertext).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
    expect(enc1.ciphertext).not.toEqual(enc2.ciphertext); // unique random IV
    expect(enc1.ciphertext).not.toContain(secret);

    expect(service.decrypt(enc1.ciphertext)).toBe(secret);
    expect(service.decrypt(enc2.ciphertext)).toBe(secret);
  });

  it('should reject tampered ciphertext or auth tag', () => {
    const service = new CryptoService(
      makeConfig({
        NODE_ENV: 'production',
        CREDENTIAL_ENCRYPTION_KEY: keyHexV1,
      }),
    );

    const { ciphertext } = service.encrypt('sk_live_top_secret');
    const parts = ciphertext.split(':');
    const tamperedData =
      parts[3].slice(0, -2) + (parts[3].endsWith('00') ? 'ff' : '00');
    const tampered = `${parts[0]}:${parts[1]}:${parts[2]}:${tamperedData}`;

    expect(() => service.decrypt(tampered)).toThrow();
  });

  it('should support zero-downtime key rotation and reEncrypt', () => {
    const serviceV1 = new CryptoService(
      makeConfig({
        NODE_ENV: 'production',
        CREDENTIAL_ENCRYPTION_KEY: keyHexV1,
        CREDENTIAL_ENCRYPTION_KEY_VERSION: '1',
      }),
    );

    const v1Encrypted = serviceV1.encrypt('sk_live_customer_key_4321');

    const serviceV2 = new CryptoService(
      makeConfig({
        NODE_ENV: 'production',
        CREDENTIAL_ENCRYPTION_KEY: keyBase64V2,
        CREDENTIAL_ENCRYPTION_KEY_VERSION: '2',
        CREDENTIAL_ENCRYPTION_KEY_PREVIOUS: keyHexV1,
      }),
    );

    expect(serviceV2.decrypt(v1Encrypted.ciphertext)).toBe('sk_live_customer_key_4321');

    const rotated = serviceV2.reEncrypt(v1Encrypted.ciphertext);
    expect(rotated.keyVersion).toBe(2);
    expect(rotated.ciphertext.startsWith('v2:')).toBe(true);
    expect(serviceV2.decrypt(rotated.ciphertext)).toBe('sk_live_customer_key_4321');
  });

  it('should throw in production if CREDENTIAL_ENCRYPTION_KEY is missing', () => {
    expect(
      () => new CryptoService(makeConfig({ NODE_ENV: 'production' })),
    ).toThrow('CREDENTIAL_ENCRYPTION_KEY is required in production');
  });

  it('should throw if CREDENTIAL_ENCRYPTION_KEY has invalid byte length', () => {
    expect(
      () =>
        new CryptoService(
          makeConfig({
            NODE_ENV: 'production',
            CREDENTIAL_ENCRYPTION_KEY: 'too-short',
          }),
        ),
    ).toThrow('exactly 32 bytes');
  });

  it('should safely mask secret to last 4 characters', () => {
    const service = new CryptoService(
      makeConfig({ NODE_ENV: 'test', CREDENTIAL_ENCRYPTION_KEY: keyHexV1 }),
    );
    expect(service.maskSecretLast4('sk_test_1234567890abcd')).toBe('abcd');
    expect(service.maskSecretLast4('abc')).toBe('****');
  });
});
