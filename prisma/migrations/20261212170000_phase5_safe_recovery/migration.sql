-- Phase 5: Safe Manual Recovery (Additive, non-destructive migration)
-- Adds RecoveryAction audit & idempotency ledger for authorised, provider-verified
-- manual recovery webhook dispatches (strictly non-custodial).

-- CreateEnum
CREATE TYPE "RecoveryActionStatus" AS ENUM ('VERIFIED_READY', 'DISPATCHED', 'REJECTED', 'FAILED');

-- CreateTable: RecoveryAction
CREATE TABLE "RecoveryAction" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "incidentId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "initiatedByDeveloperId" TEXT NOT NULL,
    "webhookId" TEXT,
    "eventId" TEXT NOT NULL,
    "providerReference" TEXT NOT NULL,
    "providerVerifiedStatus" "PaymentProviderStatus",
    "providerVerifiedAmountMinor" BIGINT,
    "providerVerifiedCurrency" TEXT,
    "status" "RecoveryActionStatus" NOT NULL,
    "reason" TEXT NOT NULL,
    "rejectionReason" TEXT,
    "dispatchedToUrl" TEXT,
    "httpStatusCode" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "RecoveryAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecoveryAction_eventId_key" ON "RecoveryAction"("eventId");
CREATE INDEX "RecoveryAction_workspaceId_createdAt_idx" ON "RecoveryAction"("workspaceId", "createdAt");
CREATE INDEX "RecoveryAction_incidentId_createdAt_idx" ON "RecoveryAction"("incidentId", "createdAt");
CREATE INDEX "RecoveryAction_paymentId_status_idx" ON "RecoveryAction"("paymentId", "status");

-- AddForeignKey
ALTER TABLE "RecoveryAction" ADD CONSTRAINT "RecoveryAction_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecoveryAction" ADD CONSTRAINT "RecoveryAction_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES "Incident"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecoveryAction" ADD CONSTRAINT "RecoveryAction_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RecoveryAction" ADD CONSTRAINT "RecoveryAction_initiatedByDeveloperId_fkey" FOREIGN KEY ("initiatedByDeveloperId") REFERENCES "Developer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
