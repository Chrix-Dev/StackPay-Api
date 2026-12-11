import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service';
import { LoggingInterceptor } from './logging.interceptor';
import { AuditLogService } from './audit-log.service';
import { CryptoService } from './crypto.service';
import { EmailService } from './email.service';
import { CombinedAuthGuard } from './guards/combined-auth.guard';
import { LegacyModuleGuard } from './guards/legacy-module.guard';
import { KeysModule } from '../keys/keys.module';

@Global()
@Module({
  imports: [KeysModule],
  providers: [
    RedisService,
    LoggingInterceptor,
    AuditLogService,
    CryptoService,
    EmailService,
    CombinedAuthGuard,
    LegacyModuleGuard,
  ],
  exports: [
    RedisService,
    LoggingInterceptor,
    AuditLogService,
    CryptoService,
    EmailService,
    CombinedAuthGuard,
    LegacyModuleGuard,
  ],
})
export class CommonModule {}