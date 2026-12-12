import { Module } from '@nestjs/common';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import { BullModule } from '@nestjs/bull';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { KeysModule } from './keys/keys.module';
import { PaymentsModule } from './payments/payments.module';
import { CommonModule } from './common/common.module';
import { MessagingModule } from './messaging/messaging.module';
import { IdentityModule } from './identity/identity.module';
import { WebhooksModule } from './webhooks/webhooks.module';
import { WalletModule } from './wallet/wallet.module';
import { DashboardModule } from './dashboard/dashboard.module';
import { AdminModule } from './admin/admin.module';
import { WorkspacesModule } from './workspaces/workspaces.module';
import { ProviderConnectionsModule } from './provider-connections/provider-connections.module';
import { IngestionModule } from './ingestion/ingestion.module';
import { IncidentsModule } from './incidents/incidents.module';
import { ReconciliationModule } from './reconciliation/reconciliation.module';
import { OutcomesModule } from './outcomes/outcomes.module';
import { NotificationsModule } from './notifications/notifications.module';
import { RecoveryModule } from './recovery/recovery.module';
import { HealthModule } from './health/health.module';
import { validateEnv } from './common/env.validation';

const legacyModules =
  process.env.ENABLE_LEGACY_MODULES === 'true'
    ? [MessagingModule, IdentityModule, WalletModule]
    : [];

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    LoggerModule.forRoot({
      pinoHttp: {
        transport:
          process.env.NODE_ENV !== 'production'
            ? { target: 'pino-pretty', options: { colorize: true, singleLine: true } }
            : undefined,
        level: process.env.NODE_ENV !== 'production' ? 'debug' : 'info',
        autoLogging: true,
        serializers: {
          req(req) {
            return {
              method: req.method,
              url: req.url,
            };
          },
        },
      },
    }),
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60000, limit: 100 }]),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        redis: config.get<string>('REDIS_URL') ?? 'redis://localhost:6379',
      }),
    }),
    CommonModule,
    PrismaModule,
    HealthModule,
    WorkspacesModule,
    AuthModule,
    KeysModule,
    ProviderConnectionsModule,
    NotificationsModule,
    IncidentsModule,
    RecoveryModule,
    ReconciliationModule,
    OutcomesModule,
    IngestionModule,
    PaymentsModule,
    WebhooksModule,
    DashboardModule,
    AdminModule,
    ...legacyModules,
  ],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}