-- Phase 3: Reliability Engine (Additive, non-destructive migration)
-- Adds ExpectedPayment, PaymentOutcome, and Incident with a PostgreSQL partial unique index
-- preventing duplicate open/investigating/snoozed incidents per (workspaceId, providerReference, type).

-- CreateEnum
CREATE TYPE "OutcomeStatus" AS ENUM ('FULFILLED', 'FAILED', 'PENDING', 'NOT_FOUND');

-- CreateEnum
CREATE TYPE "IncidentType" AS ENUM (
    'PAID_NOT_FULFILLED',
    'FULFILLED_NOT_PAID',
    'AMOUNT_MISMATCH',
    'CURRENCY_MISMATCH',
    'STUCK_PENDING',
    'EXPECTED_NOT_OBSERVED',
    'MISSING_PROVIDER_EVENT'
);

-- CreateEnum
CREATE TYPE "IncidentSeverity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "IncidentStatus" AS ENUM ('OPEN', 'INVESTIGATING', 'SNOOZED', 'RESOLVED');

-- CreateTable: ExpectedPayment
CREATE TABLE "ExpectedPayment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "paymentId" TEXT,
    "provider" "PaymentProviderType" NOT NULL DEFAULT 'PAYSTACK',
    "environment" "KeyEnvironment" NOT NULL DEFAULT 'TEST',
    "providerReference" TEXT NOT NULL,
    "expectedAmountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "customerEmailMasked" TEXT,
    "metadata" JSONB,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExpectedPayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable: PaymentOutcome
CREATE TABLE "PaymentOutcome" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "paymentId" TEXT,
    "provider" "PaymentProviderType" NOT NULL DEFAULT 'PAYSTACK',
    "environment" "KeyEnvironment" NOT NULL DEFAULT 'TEST',
    "providerReference" TEXT NOT NULL,
    "status" "OutcomeStatus" NOT NULL,
    "fulfilledAmountMinor" BIGINT,
    "currency" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "failureReason" TEXT,
    "metadata" JSONB,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentOutcome_pkey" PRIMARY KEY ("id")
);

-- CreateTable: Incident
CREATE TABLE "Incident" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "paymentId" TEXT,
    "expectedPaymentId" TEXT,
    "providerReference" TEXT NOT NULL,
    "type" "IncidentType" NOT NULL,
    "severity" "IncidentSeverity" NOT NULL,
    "status" "IncidentStatus" NOT NULL DEFAULT 'OPEN',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "assignedToDeveloperId" TEXT,
    "snoozedUntil" TIMESTAMP(3),
    "resolvedByDeveloperId" TEXT,
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "Incident_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExpectedPayment_workspaceId_provider_environment_providerReference_key"
    ON "ExpectedPayment"("workspaceId", "provider", "environment", "providerReference");
CREATE INDEX "ExpectedPayment_workspaceId_createdAt_idx" ON "ExpectedPayment"("workspaceId", "createdAt");
CREATE INDEX "ExpectedPayment_expiresAt_idx" ON "ExpectedPayment"("expiresAt");

CREATE UNIQUE INDEX "PaymentOutcome_workspaceId_idempotencyKey_key" ON "PaymentOutcome"("workspaceId", "idempotencyKey");
CREATE INDEX "PaymentOutcome_workspaceId_providerReference_occurredAt_idx" ON "PaymentOutcome"("workspaceId", "providerReference", "occurredAt");
CREATE INDEX "PaymentOutcome_paymentId_occurredAt_idx" ON "PaymentOutcome"("paymentId", "occurredAt");

CREATE INDEX "Incident_workspaceId_createdAt_id_idx" ON "Incident"("workspaceId", "createdAt", "id");
CREATE INDEX "Incident_workspaceId_status_severity_idx" ON "Incident"("workspaceId", "status", "severity");
CREATE INDEX "Incident_workspaceId_providerReference_type_idx" ON "Incident"("workspaceId", "providerReference", "type");
CREATE INDEX "Incident_paymentId_idx" ON "Incident"("paymentId");
CREATE INDEX "Incident_status_snoozedUntil_idx" ON "Incident"("status", "snoozedUntil");

-- Database-level duplicate prevention for active incidents
CREATE UNIQUE INDEX "Incident_open_dedup_idx"
    ON "Incident"("workspaceId", "providerReference", "type")
    WHERE "status" IN ('OPEN', 'INVESTIGATING', 'SNOOZED');

-- AddForeignKey
ALTER TABLE "ExpectedPayment" ADD CONSTRAINT "ExpectedPayment_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ExpectedPayment" ADD CONSTRAINT "ExpectedPayment_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentOutcome" ADD CONSTRAINT "PaymentOutcome_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentOutcome" ADD CONSTRAINT "PaymentOutcome_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Incident" ADD CONSTRAINT "Incident_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_expectedPaymentId_fkey" FOREIGN KEY ("expectedPaymentId") REFERENCES "ExpectedPayment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_assignedToDeveloperId_fkey" FOREIGN KEY ("assignedToDeveloperId") REFERENCES "Developer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Incident" ADD CONSTRAINT "Incident_resolvedByDeveloperId_fkey" FOREIGN KEY ("resolvedByDeveloperId") REFERENCES "Developer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
