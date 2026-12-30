#!/usr/bin/env node
/**
 * Dependency-free HTTP load test against the real Express API backed by fest_test.
 * Runs:
 *  1) 200 concurrent authenticated GET reads (/api/venues + /api/admin/dashboard)
 *  2) 50 concurrent student payment authorisations (50 distinct ₹20 payment requests)
 *
 * Usage: node scripts/load-test.mjs
 * Requires: npm run build already run, and TEST_DATABASE_URL set in .env (pointing to /fest_test).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const ROOT = process.cwd();
const PORT = 3099;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const LOAD_PASSWORD = 'LoadTestPassword!2026';

function loadEnvMap() {
  const map = { ...process.env };
  const envFile = path.join(ROOT, '.env');
  if (fs.existsSync(envFile)) {
    for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m && !map[m[1]]) {
        map[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
      }
    }
  }
  return map;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

async function waitForHealth(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not become healthy in time');
}

async function login(email) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: BASE_URL },
    body: JSON.stringify({ email, password: LOAD_PASSWORD }),
  });
  if (!res.ok) throw new Error(`Login failed for ${email}: ${res.status}`);
  const setCookie = res.headers.get('set-cookie') || '';
  return setCookie.split(';')[0];
}

async function main() {
  const envMap = loadEnvMap();
  const testUrl = envMap.TEST_DATABASE_URL;
  if (!testUrl || new URL(testUrl).pathname !== '/fest_test') {
    throw new Error('TEST_DATABASE_URL must point to /fest_test');
  }

  // 1. Reset & seed fest_test cleanly via demo-reset
  const tsxCli = path.join(ROOT, 'node_modules/tsx/dist/cli.mjs');
  execFileSync(process.execPath, [tsxCli, 'prisma/demo-reset.ts'], {
    cwd: path.join(ROOT, 'apps/api'),
    stdio: 'pipe',
    env: {
      ...envMap,
      DATABASE_URL: testUrl,
      DIRECT_DATABASE_URL: testUrl,
      DEMO_MODE: 'true',
      SEED_PASSWORD: LOAD_PASSWORD,
    },
  });

  // 2. Start built Express server against fest_test
  const server = spawn(process.execPath, [path.join(ROOT, 'apps/api/dist/server.js')], {
    cwd: path.join(ROOT, 'apps/api'),
    stdio: 'pipe',
    env: {
      ...envMap,
      NODE_ENV: 'production',
      PORT: String(PORT),
      APP_ORIGIN: BASE_URL,
      DATABASE_URL: testUrl,
      DB_POOL_SIZE: '25',
      DEMO_MODE: 'true',
      SEED_PASSWORD: LOAD_PASSWORD,
    },
  });

  try {
    await waitForHealth();

    const adminCookie = await login('admin@fest.test');
    const studentCookie = await login('student1@fest.test');

    // Top up student1 with ₹2,000 extra so 50 x ₹20 = ₹1,000 payments all have funds
    const topupRes = await fetch(`${BASE_URL}/api/wallet/topups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: BASE_URL, Cookie: studentCookie },
      body: JSON.stringify({ amount: 200000 }),
    });
    const topupJson = await topupRes.json();
    await fetch(`${BASE_URL}/api/wallet/topups/${topupJson.data.intent.id}/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: BASE_URL,
        Cookie: studentCookie,
        'Idempotency-Key': crypto.randomUUID(),
      },
      body: JSON.stringify({ outcome: 'success' }),
    });

    // --- Test 1: 200 concurrent HTTP reads ---
    const readStart = performance.now();
    const readResults = await Promise.all(
      Array.from({ length: 200 }, async (_, i) => {
        const endpoint = i % 2 === 0 ? '/api/venues' : '/api/admin/dashboard';
        const t0 = performance.now();
        const res = await fetch(`${BASE_URL}${endpoint}`, {
          headers: { Cookie: adminCookie },
        });
        await res.text();
        return { ok: res.ok, status: res.status, latencyMs: performance.now() - t0 };
      })
    );
    const readDurationMs = Math.round(performance.now() - readStart);
    const readLatencies = readResults.map((r) => r.latencyMs).sort((a, b) => a - b);
    const readOk = readResults.filter((r) => r.ok).length;

    // --- Test 2: 50 concurrent HTTP payments (50 distinct ₹20 requests for vendor1 & vendor2) ---
    // Insert 50 pending ₹20 requests directly in fest_test so vendor auto-cancel does not cancel them
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient({ datasources: { db: { url: testUrl } } });
    const vendors = await prisma.vendor.findMany({
      where: { owner: { status: 'active' } },
      orderBy: { stallName: 'asc' },
    });
    const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    const randCode = () =>
      Array.from({ length: 8 }, () => alphabet[crypto.randomInt(alphabet.length)]).join('');

    const paymentRequests = [];
    for (let i = 0; i < 50; i += 1) {
      const pr = await prisma.paymentRequest.create({
        data: {
          vendorId: vendors[i % vendors.length].id,
          amount: 2000n,
          note: `Load Pay #${i + 1}`,
          createKey: crypto.randomUUID(),
          shortCode: randCode(),
          expiresAt: new Date(Date.now() + 300_000),
          status: 'pending',
        },
      });
      paymentRequests.push({ id: pr.id, shortCode: pr.shortCode });
    }

    const payStart = performance.now();
    const payResults = await Promise.all(
      paymentRequests.map(async (pr) => {
        const t0 = performance.now();
        const res = await fetch(`${BASE_URL}/api/payment-requests/${pr.id}/authorise`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: BASE_URL,
            Cookie: studentCookie,
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ shortCode: pr.shortCode, expectedAmount: 2000 }),
        });
        await res.text();
        return { ok: res.ok, status: res.status, latencyMs: performance.now() - t0 };
      })
    );
    const payDurationMs = Math.round(performance.now() - payStart);
    const payLatencies = payResults.map((r) => r.latencyMs).sort((a, b) => a - b);
    const payOk = payResults.filter((r) => r.ok).length;

    // Verify ledger integrity after load
    const unbalanced = await prisma.$queryRaw`
      SELECT COUNT(*) AS cnt FROM (
        SELECT lt.id FROM ledger_transactions lt
        LEFT JOIN ledger_entries le ON le.transaction_id = lt.id
        GROUP BY lt.id HAVING COALESCE(SUM(le.amount), 0) <> 0
      ) t
    `;
    const mismatched = await prisma.$queryRaw`
      SELECT COUNT(*) AS cnt FROM (
        SELECT w.id FROM wallets w
        LEFT JOIN ledger_entries le ON le.wallet_id = w.id
        GROUP BY w.id, w.balance HAVING w.balance <> COALESCE(SUM(le.amount), 0)
      ) t
    `;
    await prisma.$disconnect();

    const summary = {
      environment: 'Local PostgreSQL 17 (fest_test), Node.js v24, DB_POOL_SIZE=25',
      reads200: {
        total: 200,
        succeeded: readOk,
        failed: 200 - readOk,
        durationMs: readDurationMs,
        medianMs: percentile(readLatencies, 50),
        p95Ms: percentile(readLatencies, 95),
        maxMs: Math.round(readLatencies[readLatencies.length - 1] || 0),
        rps: Number(((200 / readDurationMs) * 1000).toFixed(1)),
      },
      payments50: {
        total: 50,
        succeeded: payOk,
        failed: 50 - payOk,
        durationMs: payDurationMs,
        medianMs: percentile(payLatencies, 50),
        p95Ms: percentile(payLatencies, 95),
        maxMs: Math.round(payLatencies[payLatencies.length - 1] || 0),
        tps: Number(((50 / payDurationMs) * 1000).toFixed(1)),
      },
      integrity: {
        unbalancedTransactions: Number(unbalanced[0].cnt),
        mismatchedWallets: Number(mismatched[0].cnt),
      },
    };

    console.log(JSON.stringify(summary, null, 2));
    if (readOk !== 200 || payOk !== 50 || summary.integrity.unbalancedTransactions !== 0 || summary.integrity.mismatchedWallets !== 0) {
      process.exitCode = 1;
    }
  } finally {
    server.kill('SIGTERM');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
