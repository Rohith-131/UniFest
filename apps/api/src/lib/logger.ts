const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'password_hash',
  'token',
  'tokenhash',
  'token_hash',
  'cookie',
  'authorization',
  'pay_secret',
  'receipt_secret',
  'pass_private_key',
  'seed_password',
]);

function sanitize(value: unknown): unknown {
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitize(v);
      }
    }
    return out;
  }
  return value;
}

export const logger = {
  info(message: string, meta?: Record<string, unknown>): void {
    const payload = meta ? ` ${JSON.stringify(sanitize(meta))}` : '';
    console.log(`[INFO] ${new Date().toISOString()} ${message}${payload}`);
  },
  warn(message: string, meta?: Record<string, unknown>): void {
    const payload = meta ? ` ${JSON.stringify(sanitize(meta))}` : '';
    console.warn(`[WARN] ${new Date().toISOString()} ${message}${payload}`);
  },
  error(message: string, meta?: Record<string, unknown>): void {
    const payload = meta ? ` ${JSON.stringify(sanitize(meta))}` : '';
    console.error(`[ERROR] ${new Date().toISOString()} ${message}${payload}`);
  },
};
