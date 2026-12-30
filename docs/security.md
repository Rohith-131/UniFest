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
- **Headers & payloads**: `helmet` security headers (including CSP in production), `x-powered-by` disabled, JSON request body limit capped at `64kb`.
- **Secret hygiene**: Environment variables validated at startup with Zod (including Ed25519 key parsing). `.env` is gitignored. Structured logger redacts sensitive keys (`password`, `token`, `cookie`, secrets).

## Database-Level Invariants
- Append-only protection via `BEFORE UPDATE OR DELETE` triggers on `ledger_transactions`, `ledger_entries`, and `audit_logs`.
- Deferred double-entry zero-sum enforcement at commit on `ledger_transactions` and `ledger_entries`.
- GiST exclusion constraint preventing overlapping approved bookings per venue.
- Non-negative wallet balance check for all `user` and `vendor` wallets; singleton partial unique index for the `system` wallet and for active `running` rows in `proof_runs`.
- All foreign keys enforce `ON DELETE RESTRICT`.
