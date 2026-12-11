-- Phase 2: Paystack Integration & Ingestion (Additive, non-destructive migration)
-- Adds ProviderConnection, Payment (BigInt minor units), ProviderEvent (idempotent),
-- and PaymentTimelineEvent (ordered observations with dedupKey).

-- CreateEnum
CREATE TYPE "PaymentProviderType" AS ENUM ('PAYSTACK', 'FLUTTERWAVE');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('ACTIVE', 'DEGRADED', 'INVALID_CREDENTIALS', 'DISABLED');

-- CreateEnum
CREATE TYPE "PaymentProviderStatus" AS ENUM ('INITIALIZED', 'PENDING', 'SUCCEEDED', 'FAILED', 'REVERSED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "ApplicationFulfilmentStatus" AS ENUM ('UNKNOWN', 'EXPECTED', 'PENDING', 'FULFILLED', 'FAILED');

-- CreateEnum
CREATE TYPE "IngestionSource" AS ENUM ('POLL', 'WEBHOOK');

-- CreateEnum
CREATE TYPE "TimelineSource" AS ENUM ('PROVIDER_POLL', 'PROVIDER_WEBHOOK', 'MERCHANT_API', 'RECONCILIATION_ENGINE', 'USER_ACTION');

-- CreateTable: ProviderConnection
CREATE TABLE "ProviderConnection" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "provider" "PaymentProviderType" NOT NULL DEFAULT 'PAYSTACK',
    "environment" "KeyEnvironment" NOT NULL DEFAULT 'TEST',
    "label" TEXT NOT NULL,
    "status" "ConnectionStatus" NOT NULL DEFAULT 'ACTIVE',
    "encryptedSecret" TEXT NOT NULL,
    "encryptionKeyVersion" INTEGER NOT NULL DEFAULT 1,
    "secretLast4" TEXT NOT NULL,
    "webhookSecretEncrypted" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "lastSyncCursor" TEXT,
    "lastErrorCode" TEXT,
    "lastErrorMessage" TEXT,
    "healthCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProviderConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable: Payment
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "providerConnectionId" TEXT NOT NULL,
    "provider" "PaymentProviderType" NOT NULL,
    "environment" "KeyEnvironment" NOT NULL,
    "providerReference" TEXT NOT NULL,
    "providerTransactionId" TEXT,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "providerStatus" "PaymentProviderStatus" NOT NULL DEFAULT 'PENDING',
    "applicationStatus" "ApplicationFulfilmentStatus" NOT NULL DEFAULT 'UNKNOWN',
    "customerEmailMasked" TEXT,
    "channel" TEXT,
    "paidAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastProviderCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable: ProviderEvent
CREATE TABLE "ProviderEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "providerConnectionId" TEXT NOT NULL,
    "paymentId" TEXT,
    "provider" "PaymentProviderType" NOT NULL,
    "source" "IngestionSource" NOT NULL,
    "providerEventType" TEXT NOT NULL,
    "providerEventId" TEXT,
    "providerReference" TEXT,
    "payloadHash" TEXT NOT NULL,
    "rawPayload" JSONB NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "ProviderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable: PaymentTimelineEvent
CREATE TABLE "PaymentTimelineEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "source" "TimelineSource" NOT NULL,
    "eventType" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "evidence" JSONB,
    "dedupKey" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentTimelineEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProviderConnection_workspaceId_provider_environment_label_key" ON "ProviderConnection"("workspaceId", "provider", "environment", "label");
CREATE INDEX "ProviderConnection_workspaceId_status_idx" ON "ProviderConnection"("workspaceId", "status");
CREATE INDEX "ProviderConnection_provider_status_idx" ON "ProviderConnection"("provider", "status");

CREATE UNIQUE INDEX "Payment_workspaceId_provider_environment_providerReference_key" ON "Payment"("workspaceId", "provider", "environment", "providerReference");
CREATE INDEX "Payment_workspaceId_createdAt_id_idx" ON "Payment"("workspaceId", "createdAt", "id");
CREATE INDEX "Payment_workspaceId_providerStatus_applicationStatus_idx" ON "Payment"("workspaceId", "providerStatus", "applicationStatus");
CREATE INDEX "Payment_providerConnectionId_createdAt_idx" ON "Payment"("providerConnectionId", "createdAt");

CREATE UNIQUE INDEX "ProviderEvent_workspaceId_providerConnectionId_payloadHash_key" ON "ProviderEvent"("workspaceId", "providerConnectionId", "payloadHash");
CREATE INDEX "ProviderEvent_workspaceId_providerReference_idx" ON "ProviderEvent"("workspaceId", "providerReference");
CREATE INDEX "ProviderEvent_paymentId_receivedAt_idx" ON "ProviderEvent"("paymentId", "receivedAt");

CREATE UNIQUE INDEX "PaymentTimelineEvent_paymentId_dedupKey_key" ON "PaymentTimelineEvent"("paymentId", "dedupKey");
CREATE INDEX "PaymentTimelineEvent_workspaceId_paymentId_occurredAt_idx" ON "PaymentTimelineEvent"("workspaceId", "paymentId", "occurredAt");

-- AddForeignKey
ALTER TABLE "ProviderConnection" ADD CONSTRAINT "ProviderConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProviderEvent" ADD CONSTRAINT "ProviderEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderEvent" ADD CONSTRAINT "ProviderEvent_providerConnectionId_fkey" FOREIGN KEY ("providerConnectionId") REFERENCES "ProviderConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderEvent" ADD CONSTRAINT "ProviderEvent_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentTimelineEvent" ADD CONSTRAINT "PaymentTimelineEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentTimelineEvent" ADD CONSTRAINT "PaymentTimelineEvent_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
