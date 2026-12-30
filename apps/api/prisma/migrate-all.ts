import path from 'node:path';
import { execFileSync } from 'node:child_process';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

const targets: Array<{ name: string; url: string | undefined }> = [
  { name: 'fest (DATABASE_URL)', url: process.env.DATABASE_URL },
  { name: 'prooflab (PROOF_DATABASE_URL)', url: process.env.PROOF_DATABASE_URL },
];

for (const target of targets) {
  if (!target.url) {
    console.error(`Missing environment variable for ${target.name}`);
    process.exit(1);
  }
}

const prismaBin =
  process.platform === 'win32'
    ? path.resolve(process.cwd(), '../../node_modules/.bin/prisma.cmd')
    : path.resolve(process.cwd(), '../../node_modules/.bin/prisma');

for (const target of targets) {
  console.log(`Applying migrations to ${target.name}...`);
  execFileSync(prismaBin, ['migrate', 'deploy'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      DATABASE_URL: target.url,
    },
  });
}

console.log('Migrations applied to all configured databases.');
