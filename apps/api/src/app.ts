import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router, type Express } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import type { PrismaClient } from '@prisma/client';
import { ALL_PERMISSIONS, type PublicConfig } from '@fest/shared';
import type { AppEnv } from './config/env.js';
import { domainEvents, type EventPublisher } from './events/bus.js';
import { AppError } from './lib/errors.js';
import { createRequireAuth, requirePermission } from './middleware/auth.js';
import { errorHandler } from './middleware/error-handler.js';
import { createOriginGuard } from './middleware/origin.js';
import { createAuthRouter } from './modules/auth/routes.js';
import { createAdminRouter } from './modules/admin/routes.js';
import { createBookingsRouter, createVenuesRouter } from './modules/bookings/routes.js';
import { createWalletRouter } from './modules/wallet/routes.js';
import { createPaymentRequestsRouter } from './modules/payments/routes.js';
import { createPaymentsRouter, createReceiptsRouter } from './modules/receipts/routes.js';
import {
  createInvitationsRouter,
  createMePassRouter,
  createPublicGuestRouter,
} from './modules/guests/routes.js';
import { createCheckinsRouter } from './modules/checkins/routes.js';
import { createDashboardRouter } from './modules/dashboard/routes.js';
import { createProofLabRouter } from './modules/prooflab/routes.js';
import { isSameDatabaseTarget } from './modules/prooflab/service.js';
import { createPrismaClient } from './db/prisma.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CreateAppOptions {
  prisma: PrismaClient;
  proofPrisma?: PrismaClient | null;
  env: AppEnv;
  events?: EventPublisher;
  loginRateLimitMax?: number;
  enableTestPermissionRoutes?: boolean;
}

const DEMO_CONFIG_ACCOUNTS: NonNullable<PublicConfig['demoAccounts']> = [
  { role: 'student', email: 'student1@fest.test', label: 'Student (Gate)', status: 'active', note: 'Has gate grant' },
  { role: 'student', email: 'student2@fest.test', label: 'Student', status: 'active' },
  { role: 'club', email: 'club1@fest.test', label: 'Club', status: 'active' },
  { role: 'vendor', email: 'vendor1@fest.test', label: 'Vendor', status: 'active' },
  { role: 'vendor', email: 'vendor3@fest.test', label: 'Pending Vendor', status: 'pending' },
  { role: 'admin', email: 'admin@fest.test', label: 'Admin', status: 'active' },
];

export function createApp(options: CreateAppOptions): Express {
  const {
    prisma,
    env,
    events = domainEvents,
    loginRateLimitMax,
    enableTestPermissionRoutes,
  } = options;
  const app = express();

  app.disable('x-powered-by');
  // Single hosting reverse proxy: enables accurate req.ip for rate-limiting and Secure cookies behind HTTPS proxy
  app.set('trust proxy', 1);
  app.set('json replacer', (_key: string, value: unknown) =>
    typeof value === 'bigint' ? value.toString() : value
  );

  app.use(
    helmet({
      contentSecurityPolicy:
        env.NODE_ENV === 'production'
          ? {
              directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", 'data:'],
                fontSrc: ["'self'", 'data:'],
                connectSrc: ["'self'"],
              },
            }
          : false,
    })
  );

  app.use(cookieParser());
  app.use(express.json({ limit: '64kb' }));

  // API router with origin protection on state-changing requests
  const apiRouter = Router();
  apiRouter.use(createOriginGuard(env.APP_ORIGIN));

  apiRouter.get('/health', (_req, res) => {
    res.status(200).json({ data: { status: 'ok', uptimeSec: Math.floor(process.uptime()) } });
  });

  apiRouter.get('/health/ready', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.status(200).json({ data: { status: 'ready', db: 'ok' } });
    } catch {
      res.status(503).json({
        error: { code: 'DB_UNAVAILABLE', message: 'Database connection check failed' },
      });
    }
  });

  apiRouter.get('/config', (_req, res) => {
    const config: PublicConfig = env.DEMO_MODE
      ? { demoMode: true, demoAccounts: DEMO_CONFIG_ACCOUNTS }
      : { demoMode: false };
    res.status(200).json({ data: config });
  });

  apiRouter.use('/auth', createAuthRouter({ prisma, env, loginRateLimitMax }));
  apiRouter.use('/admin', createAdminRouter(prisma));
  apiRouter.use('/admin', createDashboardRouter(prisma));

  const resolvedProofPrisma =
    options.proofPrisma !== undefined
      ? options.proofPrisma
      : env.PROOF_LAB_ENABLED && !isSameDatabaseTarget(env.DATABASE_URL, env.PROOF_DATABASE_URL)
        ? createPrismaClient(env.PROOF_DATABASE_URL, env.DB_POOL_SIZE)
        : null;

  apiRouter.use(
    '/admin/proof',
    createProofLabRouter(prisma, resolvedProofPrisma, {
      enabled: env.PROOF_LAB_ENABLED,
      databaseUrl: env.DATABASE_URL,
      proofDatabaseUrl: env.PROOF_DATABASE_URL,
      poolSize: env.DB_POOL_SIZE,
      paySecret: env.PAY_SECRET,
      receiptSecret: env.RECEIPT_SECRET,
      passPrivateKey: env.PASS_PRIVATE_KEY,
      passPublicKey: env.PASS_PUBLIC_KEY,
      festStartDate: env.FEST_START_DATE,
      festEndDate: env.FEST_END_DATE,
    })
  );
  apiRouter.use('/venues', createVenuesRouter(prisma, events));
  apiRouter.use('/bookings', createBookingsRouter(prisma, events));
  apiRouter.use('/wallet', createWalletRouter(prisma, events, env.RECEIPT_SECRET));
  apiRouter.use(
    '/payment-requests',
    createPaymentRequestsRouter(prisma, events, {
      paySecret: env.PAY_SECRET,
      receiptSecret: env.RECEIPT_SECRET,
    })
  );
  apiRouter.use('/receipts', createReceiptsRouter(prisma, events, env.RECEIPT_SECRET));
  apiRouter.use('/payments', createPaymentsRouter(prisma, events, env.RECEIPT_SECRET));

  const guestConfig = {
    passPrivateKey: env.PASS_PRIVATE_KEY,
    festStartDate: env.FEST_START_DATE,
    festEndDate: env.FEST_END_DATE,
  };
  apiRouter.use('/invitations', createInvitationsRouter(prisma, events, guestConfig));
  apiRouter.use('/guest', createPublicGuestRouter(prisma, events, guestConfig));
  apiRouter.use('/me', createMePassRouter(prisma, events, guestConfig));
  apiRouter.use('/checkins', createCheckinsRouter(prisma, events, env.PASS_PUBLIC_KEY));

  // Test-only permission routes — strictly gated so they NEVER ship in dev or production
  if (enableTestPermissionRoutes === true && env.NODE_ENV === 'test') {
    const testPermRouter = Router();
    const requireAuth = createRequireAuth(prisma);
    for (const permissionCode of ALL_PERMISSIONS) {
      const routePath = `/${permissionCode.replace(':', '/')}`;
      testPermRouter.get(
        routePath,
        requireAuth,
        requirePermission(permissionCode),
        (req, res) => {
          res.status(200).json({
            data: {
              permission: permissionCode,
              userId: req.auth!.user.id,
            },
          });
        }
      );
    }
    apiRouter.use('/__test/permissions', testPermRouter);
  }

  // Catch unmatched /api routes as structured JSON 404
  apiRouter.use((_req, _res, next) => {
    next(new AppError(404, 'NOT_FOUND', 'API endpoint not found'));
  });

  app.use('/api', apiRouter);

  // In production, Express serves the built React app on one origin
  if (env.NODE_ENV === 'production') {
    const webDistPath = path.resolve(__dirname, '../../web/dist');
    const indexHtmlPath = path.join(webDistPath, 'index.html');
    if (fs.existsSync(indexHtmlPath)) {
      app.use(express.static(webDistPath));
      app.use((req, res, next) => {
        if (req.method !== 'GET' || req.path.startsWith('/api')) {
          next();
          return;
        }
        res.sendFile(indexHtmlPath);
      });
    }
  }

  app.use(errorHandler);

  return app;
}
