# StackPay — Payment Reliability & Operations Platform

StackPay is a multi-tenant B2B SaaS platform that helps businesses detect, investigate, and safely resolve payment fulfilment discrepancies—especially when a customer successfully pays via Paystack but the merchant's application fails to deliver the purchased product or service.

## Core Principles

- **Three-way truth comparison:** Compares (1) Paystack's authoritative transaction state, (2) received provider events, and (3) what the merchant's application reported after payment.
- **Strictly non-custodial:** StackPay never holds balances, moves money, issues refunds, or mutates merchant databases.
- **Out of the critical checkout path:** If StackPay is ever unavailable, merchant checkouts and Paystack processing continue uninterrupted.
- **Multi-tenant by design:** Every resource (`ProviderConnection`, `Payment`, `ProviderEvent`, `PaymentOutcome`, `Incident`, `ApiKey`, `Webhook`, `NotificationDelivery`, `RecoveryAction`, `AuditLog`) is strictly isolated by verified `workspaceId`.

---

## Architecture

- **Backend API (`src/main.ts`):** NestJS 11, TypeScript, PostgreSQL (Prisma 5), Redis (`ioredis`), Bull 4, Pino structured logging, Helmet, strict CORS, raw-body HMAC verification.
- **Background Worker (`src/worker.ts`):** Shares the same codebase/Docker image; runs scheduled read-only Paystack polling (with Redis distributed locks), reconciliation sweeps, email alerts, and webhook retries.
- **Frontend Dashboard (`web/`):** Vite + React 19 + TypeScript + Tailwind CSS + TanStack Query.

### Modules

| Module | Purpose |
|---|---|
| `auth` | Registration with auto-workspace, SHA-256 expiring email verification & password reset, JWT (15m) + atomic refresh-token rotation with reuse detection, session revocation. |
| `workspaces` | Multi-tenant workspaces, `OWNER`/`ADMIN`/`MEMBER` RBAC, `WorkspaceGuard` enforcing verified membership on every request. |
| `keys` | O(1) indexed `keyPrefix` + bcrypt workspace API keys (`sk_test_`/`sk_live_`), scopes, UTC monthly quotas. |
| `provider-connections` | Per-workspace Paystack `TEST`/`LIVE` connections, AES-256-GCM versioned credential encryption with key rotation, read-only verification, health checks. |
| `ingestion` | Read-only Paystack polling worker, optional per-connection raw-body webhook ingestion, `ProviderEvent` deduplication, normalized `Payment` records (`BigInt` minor units) & timelines. |
| `outcomes` | Merchant outcome reporting (`POST /api/v1/outcomes`, idempotent) & expected payment registration (`POST /api/v1/expected-payments`), supporting out-of-order arrival. |
| `reconciliation` | Pure deterministic discrepancy engine (`PAID_NOT_FULFILLED`, `FULFILLED_NOT_PAID`, `AMOUNT_MISMATCH`, `CURRENCY_MISMATCH`, `STUCK_PENDING`, `EXPECTED_NOT_OBSERVED`, `MISSING_PROVIDER_EVENT`) with grace windows. |
| `incidents` | Deduplicated incident lifecycle (`OPEN`, `INVESTIGATING`, `SNOOZED`, `RESOLVED`) backed by PostgreSQL partial unique index `Incident_open_dedup_idx`. |
| `notifications` | Deduplicated email alerting (Resend adapter + dev log fallback), severity/type filters, snooze suppression, Bull retries. |
| `recovery` | Manual, authorised 5-gate safe recovery (live Paystack re-verification, ownership check, duplicate-fulfilment prevention, SSRF-safe signed webhook with stable `eventId`, immutable audit log). |
| `health` | `GET /health` (liveness) and `GET /ready` (PostgreSQL + Redis readiness). |

*(Legacy portfolio modules `wallet`, `identity`, `messaging`, and platform-key `payments/initialize` + `payments/verify` are disabled by default via `ENABLE_LEGACY_MODULES=false` and `ENABLE_LEGACY_PAYMENTS_PROXY=false` while preserving existing database tables.)*

---

## Local Development

### 1. Prerequisites
- Node.js 20+
- PostgreSQL 16 & Redis 7 (via `docker compose up -d postgres redis` or local instances)

### 2. Configure Environment
Copy `.env.example` to `.env` and fill in local values (never commit `.env` or production keys):

```bash
cp .env.example .env
```

### 3. Run Migrations & Start Backend API + Worker

```bash
npm install
npx prisma generate
npx prisma migrate deploy

# Terminal 1 — API server (http://localhost:3000)
npm run start:dev

# Terminal 2 — Background worker (polling, reconciliation, email alerts)
npm run build && npm run start:worker
```

### 4. Start the React SaaS Dashboard (`web/`)

```bash
cd web
npm install
npm run dev
# Opens on http://localhost:5173 (proxies /api -> http://localhost:3000)
```

---

## Testing

```bash
# Unit & security tests
npm run test

# Real PostgreSQL + Redis E2E tests (requires local test DATABASE_URL & REDIS_URL)
npm run test:e2e

# Backend production build
npm run build

# Frontend typecheck & production build
cd web && npm run build
```

---

## Documentation

- [Merchant Integration Guide](docs/INTEGRATION_GUIDE.md) — Reporting outcomes, expected payments, and verifying signed recovery webhooks.
- [Pilot Deployment Checklist](docs/PILOT_DEPLOYMENT_CHECKLIST.md) — Production security, migrations, Render + Static Site checklist.
