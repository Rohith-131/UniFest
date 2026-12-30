import { describe, expect, it } from 'vitest';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyPassword,
} from '../../src/lib/crypto.js';
import { loadEnv } from '../../src/config/env.js';

describe('crypto & env unit checks', () => {
  it('hashes and verifies passwords with argon2id', async () => {
    const hash = await hashPassword('SuperSecretFestPass123');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'SuperSecretFestPass123')).toBe(true);
    expect(await verifyPassword(hash, 'WrongPassword123')).toBe(false);
  });

  it('generates 256-bit random session tokens and deterministic SHA-256 hashes', () => {
    const t1 = generateSessionToken();
    const t2 = generateSessionToken();
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(40);
    const h1 = hashSessionToken(t1);
    expect(h1).toHaveLength(64);
    expect(h1).toBe(hashSessionToken(t1));
  });

  it('rejects invalid Ed25519 keys or short SEED_PASSWORD when DEMO_MODE=true', () => {
    expect(() =>
      loadEnv({
        DEMO_MODE: 'true',
        SEED_PASSWORD: 'short',
      })
    ).toThrow(/SEED_PASSWORD/);

    expect(() =>
      loadEnv({
        PASS_PRIVATE_KEY: 'not-a-pem-key',
      })
    ).toThrow(/PASS_PRIVATE_KEY/);
  });
});
