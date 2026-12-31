# Deployment Guide — Render (Free Web Service) + Neon PostgreSQL

This guide deploys the Campus Fest Management Platform (**FestFlow**) as a **single-origin modular monolith** (Express serving both `/api` and the built React SPA from `apps/web/dist`) on **Render Free** backed by **Neon PostgreSQL** with two isolated databases (`fest` and `prooflab`). No `.env` file is needed in production; all configuration comes from platform environment variables.

---

## Step 1: Neon PostgreSQL Setup (`fest` and `prooflab`)

### Using an Existing Neon Project (Current Setup)

Our verified Neon project runs **PostgreSQL 18.7** (FestFlow is compatible with **PostgreSQL 17 or 18**) in **`aws-ap-southeast-1` (AWS Asia Pacific — Singapore)** with both databases already created and migrated on branch `production`:

- `fest` — main application database (all 26 tables migrated; demo data already seeded).
- `prooflab` — isolated Proof Lab simulation sandbox (all 26 tables migrated; kept empty of application seed data).
- `neondb` — default Neon database, unused by FestFlow and left untouched.

### Creating a Fresh Neon Project (From Scratch)

1. Sign in to [Neon Console](https://console.neon.tech/) and click **New Project**.
   - Name: `campus-fest`
   - PostgreSQL version: `18` (verified on `18.7`; `17` is also compatible)
   - Region: **AWS Asia Pacific (Singapore) (`aws-ap-southeast-1`)** to co-locate with your Render Singapore service
   - Initial database name: `fest`
2. Open the **SQL Editor** (or **Databases** tab) and create the second database for Proof Lab:
   ```sql
   CREATE DATABASE prooflab;
   ```

### Copy All Four Neon Connection Strings

Open **Connection Details** in Neon Console and copy **four** connection strings (each with `?sslmode=require`):

- **Pooled** (`-pooler` hostname) for `fest` → `DATABASE_URL`
- **Direct (unpooled)** for `fest` → `DIRECT_DATABASE_URL`
- **Pooled** (`-pooler` hostname) for `prooflab` → `PROOF_DATABASE_URL`
- **Direct (unpooled)** for `prooflab` → `PROOF_DIRECT_DATABASE_URL`

> **Why both pooled and direct URLs?** Neon's PgBouncer pooler (`-pooler`) handles runtime concurrency within Free-tier connection limits (`apps/api/src/db/prisma.ts` automatically appends `pgbouncer=true`, `sslmode=require`, `pool_timeout=30`, and `connect_timeout=30`), while Prisma DDL migrations (`migrate deploy`) require direct non-pooled connections (`DIRECT_DATABASE_URL` and `PROOF_DIRECT_DATABASE_URL`). `DATABASE_URL` and `PROOF_DATABASE_URL` must always point to different databases (`fest` vs. `prooflab`); the Proof Lab service refuses to run if both resolve to the same database.

---

## Step 2: Generate Fresh Production Secrets & Ed25519 Keys Locally

Run this one-liner locally in a private terminal on your machine to generate brand-new production cryptographic secrets (never reuse local dev secrets, never paste them into chat, and never commit them to Git):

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

- `PAY_SECRET` and `RECEIPT_SECRET`: 64 lowercase hex characters each (minimum 32 characters enforced by `apps/api/src/config/env.ts`).
- `PASS_PRIVATE_KEY` and `PASS_PUBLIC_KEY`: matching Ed25519 PKCS#8 / SPKI PEM pair generated in the same run (mismatched keys cause every gate scan to fail verification as `invalid`).
- Rotating these four signing keys for production is safe even against an already-seeded `fest` database because payment request, receipt, and pass QR tokens are signed dynamically on read rather than stored as pre-signed blobs.
- Close the local terminal window after copying the values into Render.

---

## Step 3: Create the Render Web Service

1. Sign in to [Render Dashboard](https://dashboard.render.com/) → click **New +** → **Web Service**.
2. Connect your GitHub repository and select branch `main`.
3. Configure service settings:
   - **Name**: e.g. `campus-fest-platform`
   - **Region**: **Singapore** *(co-located with Neon `aws-ap-southeast-1` to avoid ~180–250 ms cross-region latency per SQL query)*
   - **Root Directory**: *(leave blank — repository root, required for npm workspaces)*
   - **Runtime**: `Node` (Node `24.18.0` is pinned via `.nvmrc`, `.node-version`, and `package.json` `engines.node`)
   - **Instance Type**: `Free`
   - **Build Command** *(installs `devDependencies` even when `NODE_ENV=production` is set, then runs `prisma generate` and builds `@fest/shared`, `@fest/api`, and `@fest/web`)*:
     ```bash
     npm ci --include=dev && npm run build
     ```
   - **Start Command** *(runs `npm run db:migrate` across `fest` and `prooflab` via direct URLs, then starts `node dist/server.js`)*:
     ```bash
     npm run start:render
     ```
   - **Health Check Path**: `/api/health`

   > **Cold-start trade-off on Render Free**: `npm run start:render` automatically runs `prisma migrate deploy` against `fest` and `prooflab` on every container start (a safe no-op when migrations are already up to date, and automatically applies future migrations on deploy). On Render Free + Neon Free (scale-to-zero), this adds ~3–8 seconds to idle cold starts and requires `DIRECT_DATABASE_URL` and `PROOF_DIRECT_DATABASE_URL` at runtime. If you prefer faster idle wake-ups and manage migrations manually, you may use `npm start` instead.

4. Click **Environment** → add every required variable below (never commit real values to Git):

### Required Production Environment Variables

| Variable Name | Value / Notes |
| --- | --- |
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `24.18.0` (matches `.nvmrc` and `.node-version`) |
| `APP_ORIGIN` | Exact Render public origin with **no trailing slash**, e.g. `https://<your-service>.onrender.com`. Enforced strictly by `createOriginGuard` on all state-changing `/api` requests (`POST`, `PUT`, `PATCH`, `DELETE`). |
| `DATABASE_URL` | Neon **pooled** (`-pooler`) URL for `fest` (`?sslmode=require`) |
| `DIRECT_DATABASE_URL` | Neon **direct** (unpooled) URL for `fest` (`?sslmode=require`) |
| `PROOF_DATABASE_URL` | Neon **pooled** (`-pooler`) URL for `prooflab` (`?sslmode=require`) |
| `PROOF_DIRECT_DATABASE_URL` | Neon **direct** (unpooled) URL for `prooflab` (`?sslmode=require`) |
| `DB_POOL_SIZE` | `5` (safe default across both Prisma clients on Render Free + Neon Free) |
| `DEMO_MODE` | `true` for the judged demo (enables `/api/config` login email chips and `db:seed`; set `false` for non-demo production) |
| `PROOF_LAB_ENABLED` | `true` (set `false` to disable Proof Lab without code changes) |
| `SEED_PASSWORD` | Required at startup when `DEMO_MODE=true` (minimum 10 characters; must match the seeded demo account password) |
| `PAY_SECRET` | Fresh 64-char hex secret generated in Step 2 |
| `RECEIPT_SECRET` | Fresh 64-char hex secret generated in Step 2 |
| `PASS_PRIVATE_KEY` | Fresh Ed25519 PKCS#8 PEM from Step 2 — **no surrounding quotes** |
| `PASS_PUBLIC_KEY` | Matching Ed25519 SPKI PEM from Step 2 — **no surrounding quotes** |

### Optional Production Environment Variables

| Variable Name | Value / Notes |
| --- | --- |
| `FEST_START_DATE` | *(Optional)* `YYYY-MM-DD` in `Asia/Kolkata` (defaults to today IST) |
| `FEST_END_DATE` | *(Optional)* `YYYY-MM-DD` in `Asia/Kolkata` (defaults to today + 2 days IST) |

### Important Environment Variable Rules

- **Do NOT set `TEST_DATABASE_URL` in Render**: `TEST_DATABASE_URL` is strictly for local automated tests (`fest_test`). Setting it in Render would cause `apps/api/prisma/migrate-all.ts` to attempt migrating it on startup.
- **Do NOT hardcode `PORT`**: Render injects `PORT` automatically at runtime. `app.set('trust proxy', 1)` is already configured for Render's single reverse proxy so `Secure` session cookies and IP rate limits work behind HTTPS termination.
- **Exact `APP_ORIGIN` match**: Render may append a random suffix to your service name on creation (for example `https://campus-fest-platform-xxxx.onrender.com`). After creating the service, verify the exact assigned URL—if it differs from `APP_ORIGIN`, update `APP_ORIGIN` to match it exactly (no trailing slash) and trigger a redeploy, otherwise all `POST`, `PUT`, `PATCH`, and `DELETE` requests (including login) will fail with `403 ORIGIN_NOT_ALLOWED`.
- **PEM formatting in Render UI**: `apps/api/src/config/env.ts` normalizes escaped `\n` sequences (`raw.replace(/\\n/g, '\n').trim()`), so Render accepts **either** single-line `\n`-escaped PEM (recommended to avoid copy-paste line-wrapping issues) **or** raw multiline PEM. **Never wrap `PASS_PRIVATE_KEY` or `PASS_PUBLIC_KEY` in double quotes (`"..."`) or single quotes (`'...'`)** in Render's Value input—Render stores quotes literally, causing Ed25519 startup validation to fail.

5. Click **Create Web Service** and wait for the first build and deploy to complete.

---

## Step 4: Database Seeding & Demo Password Management

Neither `npm run build`, `npm start`, nor `npm run start:render` runs seeding automatically.

### Case A — Existing Neon `fest` Database (Already Seeded)

Our Neon `fest` database is **already migrated and seeded** with the 8 demo accounts (`admin@fest.test`, `student1@fest.test` with gate grant, `student2@fest.test`, `club1@fest.test`, `club2@fest.test`, `vendor1@fest.test`, `vendor2@fest.test`, and pending `vendor3@fest.test`), venues, bookings, wallets, ledger transactions, payments, guests, passes, and check-ins. `prooflab` remains isolated and unseeded.

- **Do not re-run `npm run db:seed`** expecting it to change existing passwords: `apps/api/prisma/seed-lib.ts` skips existing users (`if (existing)` does not update `passwordHash`), and Slice 2/3 seeders skip when records already exist.
- **To change demo account passwords without losing any existing records** (recommended if rotating to a new production `SEED_PASSWORD`):
  1. Run a targeted, single-transaction non-destructive rotation script against Neon `fest` (`DIRECT_DATABASE_URL`) only (verify the target database pathname is strictly `/fest`).
  2. Read the new password (≥ 10 characters) via a masked terminal prompt or temporary process environment variable (never CLI arguments or committed files).
  3. Inside one transaction: hash the new password per account with Argon2id (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`, matching `apps/api/src/lib/crypto.ts`), update `users.password_hash` **only** for the 8 demo account emails, delete active rows in `sessions` for those 8 accounts, and write an `audit_logs` entry (without logging any password or hash).
  4. Set Render's `SEED_PASSWORD` to the exact same new password.

### Case B — Fresh Unseeded Neon `fest` Database

If deploying against a brand-new empty `fest` database, seed **once** after migrations have been applied (`npm run db:seed` connects only to `DIRECT_DATABASE_URL || DATABASE_URL`, never `prooflab`):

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

Close the terminal window immediately after seeding (never write production credentials into `.env`).

> **WARNING — Never run `npm run demo:reset` in production**: `demo:reset` is destructive—it executes `TRUNCATE ... CASCADE` across all 26 tables and wipes all bookings, wallets, ledger entries, payments, guests, passes, check-ins, and audit logs.

---

## Step 5: Verify Deployment Success

1. **Liveness check** (does not wake Neon):
   ```bash
   curl -i https://<your-service>.onrender.com/api/health
   ```
   Expect HTTP `200` with `{"data":{"status":"ok","uptimeSec":...}}`.
2. **Database readiness check** (may take 3–6 seconds if Neon is waking from scale-to-zero):
   ```bash
   curl -i https://<your-service>.onrender.com/api/health/ready
   ```
   Expect HTTP `200` with `{"data":{"status":"ready","db":"ok"}}`.
3. **Frontend, Auth & Proof Lab isolation**:
   - Open `https://<your-service>.onrender.com/` → redirects to `/login` with the 6 demo account email chips visible when `DEMO_MODE=true`.
   - Sign in as `admin@fest.test` → confirm `POST /api/auth/login` returns `200` (validating `APP_ORIGIN`, `trust proxy`, and `Secure` cookie), `/admin` Dashboard loads live `fest` metrics, and `/admin/prooflab` displays the `"Sandbox: live data is not touched"` badge and passes a 50-attempt concurrency scenario against `prooflab` without modifying `fest`.
4. **Cold-start note (Render Free + Neon Free)**: After 15 minutes of inactivity, Render Free spins down the web service and Neon suspends compute. The first request after idle can take ~25–50 seconds to wake both; `connect_timeout=30` is configured so Prisma waits cleanly for Neon wake-up.
