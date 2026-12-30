# Security Architecture (Slice 1)

## Authentication & Session Management
- **Password hashing**: `argon2id` (`memoryCost: 64 MiB`, `timeCost: 3`, `parallelism: 1`). Password hashes are never returned in any API response.
- **Session tokens**: 256-bit CSPRNG (`crypto.randomBytes(32).toString('base64url')`). Only the SHA-256 digest is persisted in `sessions.token_hash`.
- **Cookies**: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production, 24-hour lifetime.
- **User enumeration protection**: Invalid email and invalid password return identical `401 INVALID_CREDENTIALS` responses, with dummy argon2id verification on missing email. Account status (`pending`, `rejected`, `frozen`) is only disclosed (`403`) **after** a valid password is verified, and no session is issued.
- **Session revocation**: Logout deletes the session row; admin account freeze deletes all active sessions for the user inside the same database transaction.

## Authorization & RBAC
- Middleware order on every protected endpoint: `session validation -> account status === 'active' -> permission check -> strict Zod validation`.
- Permissions are computed server-side from `role_permissions ∪ user_permissions`. Client-supplied roles or owner IDs are never trusted.
- Admin self-registration is impossible at the validation layer (`registerSchema` discriminated union allows only `student`, `club`, `vendor`).
- `checkin:scan` is a permission grantable via `user_permissions` — gate is not a role.
- Admins cannot modify their own status (`400 SELF_ACTION_FORBIDDEN`). Every admin status change and gate grant toggle is written to the append-only `audit_logs` table inside the same transaction.

## Request & Transport Hardening
- **Origin enforcement**: All state-changing API requests (`POST`, `PUT`, `PATCH`, `DELETE`) reject mismatched `Origin`, `Referer`, or cross-site `Sec-Fetch-Site` headers with `403 ORIGIN_NOT_ALLOWED`.
- **Rate limiting**: Failed login attempts are rate-limited (`429 RATE_LIMITED`) via `express-rate-limit` (`skipSuccessfulRequests: true`).
- **Headers & payloads**: `helmet` security headers (including CSP in production), `x-powered-by` disabled, `app.set('trust proxy', 1)` for single hosting proxy (`Secure` cookies & accurate client IPs for rate limiting), JSON request body limit capped at `64kb`.
- **Secret hygiene**: Environment variables validated at startup with Zod (including Ed25519 key parsing). `.env` is gitignored. Structured logger redacts sensitive keys (`password`, `token`, `cookie`, secrets).

## Slice 2: Booking, Wallet, Payment Request QR & Receipt Verification Security
- **Signed HMAC-SHA256 Tokens**:
  - Payment request tokens (`PAY_SECRET`) encode `{ v: 1, typ: "payreq", rid, exp }` (`120s` TTL).
  - Receipt tokens (`RECEIPT_SECRET`) encode `{ v: 1, typ: "receipt", txnId, vendorId, amount }`.
  - Both verify signature with `crypto.timingSafeEqual`, reject mismatched `typ` or `v`, and always treat database rows as the authoritative source of stall, amount, and status.
- **Explicit Student Authorisation**: Vendors can only create or cancel payment requests (`payment:request`). Only an authenticated active student (`payment:authorise`) can debit their wallet by authorising a specific request with `expectedAmount`.
- **Concurrency & Double-Entry Integrity**:
  - READ COMMITTED transactions with up to 3 retries on PostgreSQL `40P01` (deadlock) and `40001` (serialization failure).
  - Wallets are always locked in ascending UUID order (`ORDER BY id ASC FOR UPDATE`) to eliminate deadlocks.
  - Non-system wallet debits use conditional `UPDATE ... WHERE balance >= amount`, rolling back the entire transaction (leaving `payment_requests` pending) on insufficient funds.
  - `POST /api/receipts/verify` and `POST /api/payments/:id/reverse` lock the exact same `payment_requests` row (`FOR UPDATE`), ensuring single-use collection (`WHERE collected_at IS NULL`) and preventing receipt verification after a reversal.
  - Mandatory `Idempotency-Key` (UUID) on top-up confirmation, payment authorisation, and payment reversal: same key + same canonical request hash returns the original result/receipt; same key + different request returns `409 IDEMPOTENCY_CONFLICT`.
- **Ownership & Privacy**:
  - Cross-owner reads/mutations on bookings, top-up intents, payment requests, and reversals return `404` rather than disclosing existence.
  - Venue availability returns only approved busy intervals (`startsAt`, `endsAt`) so clubs never see another club's booking details.
  - Vendor self-reversal is restricted to 15 minutes from payment time; admin reversal has no window limit; single reversal enforced by unique `reverses_id`.

## Slice 3: Guests, Ed25519 Passes, Check-in & Dashboard Security
- **Invitation Links**: 256-bit CSPRNG link tokens shown once upon creation or rotation (`resend`). Only the SHA-256 hash (`guest_invitations.link_token_hash`) is persisted; raw tokens are never logged in console or `audit_logs`. Public `/api/guest/:linkToken` and `/respond` routes are rate-limited (`express-rate-limit`), reject revoked/expired links, and allow only a single response.
- **Revocation**: Revoking an invitation sets both `guest_invitations.status = 'revoked'` and any issued `passes.status = 'revoked'` inside one transaction. Cross-club access to another club's invitations returns `404`.
- **Ed25519 Signed Passes**: Pass tokens (`{ v: 1, typ: "pass", passId, ver }`) are asymmetrically signed with `PASS_PRIVATE_KEY` and verified with `PASS_PUBLIC_KEY`. Gate check-in locks the pass `FOR SHARE`, validates `status === 'active'`, matching `version`, and `valid_from..valid_to`, and admits atomically once per `Asia/Kolkata` `fest_day` via `INSERT ... ON CONFLICT (pass_id, fest_day) DO NOTHING`.
- **Auditability**: Every gate scan outcome (`admitted`, `duplicate`, `invalid`, `revoked`, `expired`) is committed to `scan_attempts`. Injected clocks exist strictly for seeding/tests and are never accepted from HTTP requests.

## Database-Level Invariants
- Append-only protection via `BEFORE UPDATE OR DELETE` triggers on `ledger_transactions`, `ledger_entries`, and `audit_logs`.
- Deferred double-entry zero-sum enforcement at commit on `ledger_transactions` and `ledger_entries`.
- GiST exclusion constraint preventing overlapping approved bookings per venue.
- Non-negative wallet balance check for all `user` and `vendor` wallets; singleton partial unique index for the `system` wallet and for active `running` rows in `proof_runs`.
- All foreign keys enforce `ON DELETE RESTRICT`.
