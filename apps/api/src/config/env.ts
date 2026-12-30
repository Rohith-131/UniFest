import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

const rootEnv = path.resolve(process.cwd(), '../../.env');
if (fs.existsSync(rootEnv)) dotenv.config({ path: rootEnv });
if (fs.existsSync(path.resolve(process.cwd(), '.env'))) dotenv.config();

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

function isValidEd25519PrivateKey(pem: string): boolean {
  try {
    const key = crypto.createPrivateKey(normalizePem(pem));
    return key.asymmetricKeyType === 'ed25519';
  } catch {
    return false;
  }
}

function isValidEd25519PublicKey(pem: string): boolean {
  try {
    const key = crypto.createPublicKey(normalizePem(pem));
    return key.asymmetricKeyType === 'ed25519';
  } catch {
    return false;
  }
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    APP_ORIGIN: z
      .string()
      .url()
      .transform((u) => new URL(u).origin),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    PROOF_DATABASE_URL: z.string().min(1, 'PROOF_DATABASE_URL is required'),
    DIRECT_DATABASE_URL: z.string().min(1).optional(),
    PROOF_DIRECT_DATABASE_URL: z.string().min(1).optional(),
    TEST_DATABASE_URL: z.string().min(1).optional(),
    DB_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(5),
    PROOF_LAB_ENABLED: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    FEST_START_DATE: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'FEST_START_DATE must be YYYY-MM-DD')
      .optional(),
    FEST_END_DATE: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'FEST_END_DATE must be YYYY-MM-DD')
      .optional(),
    DEMO_MODE: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    SEED_PASSWORD: z.string().optional(),
    PAY_SECRET: z.string().min(32, 'PAY_SECRET must be at least 32 characters'),
    RECEIPT_SECRET: z.string().min(32, 'RECEIPT_SECRET must be at least 32 characters'),
    PASS_PRIVATE_KEY: z
      .string()
      .min(1)
      .refine(isValidEd25519PrivateKey, 'PASS_PRIVATE_KEY must be a valid Ed25519 private key PEM')
      .transform(normalizePem),
    PASS_PUBLIC_KEY: z
      .string()
      .min(1)
      .refine(isValidEd25519PublicKey, 'PASS_PUBLIC_KEY must be a valid Ed25519 public key PEM')
      .transform(normalizePem),
  })
  .superRefine((data, ctx) => {
    if (data.DEMO_MODE && (!data.SEED_PASSWORD || data.SEED_PASSWORD.length < 10)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['SEED_PASSWORD'],
        message: 'SEED_PASSWORD (min 10 chars) is required when DEMO_MODE=true',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function loadEnv(overrides?: Partial<Record<string, string | undefined>>): AppEnv {
  const source = overrides ? { ...process.env, ...overrides } : process.env;
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}
