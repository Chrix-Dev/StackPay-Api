import { NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { LegacyPaymentsProxyGuard } from '../guards/legacy-payments-proxy.guard';
import { LegacyModuleGuard } from '../../common/guards/legacy-module.guard';
import { UpgradePlanDto } from '../../admin/dto/upgrade-plan.dto';
import { validateEnv } from '../../common/env.validation';

describe('Phase 0 containment guards, DTOs, and env validation', () => {
  const prevLegacyModules = process.env.ENABLE_LEGACY_MODULES;
  const prevLegacyProxy = process.env.ENABLE_LEGACY_PAYMENTS_PROXY;

  afterEach(() => {
    process.env.ENABLE_LEGACY_MODULES = prevLegacyModules;
    process.env.ENABLE_LEGACY_PAYMENTS_PROXY = prevLegacyProxy;
  });

  it('LegacyPaymentsProxyGuard should block by default (404)', () => {
    delete process.env.ENABLE_LEGACY_PAYMENTS_PROXY;
    const guard = new LegacyPaymentsProxyGuard();
    expect(() => guard.canActivate()).toThrow(NotFoundException);
  });

  it('LegacyPaymentsProxyGuard should allow only when ENABLE_LEGACY_PAYMENTS_PROXY=true', () => {
    process.env.ENABLE_LEGACY_PAYMENTS_PROXY = 'true';
    const guard = new LegacyPaymentsProxyGuard();
    expect(guard.canActivate()).toBe(true);
  });

  it('LegacyModuleGuard should block by default (404)', () => {
    delete process.env.ENABLE_LEGACY_MODULES;
    const guard = new LegacyModuleGuard();
    expect(() => guard.canActivate()).toThrow(NotFoundException);
  });

  it('LegacyModuleGuard should allow only when ENABLE_LEGACY_MODULES=true', () => {
    process.env.ENABLE_LEGACY_MODULES = 'true';
    const guard = new LegacyModuleGuard();
    expect(guard.canActivate()).toBe(true);
  });

  it('UpgradePlanDto should accept valid Plan enum and reject arbitrary strings', async () => {
    const validDto = plainToInstance(UpgradePlanDto, { plan: 'PRO' });
    expect(await validate(validDto)).toHaveLength(0);

    const invalidDto = plainToInstance(UpgradePlanDto, { plan: 'ENTERPRISE_HACK' });
    expect((await validate(invalidDto)).length).toBeGreaterThan(0);
  });

  it('validateEnv should enforce JWT_SECRET and CREDENTIAL_ENCRYPTION_KEY in production', () => {
    expect(() => validateEnv({ NODE_ENV: 'development' })).toThrow('JWT_SECRET');
    expect(() =>
      validateEnv({ NODE_ENV: 'production', JWT_SECRET: 'short-secret' }),
    ).toThrow('at least 32 characters');
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'a-very-strong-production-secret-key-32-plus-chars',
      }),
    ).toThrow('CREDENTIAL_ENCRYPTION_KEY');
    expect(
      validateEnv({
        NODE_ENV: 'production',
        JWT_SECRET: 'a-very-strong-production-secret-key-32-plus-chars',
        CREDENTIAL_ENCRYPTION_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      }),
    ).toBeDefined();
  });
});
