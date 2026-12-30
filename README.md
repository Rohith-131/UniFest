# Campus Fest Management Platform (DADU Hackathon)

Modular-monolith PERN platform (PostgreSQL, Express, React, Node.js, TypeScript everywhere) for campus fest operations: authentication, role-based access control, venue bookings, events, wallet ledger, guest passes, check-in gates, audit logs, and Proof Lab.

> **Current status**: Slice 1, Slice 2 & Slice 3 complete — foundation, 26-table database schema (plus additive `passes.short_code`), server-side auth & RBAC, Admin Users, Room Booking, Wallet & double-entry ledger, Payment Request QR, Receipt Verification QR, payment reversals, Guests & Invitations with itineraries, Ed25519 Passes, Gate Check-in with single-admission per day & `scan_attempts`, and live SQL-aggregated Admin Dashboard with Recharts.

## Prerequisites

- **Node.js** 22+ (verified on Node `v24.18.0`, npm `11.16.0`)
- **PostgreSQL** 17 locally on port `5432` (or Docker Desktop using the optional `docker-compose.yml`)

## Setup from a Clean Clone

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your PostgreSQL password, `SEED_PASSWORD` (min 10 chars), and freshly generated cryptographic secrets (`PAY_SECRET`, `RECEIPT_SECRET`, Ed25519 `PASS_PRIVATE_KEY` & `PASS_PUBLIC_KEY`):
   ```bash
   cp .env.example .env
   ```
3. Ensure the three PostgreSQL databases exist (`fest`, `prooflab`, and `fest_test`):
   - **Local PostgreSQL**: create `fest`, `prooflab`, and `fest_test` on your local PostgreSQL instance.
   - **Optional Docker Compose** *(untested on this host because Docker is not installed locally)*:
     ```bash
     docker compose up -d
     ```
     This starts PostgreSQL 17 with `fest`, and `docker/init-dbs.sql` initializes `prooflab` and `fest_test`.
4. Generate the Prisma client, apply migrations to both `fest` and `prooflab`, and seed demo data:
   ```bash
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```
5. Start development servers (Express API on `:3001` + Vite React dev server on `:5173` proxying `/api`):
   ```bash
   npm run dev
   ```
6. Production build and single-origin start (Express serves `apps/web/dist` and `/api`):
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

## Environment Variables

Validated strictly at startup with Zod (`apps/api/src/config/env.ts`). Never commit `.env`.

| Variable | Description |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production` |
| `PORT` | API server port (default `3001`) |
| `APP_ORIGIN` | Allowed frontend origin for state-changing requests (e.g. `http://localhost:5173` in dev, `http://localhost:3001` in single-origin prod) |
| `DATABASE_URL` | PostgreSQL connection URL for `fest` |
| `PROOF_DATABASE_URL` | PostgreSQL connection URL for `prooflab` |
| `TEST_DATABASE_URL` | PostgreSQL connection URL for `fest_test` (used exclusively by automated tests) |
| `DB_POOL_SIZE` | Prisma PostgreSQL connection pool size (default `10`, safe for small hosted PostgreSQL; max `100`) |
| `FEST_START_DATE` | Optional fest pass start date `YYYY-MM-DD` in `Asia/Kolkata` (defaults to today) |
| `FEST_END_DATE` | Optional fest pass end date `YYYY-MM-DD` in `Asia/Kolkata` (defaults to today + 2 days) |
| `DEMO_MODE` | `true` or `false`; enables seeding, `demo:reset`, and demo email chips on Login |
| `SEED_PASSWORD` | Password used for all seeded demo accounts (min 10 chars, required when `DEMO_MODE=true`) |
| `PAY_SECRET` | High-entropy secret (min 32 chars) for payment token signing |
| `RECEIPT_SECRET` | High-entropy secret (min 32 chars) for signed receipt verification |
| `PASS_PRIVATE_KEY` | Ed25519 PKCS#8 PEM private key (escaped `\n` in `.env`) |
| `PASS_PUBLIC_KEY` | Ed25519 SPKI PEM public key (escaped `\n` in `.env`) |

## Root Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Run API (`tsx watch`) and Web (`vite`) concurrently |
| `npm run build` | Build `@fest/shared`, `@fest/api`, and `@fest/web` |
| `npm start` | Start built Express server (serves React SPA in `NODE_ENV=production`) |
| `npm run typecheck` | TypeScript typecheck across all workspaces |
| `npm run lint` | ESLint across all workspaces |
| `npm test` | Run Vitest unit & integration suite against `TEST_DATABASE_URL` (`fest_test`) |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:migrate` | Apply Prisma migrations to both `fest` and `prooflab` |
| `npm run db:seed` | Idempotently seed reference data, accounts, wallets, and venues (`DEMO_MODE=true`) |
| `npm run demo:reset` | Truncate all 26 tables and reseed (`DEMO_MODE=true` only) |

## Demo Accounts (`DEMO_MODE=true`)

All seeded accounts share the password configured in `SEED_PASSWORD` (never hardcoded or printed):

| Role | Email | Status | Notes |
| --- | --- | --- | --- |
| Admin | `admin@fest.test` | `active` | Full admin permissions |
| Student | `student1@fest.test` | `active` | Granted `checkin:scan` gate permission |
| Student | `student2@fest.test` | `active` | Standard student |
| Club | `club1@fest.test` | `active` | Pulse Music Society |
| Club | `club2@fest.test` | `active` | Vertex Robotics Club |
| Vendor | `vendor1@fest.test` | `active` | Chai & Chaat Express |
| Vendor | `vendor2@fest.test` | `active` | Cold Brew Cart |
| Vendor | `vendor3@fest.test` | `pending` | Campus Merch Hub (awaiting approval) |

## AI Chat Links

- _Placeholder: add hackathon AI conversation links here before submission._
