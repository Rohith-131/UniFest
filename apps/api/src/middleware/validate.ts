import type { NextFunction, Request, Response } from 'express';
import type { ZodTypeAny } from 'zod';
import { AppError } from '../lib/errors.js';

interface ValidationSchemas {
  body?: ZodTypeAny;
  query?: ZodTypeAny;
  params?: ZodTypeAny;
}

export function validate(schemas: ValidationSchemas) {
  return function validateMiddleware(req: Request, _res: Response, next: NextFunction): void {
    const validated: { body?: unknown; query?: unknown; params?: unknown } = {};

    if (schemas.params) {
      const parsed = schemas.params.safeParse(req.params);
      if (!parsed.success) {
        next(
          new AppError(400, 'VALIDATION_ERROR', 'Invalid path parameters', parsed.error.flatten())
        );
        return;
      }
      validated.params = parsed.data;
    }

    if (schemas.query) {
      const parsed = schemas.query.safeParse(req.query);
      if (!parsed.success) {
        next(
          new AppError(400, 'VALIDATION_ERROR', 'Invalid query parameters', parsed.error.flatten())
        );
        return;
      }
      validated.query = parsed.data;
    }

    if (schemas.body) {
      const parsed = schemas.body.safeParse(req.body);
      if (!parsed.success) {
        next(
          new AppError(400, 'VALIDATION_ERROR', 'Invalid request body', parsed.error.flatten())
        );
        return;
      }
      validated.body = parsed.data;
    }

    req.validated = validated;
    next();
  };
}
