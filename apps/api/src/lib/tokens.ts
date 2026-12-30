import crypto from 'node:crypto';
import { SHORT_CODE_ALPHABET } from '@fest/shared';
import { AppError } from './errors.js';

export interface PayReqTokenPayload {
  v: 1;
  typ: 'payreq';
  rid: string;
  exp: number;
}

export interface ReceiptTokenPayload {
  v: 1;
  typ: 'receipt';
  txnId: string;
  vendorId: string;
  amount: number;
}

function signHmacToken(payload: object, secret: string): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', secret)
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

function verifyHmacTokenRaw(token: string, secret: string): unknown {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new AppError(400, 'INVALID_TOKEN', 'Malformed signed token');
  }
  const [payloadB64, sigB64] = parts;

  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(payloadB64, 'utf8')
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid token signature encoding');
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid token signature');
  }

  try {
    return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    throw new AppError(400, 'INVALID_TOKEN', 'Invalid token payload');
  }
}

export function signPayReqToken(
  payload: { rid: string; exp: number },
  paySecret: string
): string {
  const full: PayReqTokenPayload = {
    v: 1,
    typ: 'payreq',
    rid: payload.rid,
    exp: payload.exp,
  };
  return signHmacToken(full, paySecret);
}

export function verifyPayReqToken(token: string, paySecret: string): PayReqTokenPayload {
  const decoded = verifyHmacTokenRaw(token, paySecret) as Partial<PayReqTokenPayload>;
  if (
    !decoded ||
    typeof decoded !== 'object' ||
    decoded.v !== 1 ||
    decoded.typ !== 'payreq' ||
    typeof decoded.rid !== 'string' ||
    typeof decoded.exp !== 'number'
  ) {
    throw new AppError(400, 'INVALID_TOKEN_TYPE', 'Token is not a valid payment request token');
  }

  if (decoded.exp * 1000 <= Date.now()) {
    throw new AppError(409, 'PAYMENT_REQUEST_EXPIRED', 'Payment request token has expired');
  }

  return decoded as PayReqTokenPayload;
}

export function signReceiptToken(
  payload: { txnId: string; vendorId: string; amount: number },
  receiptSecret: string
): string {
  const full: ReceiptTokenPayload = {
    v: 1,
    typ: 'receipt',
    txnId: payload.txnId,
    vendorId: payload.vendorId,
    amount: payload.amount,
  };
  return signHmacToken(full, receiptSecret);
}

export function verifyReceiptToken(token: string, receiptSecret: string): ReceiptTokenPayload {
  const decoded = verifyHmacTokenRaw(token, receiptSecret) as Partial<ReceiptTokenPayload>;
  if (
    !decoded ||
    typeof decoded !== 'object' ||
    decoded.v !== 1 ||
    decoded.typ !== 'receipt' ||
    typeof decoded.txnId !== 'string' ||
    typeof decoded.vendorId !== 'string' ||
    typeof decoded.amount !== 'number' ||
    !Number.isInteger(decoded.amount) ||
    decoded.amount <= 0
  ) {
    throw new AppError(400, 'INVALID_TOKEN_TYPE', 'Token is not a valid receipt token');
  }

  return decoded as ReceiptTokenPayload;
}

export function generateShortCode(length = 8): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += SHORT_CODE_ALPHABET[crypto.randomInt(SHORT_CODE_ALPHABET.length)];
  }
  return out;
}

export function hashCanonicalRequest(payload: Record<string, unknown>): string {
  const sortedKeys = Object.keys(payload).sort();
  const canonical: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    canonical[k] = payload[k];
  }
  return crypto.createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex');
}
