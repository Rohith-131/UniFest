import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../lib/errors.js';

const uuidSchema = z.string().uuid();

export function requireIdempotencyKey(req: Request, _res: Response, next: NextFunction): void {
  const raw = req.get('idempotency-key');
  if (!raw) {
    next(new AppError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key header (UUID) is required'));
    return;
  }

  const parsed = uuidSchema.safeParse(raw.trim());
  if (!parsed.success) {
    next(new AppError(400, 'INVALID_IDEMPOTENCY_KEY', 'Idempotency-Key header must be a valid UUID'));
    return;
  }

  req.idempotencyKey = parsed.data;
  next();
}
