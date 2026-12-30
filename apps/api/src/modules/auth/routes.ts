import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { PrismaClient } from '@prisma/client';
import { loginSchema, registerSchema, type LoginInput, type RegisterInput } from '@fest/shared';
import type { AppEnv } from '../../config/env.js';
import { SESSION_COOKIE_NAME, SESSION_TTL_MS } from '../../lib/crypto.js';
import { createRequireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { createAuthService } from './service.js';

export interface AuthRouterOptions {
  prisma: PrismaClient;
  env: AppEnv;
  loginRateLimitMax?: number;
}

function setSessionCookie(
  res: Parameters<Parameters<Router['post']>[1]>[1],
  token: string,
  isProduction: boolean
) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    path: '/',
    maxAge: SESSION_TTL_MS,
  });
}

export function createAuthRouter({ prisma, env, loginRateLimitMax }: AuthRouterOptions): Router {
  const router = Router();
  const authService = createAuthService(prisma);
  const requireAuth = createRequireAuth(prisma);
  const isProduction = env.NODE_ENV === 'production';

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: loginRateLimitMax ?? 20,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many failed login attempts. Please wait and try again.',
        },
      });
    },
  });

  router.post('/register', validate({ body: registerSchema }), async (req, res) => {
    const input = req.validated!.body as RegisterInput;
    const result = await authService.register(input);

    if (result.sessionToken) {
      setSessionCookie(res, result.sessionToken, isProduction);
    }

    res.status(201).json({
      data: {
        user: result.user,
        pendingApproval: result.pendingApproval,
      },
    });
  });

  router.post('/login', loginLimiter, validate({ body: loginSchema }), async (req, res) => {
    const input = req.validated!.body as LoginInput;
    const result = await authService.login(input);

    setSessionCookie(res, result.sessionToken, isProduction);

    res.status(200).json({
      data: {
        user: result.user,
      },
    });
  });

  router.post('/logout', async (req, res) => {
    const rawToken = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string'
      ? req.cookies[SESSION_COOKIE_NAME]
      : undefined;

    await authService.logout(rawToken);

    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isProduction,
      path: '/',
    });

    res.status(200).json({
      data: { loggedOut: true },
    });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.status(200).json({
      data: {
        user: req.auth!.user,
      },
    });
  });

  return router;
}
