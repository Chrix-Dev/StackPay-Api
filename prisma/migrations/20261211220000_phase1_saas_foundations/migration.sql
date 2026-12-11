-- Phase 1: SaaS Foundations (Additive, non-destructive migration)
-- Preserves all existing tables and data while introducing Workspaces, Memberships,
-- hashed auth/reset tokens, session tracking, O(1) API key prefixes, and tenant indexes.

-- CreateEnum
CREATE TYPE "WorkspaceRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "WorkspacePlan" AS ENUM ('FREE', 'STARTER', 'GROWTH');

-- CreateTable
CREATE TABLE "Workspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "plan" "WorkspacePlan" NOT NULL DEFAULT 'FREE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceMember" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "developerId" TEXT NOT NULL,
    "role" "WorkspaceRole" NOT NULL DEFAULT 'MEMBER',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceMember_pkey" PRIMARY KEY ("id")
);

-- AlterTable: Developer (additive hashed verification & password reset columns)
ALTER TABLE "Developer"
    ADD COLUMN "verifyTokenHash" TEXT,
    ADD COLUMN "verifyTokenExpiresAt" TIMESTAMP(3),
    ADD COLUMN "passwordResetTokenHash" TEXT,
    ADD COLUMN "passwordResetExpiresAt" TIMESTAMP(3);

-- AlterTable: ApiKey (workspace scoping, O(1) prefix lookup, scopes, usage metadata)
ALTER TABLE "ApiKey"
    ADD COLUMN "keyPrefix" TEXT,
    ADD COLUMN "scopes" TEXT[] DEFAULT ARRAY['outcomes:write', 'payments:read']::TEXT[],
    ADD COLUMN "lastUsedAt" TIMESTAMP(3),
    ADD COLUMN "revokedAt" TIMESTAMP(3),
    ADD COLUMN "workspaceId" TEXT;

-- AlterTable: RequestLog
ALTER TABLE "RequestLog"
    ADD COLUMN "workspaceId" TEXT;

-- AlterTable: Webhook
ALTER TABLE "Webhook"
    ADD COLUMN "workspaceId" TEXT;

-- AlterTable: AuditLog
ALTER TABLE "AuditLog"
    ADD COLUMN "resourceType" TEXT,
    ADD COLUMN "resourceId" TEXT,
    ADD COLUMN "ipAddress" TEXT,
    ADD COLUMN "workspaceId" TEXT;

-- AlterTable: RefreshToken
ALTER TABLE "RefreshToken"
    ADD COLUMN "familyId" TEXT NOT NULL DEFAULT gen_random_uuid()::text,
    ADD COLUMN "userAgent" TEXT,
    ADD COLUMN "ipAddress" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Workspace_slug_key" ON "Workspace"("slug");
CREATE UNIQUE INDEX "WorkspaceMember_workspaceId_developerId_key" ON "WorkspaceMember"("workspaceId", "developerId");
CREATE INDEX "WorkspaceMember_developerId_idx" ON "WorkspaceMember"("developerId");

CREATE INDEX "Developer_verifyTokenHash_idx" ON "Developer"("verifyTokenHash");
CREATE INDEX "Developer_passwordResetTokenHash_idx" ON "Developer"("passwordResetTokenHash");

CREATE INDEX "ApiKey_workspaceId_isActive_idx" ON "ApiKey"("workspaceId", "isActive");
CREATE INDEX "ApiKey_keyPrefix_idx" ON "ApiKey"("keyPrefix");

CREATE INDEX "RequestLog_workspaceId_createdAt_idx" ON "RequestLog"("workspaceId", "createdAt");
CREATE INDEX "RequestLog_developerId_createdAt_idx" ON "RequestLog"("developerId", "createdAt");
CREATE INDEX "RequestLog_apiKeyId_createdAt_idx" ON "RequestLog"("apiKeyId", "createdAt");

CREATE INDEX "Webhook_workspaceId_isActive_idx" ON "Webhook"("workspaceId", "isActive");
CREATE INDEX "WebhookDelivery_webhookId_createdAt_idx" ON "WebhookDelivery"("webhookId", "createdAt");

CREATE INDEX "WalletTransaction_walletId_createdAt_idx" ON "WalletTransaction"("walletId", "createdAt");

CREATE INDEX "AuditLog_workspaceId_createdAt_idx" ON "AuditLog"("workspaceId", "createdAt");
CREATE INDEX "AuditLog_developerId_createdAt_idx" ON "AuditLog"("developerId", "createdAt");

CREATE INDEX "RefreshToken_developerId_revoked_idx" ON "RefreshToken"("developerId", "revoked");
CREATE INDEX "RefreshToken_familyId_idx" ON "RefreshToken"("familyId");

-- AddForeignKey
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_developerId_fkey" FOREIGN KEY ("developerId") REFERENCES "Developer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "RequestLog" ADD CONSTRAINT "RequestLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Webhook" ADD CONSTRAINT "Webhook_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Safe idempotent backfill: create a default personal Workspace for any existing Developer
-- and associate their existing ApiKey, Webhook, AuditLog, and RequestLog records.
DO $$
DECLARE
    dev RECORD;
    ws_id TEXT;
    ws_slug TEXT;
BEGIN
    FOR dev IN
        SELECT d."id", d."firstName", d."lastName"
        FROM "Developer" d
        WHERE NOT EXISTS (
            SELECT 1 FROM "WorkspaceMember" wm WHERE wm."developerId" = d."id"
        )
    LOOP
        ws_id := gen_random_uuid()::text;
        ws_slug := 'ws-' || substr(replace(dev."id", '-', ''), 1, 12);

        INSERT INTO "Workspace" ("id", "name", "slug", "plan", "createdAt", "updatedAt")
        VALUES (
            ws_id,
            trim(coalesce(dev."firstName", 'Personal') || '''s Workspace'),
            ws_slug,
            'FREE',
            NOW(),
            NOW()
        );

        INSERT INTO "WorkspaceMember" ("id", "workspaceId", "developerId", "role", "createdAt", "updatedAt")
        VALUES (gen_random_uuid()::text, ws_id, dev."id", 'OWNER', NOW(), NOW());

        UPDATE "ApiKey" SET "workspaceId" = ws_id WHERE "developerId" = dev."id" AND "workspaceId" IS NULL;
        UPDATE "Webhook" SET "workspaceId" = ws_id WHERE "developerId" = dev."id" AND "workspaceId" IS NULL;
        UPDATE "AuditLog" SET "workspaceId" = ws_id WHERE "developerId" = dev."id" AND "workspaceId" IS NULL;
        UPDATE "RequestLog" SET "workspaceId" = ws_id WHERE "developerId" = dev."id" AND "workspaceId" IS NULL;
    END LOOP;
END $$;
