import path from 'node:path';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const targets: Array<{ name: string; url: string | undefined; required: boolean }> = [
  { name: 'fest (DATABASE_URL)', url: process.env.DATABASE_URL, required: true },
  { name: 'prooflab (PROOF_DATABASE_URL)', url: process.env.PROOF_DATABASE_URL, required: true },
  { name: 'fest_test (TEST_DATABASE_URL)', url: process.env.TEST_DATABASE_URL, required: false },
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
      DATABASE_URL: target.url,
    },
  });
}

console.log('Migrations applied to all configured databases.');
