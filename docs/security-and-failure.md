# Security & Failure Analysis

## 1. Fraud Prevention

- **Two-QR Explicit Authorisation**: Vendors can only issue `payment_requests` (`payment:request`); they have no API path to debit a student wallet. Students resolve the token or 8-char short code against the database, review the stall name, location, amount, and post-payment balance, and explicitly authorise (`payment:authorise`) with `expectedAmount`.
- **Cryptographic Token Binding**: Payment requests (`PAY_SECRET`, 120s TTL, `typ: "payreq"`) and receipts (`RECEIPT_SECRET`, `typ: "receipt"`, bound to `txnId`, `vendorId`, `amount`) use HMAC-SHA256 verified with `crypto.timingSafeEqual`. Entry passes use Ed25519 asymmetric signatures (`PASS_PRIVATE_KEY`/`PASS_PUBLIC_KEY`, `typ: "pass"`, bound to `passId` and `ver`). Forged, expired, wrong-type, wrong-stall, and outdated-version tokens are rejected server-side.
- **Single-Use Receipts & Passes**: Receipt verification locks `payment_requests FOR UPDATE`, rejects reversed payments, and atomically stamps `collected_at WHERE collected_at IS NULL` (second scan returns `409 ALREADY_COLLECTED` with the original timestamp). Gate check-ins lock `passes FOR SHARE` and use `INSERT ... ON CONFLICT (pass_id, fest_day) DO NOTHING`, recording every scan outcome in `scan_attempts`.
- **Privilege & Account Controls**: Passwords use `argon2id`; session and guest invitation links store only SHA-256 hashes of 256-bit random tokens; cookies are `HttpOnly`, `SameSite=Lax`, `Secure` in production; `Origin` header validation blocks cross-origin mutations; failed logins and public guest links are rate-limited; freezing an account deletes all active sessions in the same transaction; cross-owner reads/mutations return `404`; every admin/financial/gate action writes to the append-only `audit_logs` table.

## 2. Concurrency & Race Protection

All critical races are enforced at the PostgreSQL layer and proven under 50-way concurrency in Proof Lab (`prooflab` sandbox):
- **Room double-booking**: GiST exclusion constraint on `bookings` guarantees 1 approval out of 50 parallel overlapping approvals (`23P01` -> `409 BOOKING_CONFLICT`).
- **Double-spend & multi-payer contention**: Ascending-UUID wallet `FOR UPDATE` locks + conditional `WHERE balance >= amount` debits + conditional `payment_requests` claim guarantee exact single settlement and zero negative balances; insufficient funds rolls back the entire transaction and leaves the request pending.
- **Verify vs. Reversal race**: Both lock the same `payment_requests` row first, preventing receipt collection after reversal.

## 3. Crowd-Peak Load (Measured Local Benchmark)

Measured using `node scripts/load-test.mjs` against the built production Express server on **local PostgreSQL 17 (`fest_test`, Node `v24.18.0`, `DB_POOL_SIZE=25`)** — *local benchmark only, not hosted Render/Neon production numbers*:

| Workload (Local `fest_test`) | Concurrency | Success / Fail | Total Time | Median | P95 | Throughput | Post-Load Integrity |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Authenticated Reads (`/api/venues` + `/api/admin/dashboard`) | 200 parallel | **200 / 0** | 375 ms | 336 ms | 370 ms | **533.3 req/s** | N/A (read-only) |
| Student Payment Authorisations (`₹20` each) | 50 parallel | **50 / 0** | 281 ms | 162 ms | 270 ms | **177.9 tx/s** | 0 unbalanced tx, 0 wallet mismatches |

On Render Free + Neon Free (`DB_POOL_SIZE=5` with Neon PgBouncer `-pooler`), requests beyond 5 active queries queue inside Prisma (`pool_timeout=30s`) and PgBouncer rather than failing, though latency will be higher due to WAN RTT and shared free-tier CPU.

## 4. Network Drops & Client Recovery

- **Idempotent Retries**: Every top-up confirmation, payment authorisation, and reversal carries a client-generated `Idempotency-Key` UUID. If a student's phone drops mid-response and retries with the same key, PostgreSQL's `ON CONFLICT (initiated_by, idempotency_key)` returns the original transaction and identical signed receipt without double-charging. Reusing a key with different parameters returns `409 IDEMPOTENCY_CONFLICT`.
- **Polling Resilience**: Vendor charge screens poll every 2s (`GET /api/payment-requests/:id`) and never display success before server confirmation. Admin Dashboard polls every 5s and displays a clear `"Connection lost"` banner with last-known data and retry if network fails.

## 5. Honest Limitations

- **No offline payments**: Payments and gate check-ins require live server/database connectivity; offline store-and-forward is intentionally unsupported to prevent double-spend.
- **Mock top-up gateway**: Wallet funding uses a simulated gateway (`success`/`fail`); no real UPI/card PSP integration is wired.
- **Free-tier cold starts**: Render Free spins down after 15 minutes idle and Neon Free suspends compute; first request after idle takes ~25–50s (`connect_timeout=30` prevents premature failures).
- **Camera scanning**: Relies on `html5-qrcode` in HTTPS browser contexts; camera-denied or camera-less devices fall back to the 8-character short code. Physical phone rear-camera scanning was not verified in headless desktop testing.
- **Deferred modules**: Event registration (`/student/events`, `/club/events`), venue CRUD UI (`/admin/venues`), and full Audit Log browser UI (`/admin/audit`) remain placeholder screens (`"Not available yet"`), though their database tables and audit log writes are live.
