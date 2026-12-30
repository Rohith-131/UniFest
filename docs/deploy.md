# Deployment Guide — Render (Free Web Service) + Neon PostgreSQL

This guide deploys the Campus Fest Management Platform as a **single-origin modular monolith** (Express serving both `/api` and the built React SPA) on **Render Free** backed by **Neon PostgreSQL** with two separate databases (`fest` and `prooflab`). No `.env` file is needed in production; all configuration comes from platform environment variables.

---

## Step 1: Create Neon PostgreSQL Databases (`fest` and `prooflab`)

1. Sign in to [Neon Console](https://console.neon.tech/) and click **New Project**.
   - Name: `campus-fest`
   - PostgreSQL version: `17`
   - Region: choose the region closest to your Render service (e.g., `AWS Singapore` or `AWS Oregon`).
   - Initial database name: `fest`
2. Open the **SQL Editor** (or **Databases** tab) in your new Neon project and create the second database for Proof Lab:
   ```sql
   CREATE DATABASE prooflab;
   ```
3. Open **Connection Details** and copy **four** connection strings (both have `?sslmode=require`):
   - **Pooled** connection string for `fest` (hostname contains `-pooler`) -> goes into `DATABASE_URL`
   - **Direct (unpooled)** connection string for `fest` (no `-pooler`) -> goes into `DIRECT_DATABASE_URL`
   - **Pooled** connection string for `prooflab` (hostname contains `-pooler`) -> goes into `PROOF_DATABASE_URL`
   - **Direct (unpooled)** connection string for `prooflab` (no `-pooler`) -> goes into `PROOF_DIRECT_DATABASE_URL`

> **Why both pooled and direct URLs?** Neon's PgBouncer pooler (`-pooler`) handles high concurrency and small connection limits at runtime (`pgbouncer=true` and `connect_timeout=30` are automatically appended by `apps/api/src/db/prisma.ts`), while Prisma DDL migrations (`migrate deploy`) require direct non-pooled connections (`DIRECT_DATABASE_URL` / `PROOF_DIRECT_DATABASE_URL`).

---

## Step 2: Generate Fresh Production Secrets & Ed25519 Keys Locally

Run this one-liner locally on your machine to generate brand-new production values (never reuse local dev secrets and never commit them):

```bash
node -e "
const crypto = require('node:crypto');
const pay = crypto.randomBytes(32).toString('hex');
const receipt = crypto.randomBytes(32).toString('hex');
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const esc = (s) => s.trim().replace(/\r?\n/g, '\\\\n');
console.log('PAY_SECRET=' + pay);
console.log('RECEIPT_SECRET=' + receipt);
console.log('PASS_PRIVATE_KEY=' + esc(privateKey));
console.log('PASS_PUBLIC_KEY=' + esc(publicKey));
"
```

Choose a strong `SEED_PASSWORD` (at least 10 characters) for the judged demo accounts.

---

## Step 3: Create the Render Web Service

1. Sign in to [Render Dashboard](https://dashboard.render.com/) -> click **New +** -> **Web Service**.
2. Connect your Git repository and select branch `main`.
3. Configure service settings:
   - **Name**: e.g. `campus-fest-platform`
   - **Runtime**: `Node` (Node `24.18.0` is pinned via `.nvmrc`, `.node-version`, and `package.json` `engines.node`)
   - **Instance Type**: `Free`
   - **Build Command** *(installs devDependencies even when `NODE_ENV=production` is set)*:
     ```bash
     npm ci --include=dev && npm run build
     ```
   - **Start Command** *(applies migrations to both `fest` and `prooflab` using direct URLs, then starts Express)*:
     ```bash
     npm run start:render
     ```
   - **Health Check Path**: `/api/health`

4. Click **Environment** -> add every variable below (do **not** commit values to Git):

| Variable Name | Notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `24.18.0` (matches `.nvmrc` / `.node-version`) |
| `APP_ORIGIN` | Your exact Render URL with no trailing slash, e.g. `https://<your-service>.onrender.com` |
| `DATABASE_URL` | Neon **pooled** URL for `fest` (`?sslmode=require`) |
| `DIRECT_DATABASE_URL` | Neon **direct** URL for `fest` (`?sslmode=require`) |
| `PROOF_DATABASE_URL` | Neon **pooled** URL for `prooflab` (`?sslmode=require`) |
| `PROOF_DIRECT_DATABASE_URL` | Neon **direct** URL for `prooflab` (`?sslmode=require`) |
| `DB_POOL_SIZE` | `5` (safe for Render Free + Neon Free; increase only on paid tiers) |
| `DEMO_MODE` | `true` (required for the judged demo accounts & login email chips) |
| `PROOF_LAB_ENABLED` | `true` (set `false` to disable Proof Lab) |
| `SEED_PASSWORD` | Strong demo password (min 10 chars) |
| `PAY_SECRET` | Fresh 64-char hex secret generated in Step 2 |
| `RECEIPT_SECRET` | Fresh 64-char hex secret generated in Step 2 |
| `PASS_PRIVATE_KEY` | Fresh Ed25519 PKCS#8 PEM with `\n` escapes (no surrounding quotes in Render UI) |
| `PASS_PUBLIC_KEY` | Fresh Ed25519 SPKI PEM with `\n` escapes (no surrounding quotes in Render UI) |
| `FEST_START_DATE` | *(Optional)* `YYYY-MM-DD` in `Asia/Kolkata` (defaults to today) |
| `FEST_END_DATE` | *(Optional)* `YYYY-MM-DD` in `Asia/Kolkata` (defaults to today + 2 days) |

> **Note on `PORT`**: Render automatically injects `PORT` at runtime; do not hardcode it unless overriding locally. `app.set('trust proxy', 1)` is already configured for Render's single reverse proxy so `Secure` cookies and rate limits work behind Render HTTPS.

5. Click **Create Web Service** and wait for the first build & deploy to finish.

---

## Step 4: Seed Demo Data Once

Because `npm run db:seed` is **idempotent** (and only populates Slice 2/3 activity when empty), seed the production `fest` database **once** after the first successful deploy:

- **Option A (Render Shell, if available on your plan)**: Open Render Shell and run:
  ```bash
  npm run db:seed
  ```
- **Option B (From your local machine against Neon — works on Render Free)**: Run `db:seed` pointing only at your production Neon `DIRECT_DATABASE_URL` and production secrets in a temporary shell session (never write production secrets into `.env`):
  ```powershell
  $env:DATABASE_URL="<NEON_DIRECT_FEST_URL>"
  $env:DIRECT_DATABASE_URL="<NEON_DIRECT_FEST_URL>"
  $env:DEMO_MODE="true"
  $env:SEED_PASSWORD="<PROD_SEED_PASSWORD>"
  $env:PAY_SECRET="<PROD_PAY_SECRET>"
  $env:RECEIPT_SECRET="<PROD_RECEIPT_SECRET>"
  $env:PASS_PRIVATE_KEY="<PROD_PASS_PRIVATE_KEY>"
  $env:PASS_PUBLIC_KEY="<PROD_PASS_PUBLIC_KEY>"
  npm run db:seed
  ```
  Close that terminal window immediately after seeding.

> **Important**: Never run `npm run demo:reset` in production unless you intentionally want to wipe and re-create all demo data.

---

## Step 5: Verify Deployment Success

1. **Liveness check**:
   ```bash
   curl -i https://<your-service>.onrender.com/api/health
   ```
   Expect HTTP `200` with `{"data":{"status":"ok","uptimeSec":...}}`.
2. **Database readiness check** (may take 3–6 seconds if Neon is waking from scale-to-zero):
   ```bash
   curl -i https://<your-service>.onrender.com/api/health/ready
   ```
   Expect HTTP `200` with `{"data":{"status":"ready","db":"ok"}}`.
3. **Frontend + Config**:
   - Open `https://<your-service>.onrender.com/` -> redirects to `/login` with the 6 demo account email chips visible (`DEMO_MODE=true`).
   - Sign in as `admin@fest.test` with your production `SEED_PASSWORD` -> verify `/admin` Dashboard loads live data, `/admin/prooflab` shows `"Sandbox: live data is not touched"`, and running a Proof Lab scenario passes without touching `fest`.
4. **Cold-start note (Render Free + Neon Free)**: After 15 minutes of inactivity, Render Free spins down the web service and Neon suspends compute. The first request after idle can take ~25–50 seconds to wake both; `connect_timeout=30` is configured so Prisma waits cleanly for Neon wake-up.
