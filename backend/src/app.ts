import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db/pool.js';
import { authRouter } from './modules/auth/routes.js';
import { stationsRouter } from './modules/stations/routes.js';
import { sessionsRouter } from './modules/sessions/routes.js';
import { reportsRouter, buildSummary } from './modules/reports/routes.js';
import { usersRouter } from './modules/users/routes.js';
import { shiftsRouter } from './modules/shifts/routes.js';
import { productsRouter } from './modules/products/routes.js';
import { salesRouter } from './modules/sales/routes.js';
import { expensesRouter } from './modules/expenses/routes.js';
import { customersRouter } from './modules/customers/routes.js';
import { debtsRouter } from './modules/debts/routes.js';
import { settingsRouter } from './modules/settings/routes.js';
import { auditRouter } from './modules/audit/routes.js';
import { bookingsRouter } from './modules/bookings/routes.js';
import { platformRouter } from './modules/platform/routes.js';
import { telegramRouter } from './modules/telegram/routes.js';
import { planRouter } from './modules/plan/routes.js';
import { searchRouter } from './modules/search/routes.js';
import { announcementsRouter } from './modules/announcements/routes.js';
import { salonRouter } from './modules/salon/routes.js';
import { accountRouter } from './modules/account/routes.js';
import { cafeRouter } from './modules/cafe/routes.js';
import { shopRouter } from './modules/shop/routes.js';
import { deliveryRouter } from './modules/delivery/routes.js';
import { hotelRouter } from './modules/hotel/routes.js';
import { suppliersRouter } from './modules/suppliers/routes.js';
import { asyncHandler, errorHandler, notFoundHandler } from './middleware/errors.js';
import { authRequired, can } from './middleware/auth.js';

export function createApp(opts: { logRequests?: boolean } = {}) {
  const app = express();
  app.set('trust proxy', 1); // Render/прокси: корректный IP для лимита попыток входа
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'script-src': ["'self'"],
          'img-src': ["'self'", 'data:'],
          'connect-src': ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  // Камера — только самому приложению (штрихкоды в кассе магазина); микрофон, геолокация и т.п. запрещены
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()');
    next();
  });
  app.use(compression());
  app.use(cors({ origin: config.corsOrigin, credentials: true, exposedHeaders: ['ETag', 'X-Server-Now'] }));
  app.use(express.json({ limit: '200kb' }));

  // Ответы API: браузер их не хранит (данные клуба не остаются на диске устройства),
  // а повторный опрос с If-None-Match получает 304 без тела, если данные не изменились
  // (ETag Express считает по телу ответа). Время сервера — в заголовке, а не в теле,
  // чтобы тело не менялось на каждом запросе.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Server-Now', new Date().toISOString());
    next();
  });

  if (opts.logRequests) {
    app.use('/api', (req, res, next) => {
      const started = Date.now();
      res.on('finish', () => {
        if (req.path.startsWith('/health')) return;
        console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`);
      });
      next();
    });
  }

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
  app.use('/api/platform', platformRouter);
  app.use('/api/stations', stationsRouter);
  app.use('/api/sessions', sessionsRouter);
  app.use('/api/reports', reportsRouter);
  app.get(
    '/api/summary',
    authRequired,
    asyncHandler(async (req, res) => {
      res.json(await buildSummary(can(req.user, 'reports.view'), req.user!.modules, req.user!.clubId));
    }),
  );
  app.use('/api/users', usersRouter);
  app.use('/api/shifts', shiftsRouter);
  app.use('/api/products', productsRouter);
  app.use('/api/sales', salesRouter);
  app.use('/api/expenses', expensesRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/debts', debtsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/bookings', bookingsRouter);
  app.use('/api/telegram', telegramRouter);
  app.use('/api/plan', planRouter);
  app.use('/api/search', searchRouter);
  app.use('/api/announcements', announcementsRouter);
  app.use('/api/salon', salonRouter);
  app.use('/api/account', accountRouter);
  app.use('/api/cafe', cafeRouter);
  app.use('/api/shop', shopRouter);
  app.use('/api/delivery', deliveryRouter);
  app.use('/api/hotel', hotelRouter);
  app.use('/api/suppliers', suppliersRouter);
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
