# System Architecture — Campus Fest Management Platform

This document describes the **as-built** architecture of the Campus Fest Management Platform (PERN + TypeScript modular monolith).

---

## 1. System Diagram

```mermaid
flowchart TD
  subgraph Clients["Client Browsers (360px Mobile & Desktop)"]
    S["Student (Bottom Tabs + Scan + Wallet + Pass)"]
    V["Vendor (Keypad Charge + Receipt Verify + Sales)"]
    C["Club Lead (Availability + Bookings + Guests)"]
    A["Admin (Dashboard + Approvals + Users + Guests + Proof Lab)"]
    G["Gate Operator (checkin:scan -> /gate)"]
    GP["Public Guest (/guest/:linkToken)"]
  end

  subgraph WebApp["React 19 SPA (Vite + Tailwind v4 + TanStack Query)"]
    UI["Role Layouts, RequireAccess Guard, QR Render/Scan, Recharts"]
  end

  subgraph Server["Express 5 Modular Monolith (Single Origin in Production)"]
    MW["Helmet + Trust Proxy(1) + Origin Guard + Rate Limit + Cookie Session + RBAC + Zod"]
    M1["auth & admin modules"]
    M2["bookings & venues module"]
    M3["wallet & double-entry ledger"]
    M4["payment-requests & receipts/reversals"]
    M5["guests, invitations & Ed25519 passes"]
    M6["checkins & dashboard SQL"]
    PL["Proof Lab Runner (prooflab:run)"]
  end

  subgraph Databases["PostgreSQL 17 (Local or Neon SSL)"]
    DB1[("fest (Main Production DB — 26 tables)")]
    DB2[("prooflab (Isolated Sandbox DB — 26 tables)")]
  end

  Clients --> UI
  UI -->|"Same-origin /api (Vite proxy in dev)"| MW
  MW --> M1 & M2 & M3 & M4 & M5 & M6
  MW --> PL
  M1 & M2 & M3 & M4 & M5 & M6 -->|"Prisma Client (pooled)"| DB1
  PL -->|"Separate Prisma Client + silent events"| DB2
```

---

## 2. Entity-Relationship Diagram (Core Domains)

```mermaid
erDiagram
  roles ||--o{ users : "assigns"
  roles ||--o{ role_permissions : "grants"
  permissions ||--o{ role_permissions : "mapped"
  users ||--o{ user_permissions : "overrides"
  permissions ||--o{ user_permissions : "granted"
  users ||--o{ sessions : "authenticates"
  users ||--o| clubs : "owns"
  users ||--o| vendors : "owns"
  users ||--o| wallets : "holds"

  venues ||--o{ bookings : "scheduled"
  clubs ||--o{ bookings : "requests"
  bookings ||--o| events : "backs"
  clubs ||--o{ events : "hosts"
  events ||--o{ event_registrations : "registers"
  users ||--o{ event_registrations : "attends"

  wallets ||--o{ ledger_entries : "records"
  ledger_transactions ||--o{ ledger_entries : "balances"
  ledger_transactions ||--o| ledger_transactions : "reverses"
  users ||--o{ topup_intents : "initiates"
  ledger_transactions ||--o| topup_intents : "settles"
  vendors ||--o{ payment_requests : "issues"
  users ||--o{ payment_requests : "pays"
  ledger_transactions ||--o| payment_requests : "settles"

  guests ||--o{ guest_invitations : "invited"
  clubs ||--o{ guest_invitations : "hosts"
  guest_invitations ||--o{ itinerary_items : "schedules"
  guest_invitations ||--o| passes : "issues"
  users ||--o| passes : "issues"
  passes ||--o{ checkins : "admits"
  passes ||--o{ scan_attempts : "logs"
```

*(Also present in the 26-table schema: `notifications`, append-only `audit_logs`, and `proof_runs` used exclusively in `prooflab`.)*

---

## 3. Database Schema & Database-Level Protections

All 26 tables live in `apps/api/prisma/schema.prisma`, with hand-reviewed migrations (`20261230000000_init` and additive `20261230010000_add_pass_short_code`). Every foreign key enforces `ON DELETE RESTRICT`, timestamps are `TIMESTAMPTZ(6)` UTC, money is integer `BIGINT` paise, and case-insensitive emails/names use `CITEXT`.

| Protection | Mechanism | Guarantee |
| --- | --- | --- |
| Extensions | `btree_gist`, `citext` | GiST range exclusion and case-insensitive unique emails/names |
| Booking exclusivity | `EXCLUDE USING gist (venue_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status = 'approved')` | Impossible for two approved bookings to overlap on the same venue (`23P01` -> `409 BOOKING_CONFLICT`) |
| Non-negative wallets | `CHECK (kind = 'system' OR balance >= 0)` + singleton partial unique index on `kind = 'system'` | Student and vendor balances can never drop below zero |
| Append-only ledger & audit | `BEFORE UPDATE OR DELETE` triggers on `ledger_transactions`, `ledger_entries`, `audit_logs` | Financial and audit history cannot be altered or deleted |
| Zero-sum ledger | `DEFERRABLE INITIALLY DEFERRED` constraint triggers on `ledger_transactions` and `ledger_entries` | Every committed transaction must have `>= 2` entries summing to `0` |
| Payment consistency | `CHECK` constraints on `payment_requests` paid fields, `collected_at`, and reversal `reverses_id` | Paid rows always link payer + timestamp + transaction; collected requires paid |
| Daily single entry | `UNIQUE (pass_id, fest_day)` on `checkins` + unique `passes.short_code` | Each pass admits at most once per `Asia/Kolkata` fest day |
| Single Proof Lab run | Partial unique index `proof_runs_single_running_idx` (`WHERE status = 'running'`) | Only one sandbox simulation runs at a time |

---

## 4. Technology Choices & Reasons

- **Modular Monolith (Express 5 + React 19 + TypeScript 5.9)**: Single deployable origin removes CORS complexity, enables strict `SameSite=Lax` cookies and `Origin` CSRF checks, and fits comfortably on a single Render Free web service with zero Redis/queue overhead.
- **PostgreSQL 17 + Prisma 6 (`6.19.3`)**: PostgreSQL provides GiST exclusion constraints, deferred constraint triggers, `FOR UPDATE`/`FOR SHARE` row locking, and `ON CONFLICT` atomicity. Prisma 6 gives typed queries and clean `migrate deploy` across `fest`, `prooflab`, and `fest_test` without driver-adapter complexity.
- **Zod + React Hook Form + TanStack Query**: Shared strict Zod schemas in `@fest/shared` validate both UI forms and API inputs; TanStack Query handles 2s vendor payment polling and 5s admin dashboard polling without SSE/WebSocket state overhead.
- **Cryptography (`argon2`, Node `crypto`)**: `argon2id` for passwords; SHA-256 hashes for 256-bit session and invitation tokens; HMAC-SHA256 (`timingSafeEqual`) for payment request and receipt QR tokens; Ed25519 asymmetric signatures for fest entry passes.
- **Frontend UI**: Tailwind CSS v4 mapped to CSS variable design tokens (light theme, bundled Inter Variable font), Radix Dialog + shadcn/ui primitives, `qrcode` + `html5-qrcode`, and `recharts` for the dashboard chart.

---

## 5. Transaction & Concurrency Design

- **Isolation & Retries**: All mutating workflows run inside `withRetryTx` (`READ COMMITTED`, `maxWait: 20s`, `timeout: 30s`, up to 3 jittered retries on PostgreSQL `40P01` deadlock / `40001` serialization failure).
- **Deterministic Lock Ordering**: Multi-wallet operations lock wallets via `SELECT ... FROM wallets WHERE id = ANY(...) ORDER BY id ASC FOR UPDATE` to prevent circular deadlocks.
- **Conditional Updates**: Student/vendor debits execute `UPDATE wallets SET balance = balance - $amount WHERE id = $id AND balance >= $amount`; payment claims execute a single conditional `UPDATE payment_requests ... WHERE status = 'pending' AND expires_at > now() AND amount = $expected`; receipt collection executes `UPDATE payment_requests SET collected_at = now() WHERE id = $id AND collected_at IS NULL`.
- **Verify vs. Reversal Serialization**: Both `POST /api/receipts/verify` and `POST /api/payments/:id/reverse` lock the exact same `payment_requests` row (`FOR UPDATE`) first, guaranteeing linearizable outcomes (verified-then-reversed is permitted; verification after reversal always fails with `409 PAYMENT_REVERSED`).
- **Idempotency**: Top-up confirmation, payment authorisation, and payment reversal require an `Idempotency-Key` UUID header. `INSERT INTO ledger_transactions ... ON CONFLICT (initiated_by, idempotency_key) DO NOTHING` serializes concurrent duplicate keys; matching canonical request hashes return the original result/receipt, while mismatched hashes return `409 IDEMPOTENCY_CONFLICT`.
- **Service Dependency Injection**: Booking, wallet, payment, receipt, guest, and check-in services accept `(prisma, events, config)` parameters, allowing Proof Lab to run identical production code against `prooflab` with zero impact on `fest`.
