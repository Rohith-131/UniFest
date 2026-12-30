import type { AuthUser } from '@fest/shared';

export interface RequestAuth {
  sessionId: string;
  user: AuthUser;
}

export interface ValidatedRequestData {
  body?: unknown;
  query?: unknown;
  params?: unknown;
}

declare global {
  namespace Express {
    interface Request {
      auth?: RequestAuth;
      validated?: ValidatedRequestData;
      idempotencyKey?: string;
    }
  }
}

export {};
