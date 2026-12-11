import express from 'express';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { authRouter } from './core/auth/index.js';
import { stationsRouter } from './industries/club/stations/index.js';
import { sessionsRouter } from './industries/club/sessions/index.js';
import { reportsRouter, buildSummary } from './core/reports/index.js';
import { usersRouter } from './core/users/index.js';
import { shiftsRouter } from './core/shifts/index.js';
import { productsRouter } from './core/products/index.js';
import { salesRouter } from './core/sales/index.js';
import { customersRouter } from './core/customers/index.js';
import { debtsRouter } from './core/debts/index.js';
import { settingsRouter } from './core/settings/index.js';
import { bookingsRouter } from './industries/club/bookings/index.js';
import { telegramRouter } from './core/telegram/index.js';
import { accountRouter } from './core/account/index.js';
import { fiscalRouter, integrationsRouter, onlinePaymentsRouter, publicPayRouter } from './core/payments/index.js';
import { clubAppRouter, pcHallRouter } from './industries/pchall/index.js';
import { expertiseRouter } from './industries/expertise/index.js';
import { devicesRouter } from './core/devices/index.js';
import { filesRouter } from './core/files/index.js';
import { documentsRouter } from './core/documents/index.js';
import { signupRouter } from './core/signup/index.js';
import { billingRouter, platformBillingRouter } from './core/billing/index.js';
import { asyncHandler, errorHandler, notFoundHandler } from './middleware/errors.js';
import { authRequired, can, seesShiftMoney } from './middleware/auth.js';
import { registerModules } from './modules.js';
import { apiHeaders, sharedMiddleware } from './http/shared.js';

// Части модулей отраслей — к ядру до первого запроса (и до фоновых задач index.ts)
registerModules();

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render/прокси: корректный IP для лимита попыток входа
  app.disable('x-powered-by');

  // Общие заголовки и сжатие — те же функции, что у родных маршрутов Fastify (http/native.ts)
  for (const mw of sharedMiddleware) app.use(mw);
  app.use(express.json({ limit: '200kb' }));
  app.use('/api', apiHeaders);

  // Живость процесса (не зависит от базы — иначе деплой падает при проблемах с БД)
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Диагностика подключения к базе
  app.get('/api/health/db', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ ok: true });
    } catch (err) {
      // Подробности — только в лог сервера: снаружи не раскрываем адрес и устройство базы
      console.error('[health/db]', err instanceof Error ? `${err.name}: ${err.message}` : err);
      res.status(503).json({ ok: false });
    }
  });

  app.use('/api/auth', authRouter);
  app.use('/api/signup', signupRouter);
  app.use('/api/billing', billingRouter);
  app.use('/api/platform/billing', platformBillingRouter);
  app.use('/api/stations', stationsRouter);
  app.use('/api/sessions', sessionsRouter);
  app.use('/api/reports', reportsRouter);
  app.get(
    '/api/summary',
    authRequired,
    asyncHandler(async (req, res) => {
      res.json(await buildSummary(can(req.user, 'reports.view'), req.user!.modules, req.user!.businessId, seesShiftMoney(req.user)));
    }),
  );
  app.use('/api/users', usersRouter);
  app.use('/api/shifts', shiftsRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/sales', salesRouter);
  app.use('/api/expertise', expertiseRouter);
  app.use('/api/devices', devicesRouter);
  app.use('/api/files', filesRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/public/pay', publicPayRouter);
  app.use('/api/integrations', integrationsRouter);
  app.use('/api/online-payments', onlinePaymentsRouter);
  app.use('/api/fiscal', fiscalRouter);
  app.use('/api/pc-hall', pcHallRouter);
  app.use('/api/club-app', clubAppRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/debts', debtsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/bookings', bookingsRouter);
  app.use('/api/telegram', telegramRouter);
  app.use('/api/account', accountRouter);
  app.use('/api', notFoundHandler);

  // Раздача собранного фронтенда (production: frontend/dist копируется в backend/public)
  const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
  if (existsSync(publicDir)) {
    app.use(
      express.static(publicDir, {
        setHeaders: (res, path) => {
          // index.html и service worker — всегда свежие, хэшированные ассеты — надолго
          if (path.endsWith('index.html') || path.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
          else if (path.includes(`${join('assets', '')}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    // SPA-fallback: все не-API GET-запросы отдают index.html (несуществующий файл из /assets — честный 404)
    app.get(/^\/(?!api\/|assets\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(join(publicDir, 'index.html'));
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
