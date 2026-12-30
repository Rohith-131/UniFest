import type { NextFunction, Request, Response } from 'express';
import { AppError } from '../lib/errors.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function createOriginGuard(allowedOrigin: string) {
  const expectedOrigin = new URL(allowedOrigin).origin;

  return function originGuard(req: Request, _res: Response, next: NextFunction): void {
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      next();
      return;
    }

    const originHeader = req.get('origin');
    if (originHeader !== undefined) {
      if (originHeader !== expectedOrigin) {
        next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Cross-origin request rejected'));
        return;
      }
      next();
      return;
    }

    const refererHeader = req.get('referer');
    if (refererHeader !== undefined) {
      try {
        const refererOrigin = new URL(refererHeader).origin;
        if (refererOrigin !== expectedOrigin) {
          next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Cross-origin referer rejected'));
          return;
        }
      } catch {
        next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Invalid referer header'));
        return;
      }
      next();
      return;
    }

    const secFetchSite = req.get('sec-fetch-site');
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      next(new AppError(403, 'ORIGIN_NOT_ALLOWED', 'Cross-site request rejected'));
      return;
    }

    next();
  };
}
