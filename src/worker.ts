import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module';

/**
 * Dedicated background worker entrypoint for scheduled Paystack polling,
 * Bull queue processing (ingestion, webhooks), and future reconciliation/alerts.
 * Shares the same codebase and Docker image as the API process.
 */
async function bootstrapWorker() {
  process.env.ENABLE_POLLING_SCHEDULER =
    process.env.ENABLE_POLLING_SCHEDULER ?? 'true';

  const app = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });

  const logger = app.get(Logger);
  app.useLogger(logger);

  logger.log('StackPay background worker started');

  const shutdown = async (signal: string) => {
    logger.log(`Received ${signal} — shutting down StackPay worker gracefully`);
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

void bootstrapWorker();
