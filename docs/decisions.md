# Architectural & Engineering Decisions (Slice 1)

## 1. Missing `docs/architecture.md`
- `docs/architecture.md` was not present in the repository at the start of Slice 1.
- Per instructions, implementation proceeded directly from the Slice 1 prompt specification. All schema tables (26), constraints, permissions (18 codes), API endpoints, security controls, and frontend layouts strictly match the prompt.

## 2. Exact Pinned Dependency Versions & Prisma 6
- All workspace dependencies are pinned to exact versions (no `^` or `~`).
- Selected `prisma@6.19.3` and `@prisma/client@6.19.3` (rather than Prisma 7/8) because Prisma 6 supports standard `datasource db { url = env("DATABASE_URL") }` directly with `migrate deploy` across multiple databases (`fest`, `prooflab`, `fest_test`) without requiring separate driver-adapter boilerplate.
- Selected `typescript@5.9.3`, `eslint@9.39.5`, `zod@3.25.76`, `vite@6.4.6`, `vitest@3.2.7`, and `express@5.3.0` for verified peer-dependency compatibility.

## 3. Password Hashing on Node 24
- Tested `argon2@0.45.3` directly on Node `v24.18.0` (Windows). Prebuilt binaries loaded cleanly and verified `$argon2id$` hashes, so no fallback library was needed.
- Configured argon2id parameters: `memoryCost: 65536` (64 MiB), `timeCost: 3`, `parallelism: 1`.

## 4. Hand-Edited Initial SQL Migration
- Prisma cannot express PostgreSQL extensions (`btree_gist`, `citext`), GiST exclusion constraints, `CHECK` constraints, partial unique indexes, or triggers in `schema.prisma`.
- Generated the base SQL from `schema.prisma` using `prisma migrate diff --from-empty --to-schema-datamodel`, then hand-edited `apps/api/prisma/migrations/20261230000000_init/migration.sql` to prepend extensions and append all `CHECK` constraints, `bookings_no_overlapping_approved_excl`, `wallets_system_singleton_idx`, `proof_runs_single_running_idx`, immutability triggers (`ledger_transactions`, `ledger_entries`, `audit_logs`), and deferred zero-sum constraint triggers (`ledger_transactions`, `ledger_entries`).
- `prisma db push` is never used.

## 5. Deferred Zero-Sum Ledger Trigger Coverage
- Attached the `DEFERRABLE INITIALLY DEFERRED` constraint trigger to **both** `ledger_transactions` and `ledger_entries` on `AFTER INSERT`, requiring `COUNT(*) >= 2` and `SUM(amount) = 0` per `transaction_id` at commit time. This prevents both unbalanced entries and orphan transactions with zero entries.

## 6. Authentication & Registration Details
- Session cookie name is `fest_session` (`HttpOnly`, `SameSite=Lax`, `Secure` when `NODE_ENV=production`, `Path=/`, 24-hour TTL). Only the SHA-256 hash of the 256-bit random token is stored in `sessions.token_hash`.
- Self-registering as `student` creates an `active` user + `user` wallet + initial session in one transaction. Self-registering as `club` or `vendor` creates a `pending` user + club/vendor record (+ `vendor` wallet for vendor) in one transaction with **no session**.
- Dummy argon2id verification runs when an email is not found during login to reduce timing discrepancies between invalid email and invalid password.

## 7. Optional Docker Compose Untested
- `docker-compose.yml` and `docker/init-dbs.sql` are provided as an optional setup path for PostgreSQL (`fest`, `prooflab`, `fest_test`). Docker is not installed on this workstation, so `docker-compose.yml` is marked untested; local PostgreSQL 17 on port 5432 is used for all verification.

## 8. Test Database Isolation
- Automated tests (`apps/api/tests/helpers/test-db.ts`) require `TEST_DATABASE_URL` and refuse to run unless its database pathname is `/fest_test`, guaranteeing `fest` and `prooflab` are never modified by test runs.

## 9. Windows Path Handling & Express 5 Route Syntax
- `apps/api/prisma/migrate-all.ts` invokes `process.execPath` directly on `node_modules/prisma/build/index.js` (no shell) so workspace paths containing spaces on Windows work reliably. It applies `prisma migrate deploy` to `fest`, `prooflab`, and (when set) `fest_test`.
- Test-only permission routes in `apps/api/src/app.ts` replace `:` with `/` (e.g., `/api/__test/permissions/wallet/read`) because Express 5 (`path-to-regexp` v8) interprets `:read` as a route parameter. These routes are strictly gated on `enableTestPermissionRoutes === true && env.NODE_ENV === 'test'` and verified to return `404` in production.

## 10. Slice 2 Architecture & Concurrency Decisions
- **Reusable Service Signatures**: `createBookingService`, `createWalletService`, `createPaymentService`, and `createReceiptService` accept `(prisma, events, ...)` parameters rather than reading module globals, enabling Proof Lab to run them directly against `PROOF_DATABASE_URL`.
- **Connection Pool & Transaction Timeouts**: `apps/api/src/db/prisma.ts` appends `connection_limit=30&pool_timeout=30` to connection URLs when absent, and `withRetryTx` sets `ReadCommitted`, `maxWait: 20000`, `timeout: 30000`, retrying PostgreSQL `40P01`/`40001` up to 3 times to handle 50 concurrent calls cleanly.
- **Express `trust proxy`**: Set `app.set('trust proxy', 1)` for a single reverse proxy so `Secure` session cookies and `express-rate-limit` client IP attribution work accurately when deployed behind HTTPS termination.
- **Short Code Alphabet & QR Libraries**: 8-character short codes use the 31-character unambiguous alphabet `23456789ABCDEFGHJKMNPQRSTUVWXYZ` (excluding `0/O/1/I/L`). Pinned `qrcode@1.5.4` (`@types/qrcode@1.5.6`) for QR rendering and `html5-qrcode@2.3.9` for camera scanning with manual short-code fallback.
- **Asia/Kolkata Timezone**: Club availability and booking forms enter and display times in `Asia/Kolkata` (`UTC+05:30`) while storing and querying UTC timestamps in PostgreSQL.
- **Seed Separation for Tests vs. Demo**: Base reference/account seeding (`seedDemoData`) remains clean for low-level DB constraint tests, while `seedSlice2Activity` populates Slice 2 bookings, top-ups, 15 payments, and 1 reversal strictly through the real services when no such records exist; both `npm run db:seed` and `npm run demo:reset` invoke both.

## 11. Slice 3 Decisions
- **Configurable Pool Size (`DB_POOL_SIZE`)**: Defaulted Prisma `connection_limit` to `10` (configurable via `DB_POOL_SIZE`, validated `1..100`) so small hosted PostgreSQL instances do not exhaust connections, while `tests/helpers/test-db.ts` uses `30` for 20-way parallel concurrency suites.
- **Additive `passes.short_code` Migration**: Added `20261230010000_add_pass_short_code` with safe backfill and `UNIQUE NOT NULL` constraint for manual gate fallback, altering nothing else in the 26-table schema.
- **Durable `scan_attempts` Recording**: `createCheckinService.scanPass` returns a discriminated outcome object from inside `withRetryTx` rather than throwing inside the transaction on rejected/duplicate scans, ensuring every `admitted`, `duplicate`, `invalid`, `revoked`, and `expired` attempt commits durably to `scan_attempts` before mapping non-admitted outcomes to HTTP `400`/`403`/`409`.
- **Admin Dashboard Charting**: Pinned `recharts@3.11.3` for the 24-hour IST Admissions & Net Sales composed chart, using CSS variable design tokens (`var(--color-primary)`, `var(--color-accent)`, `var(--color-border)`, `var(--color-muted)`) with zero raw hex values.
- **Admin Guests Navigation**: Added a `Guests` link to `AdminLayout` sidebar (`/admin/guests`) alongside Club's `/club/guests`, sharing `GuestsManagePage` so admins can directly invite VIP guests, rotate links, edit itineraries, and revoke passes.

## 12. Final Slice Decisions (Deployment, Proof Lab, Docs & Conflict Suggestions)
- **Neon/Render Connection Defaults**: Lowered default `DB_POOL_SIZE` from `10` to `5` (validated `1..100`) so two Prisma clients (`fest` + `prooflab`) fit comfortably inside Neon Free connection limits, added optional `DIRECT_DATABASE_URL` and `PROOF_DIRECT_DATABASE_URL` for `migrate deploy` (which requires non-pooled connections for advisory locks), and automatically append `sslmode=require`, `pgbouncer=true` (for `-pooler` hosts), `connect_timeout=30`, and `pool_timeout=30` when absent.
- **Platform-Only Env Loading**: Guarded `dotenv.config()` behind `fs.existsSync()` so build, migration, seed, and server startup succeed cleanly on Render with platform environment variables and no `.env` file present.
- **Proof Lab Isolation**: `proofPrisma` connects strictly to `PROOF_DATABASE_URL`, refuses to start if its normalized host/port/database matches `DATABASE_URL`, stores run records only in `prooflab.proof_runs`, truncates all non-`proof_runs` tables before each run, uses a single precomputed Argon2id hash for synthetic users to keep runs fast, and invokes the exact same production service factories with a silent event publisher.
- **Smart Booking Conflict Suggestions**: Attached `{ suggestions }` to `409 BOOKING_CONFLICT` in `requestBooking` only (leaving `approveBooking` lean for high-concurrency `room_race` runs). Alternate active rooms matching capacity and required facilities are ranked smallest-capacity-first; remaining slots up to 3 are filled with nearest non-overlapping free slots of the same duration in the same room on that `Asia/Kolkata` day (preferring campus hours `08:00–22:00` IST before falling back to the full IST day).
