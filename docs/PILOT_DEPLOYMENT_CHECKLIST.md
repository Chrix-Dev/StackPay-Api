# StackPay Pilot Deployment Checklist

Complete every item below before enabling or triggering a production deployment.

## 1. Secrets & Environment Variables (API + Worker Services)

Generate strong, unique production secrets (never reuse dev/CI values):

- `NODE_ENV=production`
- `JWT_SECRET`: random 32+ byte secret (`openssl rand -hex 32`)
- `CREDENTIAL_ENCRYPTION_KEY`: random 32-byte hex key (`openssl rand -hex 32`)
- `CREDENTIAL_ENCRYPTION_KEY_VERSION=1`
- `DATABASE_URL`: production PostgreSQL connection string (SSL enabled)
- `REDIS_URL`: production Redis TLS URL (`rediss://...`)
- `CORS_ORIGINS`: exact production dashboard origin (e.g., `https://app.stackpay.dev`) — never `*`
- `APP_URL`: public dashboard URL (e.g., `https://app.stackpay.dev`)
- `API_PUBLIC_URL`: public API URL (e.g., `https://api.stackpay.dev`)
- `RESEND_API_KEY` & `EMAIL_FROM`: verified transactional email domain
- `ENABLE_SWAGGER=false`
- `ENABLE_LEGACY_MODULES=false`
- `ENABLE_LEGACY_PAYMENTS_PROXY=false`
- **Remove deprecated platform keys:** Leave `PAYSTACK_SECRET_KEY` and `FLUTTERWAVE_SECRET_KEY` unset in production.

## 2. Database Backup & Migration

1. Take a verified snapshot/backup of production PostgreSQL (Supabase/RDS/Render).
2. Run `npx prisma migrate deploy` once against production and verify exit code `0`.
3. Verify existing rows (if any) were cleanly backfilled with a personal `Workspace` and `WorkspaceMember`.

## 3. Process Topology

- **API Service:** `node dist/main` (`ENABLE_POLLING_SCHEDULER=false`). Configure health check on `GET /ready`.
- **Worker Service:** `node dist/worker` (`ENABLE_POLLING_SCHEDULER=true`, `POLL_INTERVAL_SECONDS=60`). Uses the same Docker image and env vars.
- **Web Dashboard (`web/`):** Build with `npm install && npm run build` (`VITE_API_BASE_URL=https://api.stackpay.dev`) and deploy `web/dist` to Render Static Site / Cloudflare Pages / Vercel with SPA fallback rewrite (`/* -> /index.html`).

## 4. Post-Deploy Smoke Verification

1. `GET /health` returns `200 { status: "ok" }` and `GET /ready` returns `200 { status: "ready", checks: { database: "ok", redis: "ok" } }`.
2. Verify `/docs`, `/api/v1/wallet/me`, `/api/v1/identity/bvn/verify`, `/api/v1/payments/verify/test` all return `404`.
3. Register a pilot user → verify real email arrives (and `verifyToken` is NOT in HTTP response) → connect a Paystack **TEST** key → run health check & sync → trigger test alert email.
