import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';

// Load local .env only if present; on Render/cloud platforms rely strictly on platform env vars
const rootEnv = path.resolve(process.cwd(), '../../.env');
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });
if (fs.existsSync(path.resolve(process.cwd(), '.env'))) dotenv.config();

function withNeonMigrateParams(rawUrl: string): string {
  const url = new URL(rawUrl);
  if (!url.searchParams.has('connect_timeout')) {
    url.searchParams.set('connect_timeout', '30');
  }
  if (url.hostname.includes('neon.tech') && !url.searchParams.has('sslmode')) {
    url.searchParams.set('sslmode', 'require');
  }
  return url.toString();
}

// Prefer direct (non-pooled) URLs on Neon for DDL migrations; fall back to DATABASE_URL / PROOF_DATABASE_URL
const targets: Array<{ name: string; url: string | undefined; required: boolean }> = [
  {
    name: 'fest (DIRECT_DATABASE_URL or DATABASE_URL)',
    url: process.env.DIRECT_DATABASE_URL || process.env.DATABASE_URL,
    required: true,
  },
  {
    name: 'prooflab (PROOF_DIRECT_DATABASE_URL or PROOF_DATABASE_URL)',
    url: process.env.PROOF_DIRECT_DATABASE_URL || process.env.PROOF_DATABASE_URL,
    required: true,
  },
  {
    name: 'fest_test (TEST_DATABASE_URL)',
    url: process.env.TEST_DATABASE_URL,
    required: false,
  },
];

for (const target of targets) {
  if (target.required && !target.url) {
    console.error(`Missing environment variable for ${target.name}`);
    process.exit(1);
  }
}

const prismaCli = path.resolve(process.cwd(), '../../node_modules/prisma/build/index.js');

for (const target of targets) {
  if (!target.url) continue;
  console.log(`Applying migrations to ${target.name}...`);
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    stdio: 'inherit',
    env: {
      ...process.env,
      DATABASE_URL: withNeonMigrateParams(target.url),
    },
  });
}

console.log('Migrations applied to all configured databases.');
