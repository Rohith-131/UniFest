# Campus Fest Management Platform (DADU Hackathon)

Production-grade **PERN + TypeScript** modular monolith for end-to-end campus fest operations: authentication & RBAC, venue booking with database-level clash prevention, double-entry student/vendor wallets, dual QR payment + receipt verification flows, guest/performer invitations & Ed25519 passes, gate check-in, live SQL-aggregated Admin Dashboard, and an isolated Proof Lab concurrency simulator.

- **Live Deployment:** [https://unifest.onrender.com](https://unifest.onrender.com)
- **GitHub Repository:** [https://github.com/Rohith-131/UniFest](https://github.com/Rohith-131/UniFest)
---

## Implemented Features

- **Authentication & RBAC**: Server-side `argon2id` passwords, SHA-256-hashed 256-bit `HttpOnly` session cookies (`SameSite=Lax`, `Secure` in production, `trust proxy` enabled), `Origin` CSRF guard, rate-limited logins, 4 roles (`student`, `club`, `vendor`, `admin`), 18 permission codes, grantable `checkin:scan` gate access, and full Admin Users management (approve, reject, freeze with immediate session revocation, reactivate, gate grant).
- **Room Booking**: Venue directory, private day availability in `Asia/Kolkata` (clubs never see other clubs' booking details), booking request validation (future, 30m–12h, capacity, facilities), admin approvals with clash warnings, GiST exclusion constraint (`23P01 -> 409 BOOKING_CONFLICT`), and smart conflict suggestions.
- **Double-Entry Wallet**: `bigint` paise balances rendered as `₹`, mock top-up gateway (`₹10`–`₹5,000`), ascending-UUID wallet row locking, conditional `WHERE balance >= amount` debits, immutable append-only ledger tables, and PostgreSQL deferred zero-sum constraint triggers.
- **Dual QR Payment Flows**:
  1. *Payment Request QR*: Vendor keypad (`₹1`–`₹2,000`), 120s HMAC-SHA256 signed QR (`PAY_SECRET`) + 8-char unambiguous short code, 2s live polling result screen; Student camera scan + `"Enter code instead"`, explicit authorisation screen with balance-after, idempotent atomic settlement.
  2. *Receipt Verification QR & Reversal*: HMAC-SHA256 signed receipt QR (`RECEIPT_SECRET`), vendor single-use verification (`WHERE collected_at IS NULL`, duplicate returns original time, rejects reversed), and 15-minute vendor / unlimited admin payment reversals serialized on the same `payment_requests` lock.
- **Guests, Itineraries & Ed25519 Passes**: One-time 256-bit SHA-256-hashed invite links, link rotation (`resend`), revocation (revokes issued pass atomically), multi-step itinerary editor, rate-limited public `/guest/:linkToken` portal, student personal pass (`/api/me/pass`), and Ed25519-signed pass tokens + 8-char gate fallback code (`passes.short_code`).
- **Gate Check-in (`/gate`)**: Camera QR scanner + manual code entry, `FOR SHARE` pass lock, single daily admission per `Asia/Kolkata` fest day, durable `scan_attempts` log for all 5 outcomes (`admitted`, `duplicate`, `invalid`, `revoked`, `expired`), and large green/amber/red operator banners.
- **Admin Operations Dashboard (`/admin`)**: SQL-aggregated KPIs (pending bookings/accounts, net sales = payments − reversals, redemptions, unique daily footfall split student/guest), 24-hour Recharts chart, approval queue links, recent audit feed, day picker, 5s polling, and connection-lost banner.
- **Proof Lab (`/admin/prooflab`)**: Runs 5 real parallel concurrency scenarios (up to 100 attempts) through production services against the isolated `prooflab` database without ever touching `fest`, with animated replay tile grid, latency stats, SQL integrity checklist, and PASS/FAIL verdict.

---

## Setup from a Clean Clone

### Prerequisites
- **Node.js** `24.18.0` (pinned in `.nvmrc`, `.node-version`, and `package.json` `engines`)
- **PostgreSQL** `17` locally on port `5432` (or Neon PostgreSQL for cloud deploy; optional `docker-compose.yml` is included but untested on this host)

### Local Steps
1. Install dependencies:
   ```bash
   npm ci --include=dev
   ```
2. Copy `.env.example` to `.env` and fill in your PostgreSQL password, `SEED_PASSWORD` (min 10 chars), and freshly generated `PAY_SECRET`, `RECEIPT_SECRET`, `PASS_PRIVATE_KEY`, and `PASS_PUBLIC_KEY` (see [docs/deploy.md](docs/deploy.md) for the generator one-liner):
   ```bash
   cp .env.example .env
   ```
3. Create three PostgreSQL databases: `fest`, `prooflab`, and `fest_test`.
4. Generate Prisma client, apply all migrations to `fest`, `prooflab`, and `fest_test`, and seed demo data:
   ```bash
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```
5. Start development servers (API on `:3001`, Vite SPA on `:5173` proxying `/api`):
   ```bash
   npm run dev
   ```
6. Production single-origin build & run:
   ```bash
   npm run build
   NODE_ENV=production APP_ORIGIN=http://localhost:3001 npm start
   ```

For cloud deployment to **Render Free + Neon PostgreSQL**, follow the exact click-by-click guide in [docs/deploy.md](docs/deploy.md).

---

## Environment Variables

Validated at startup with Zod (`apps/api/src/config/env.ts`). Never commit `.env` or real secrets.

| Variable | Required | Description |
| --- | --- | --- |
| `NODE_ENV` | Yes | `development`, `test`, or `production` |
| `PORT` | Default `3001` | HTTP port (injected automatically by Render) |
| `APP_ORIGIN` | Yes | Allowed origin for mutating API requests (e.g. `http://localhost:5173` in dev, `https://<service>.onrender.com` in prod) |
| `DATABASE_URL` | Yes | PostgreSQL connection string for `fest` (use Neon pooled URL in prod) |
| `DIRECT_DATABASE_URL` | Optional | Direct (non-pooled) URL for `fest` migrations on Neon |
| `PROOF_DATABASE_URL` | Yes | PostgreSQL connection string for isolated `prooflab` sandbox |
| `PROOF_DIRECT_DATABASE_URL` | Optional | Direct (non-pooled) URL for `prooflab` migrations on Neon |
| `TEST_DATABASE_URL` | Test only | PostgreSQL connection string for `fest_test` (automated tests refuse any other DB) |
| `DB_POOL_SIZE` | Default `5` | Prisma connection pool limit (`1`–`100`) |
| `DEMO_MODE` | Default `false` | Set `true` for seeded demo accounts, `demo:reset`, and Login email chips |
| `PROOF_LAB_ENABLED` | Default `true` | Set `false` to disable Proof Lab endpoints |
| `SEED_PASSWORD` | When `DEMO_MODE=true` | Password for all seeded demo accounts (min 10 chars) |
| `PAY_SECRET` | Yes | High-entropy secret (min 32 chars) for HMAC payment request tokens |
| `RECEIPT_SECRET` | Yes | High-entropy secret (min 32 chars) for HMAC receipt tokens |
| `PASS_PRIVATE_KEY` | Yes | Ed25519 PKCS#8 PEM private key (escaped `\n`) |
| `PASS_PUBLIC_KEY` | Yes | Ed25519 SPKI PEM public key (escaped `\n`) |
| `FEST_START_DATE` | Optional | Pass window start `YYYY-MM-DD` (`Asia/Kolkata`, default today) |
| `FEST_END_DATE` | Optional | Pass window end `YYYY-MM-DD` (`Asia/Kolkata`, default today + 2 days) |

---

## Root Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Run Express API (`tsx watch`) and Vite React app concurrently |
| `npm run build` | Generate Prisma client and build `@fest/shared`, `@fest/api`, `@fest/web` |
| `npm start` | Start built Express server (serves React SPA + `/api` when `NODE_ENV=production`) |
| `npm run start:render` | Apply migrations to `fest` & `prooflab` and start Express (Render Start Command) |
| `npm run typecheck` | TypeScript check across all 3 workspaces |
| `npm run lint` | ESLint across all workspaces |
| `npm test` | Run full Vitest unit, DB constraint, API, RBAC, concurrency & Proof Lab suite (`fest_test` + `prooflab`) |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:migrate` | Apply Prisma migrations to `fest`, `prooflab`, and (if set) `fest_test` |
| `npm run db:seed` | Idempotently seed accounts, venues, bookings, top-ups, payments, reversal, guests, passes, check-ins (`DEMO_MODE=true`) |
| `npm run demo:reset` | Truncate all 26 tables and reseed everything (`DEMO_MODE=true` only) |
| `node scripts/load-test.mjs` | Local HTTP load benchmark (200 concurrent reads + 50 concurrent payments on `fest_test`) |

---

## Seeded Demo Accounts (`DEMO_MODE=true`)

All seeded accounts share the password configured in `SEED_PASSWORD`:

| Role | Email | Status | Profile / Notes |
| --- | --- | --- | --- |
| Admin | `admin@fest.test` | `active` | Full admin permissions + `prooflab:run` |
| Student | `student1@fest.test` | `active` | Funded wallet + `checkin:scan` gate grant + fest pass |
| Student | `student2@fest.test` | `active` | Low balance (`₹50`) + fest pass (un-admitted today) |
| Club | `club1@fest.test` | `active` | Pulse Music Society |
| Club | `club2@fest.test` | `active` | Vertex Robotics Club |
| Vendor | `vendor1@fest.test` | `active` | Chai & Chaat Express (Main Courtyard Stall A1) |
| Vendor | `vendor2@fest.test` | `active` | Cold Brew Cart (Auditorium Plaza Stall B2) |
| Vendor | `vendor3@fest.test` | `pending` | Campus Merch Hub (awaiting admin approval) |

---

## Documentation Index

- [docs/architecture.md](docs/architecture.md) — System & ER Mermaid diagrams, 26-table schema constraints, tech choices, transaction design
- [docs/security-and-failure.md](docs/security-and-failure.md) — Fraud prevention, concurrency proofs, local load benchmark, network drop recovery, honest limitations
- [docs/security.md](docs/security.md) — Detailed auth, RBAC, cryptographic token, and DB security controls
- [docs/deploy.md](docs/deploy.md) — Click-by-click Render Free + Neon PostgreSQL deployment guide
- [docs/decisions.md](docs/decisions.md) — Engineering decisions log across all slices
- [docs/ai-log.md](docs/ai-log.md) — Complete verbatim prompts, plans, and verification summaries

---

## AI Disclosure & Chat Links

This project was built iteratively in 4 vertical slices using an AI coding assistant following a strict inspect -> plan -> implement -> verify (unit, DB constraint, 20-to-50-way concurrency, static analysis, and live browser E2E) workflow. Every prompt, implementation plan, and actual verification summary is archived verbatim (with zero secrets) in [docs/ai-log.md](docs/ai-log.md).

### AI Chat Links
- _Placeholder: add your hackathon AI conversation link(s) here before submission._
