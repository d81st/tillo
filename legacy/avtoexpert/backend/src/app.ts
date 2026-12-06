import { existsSync } from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import { z } from 'zod';
import { errorHandler } from './common/middleware/errorHandler.js';
import { setJsonContentType } from './common/middleware/setJsonContentType.js';
import { env } from './config/env.js';
import { adminRouter } from './modules/admin/index.js';
import { authRouter, csrfMiddleware } from './modules/auth/index.js';
import { expertsRouter } from './modules/experts/index.js';
import { referenceRouter } from './modules/reference/index.js';
import { reportsRouter } from './modules/reports/index.js';
import { logger } from './shared/logger/logger.js';

// Сообщения проверки по умолчанию — по-русски: они видны пользователю у полей.
z.config(z.locales.ru());

/** Браузер не даёт сайту камеру, микрофон, геолокацию и прочие датчики. */
const PERMISSIONS_POLICY = [
  'camera=()',
  'microphone=()',
  'geolocation=()',
  'payment=()',
  'usb=()',
  'serial=()',
  'bluetooth=()',
  'interest-cohort=()',
].join(', ');

export function buildApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          // Photo thumbnails are shown from blob: URLs created on the client.
          'img-src': ["'self'", 'data:', 'blob:'],
        },
      },
    }),
  );
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    next();
  });
  app.use(
    cors({
      origin: env.CORS_ORIGIN,
      credentials: true,
    }),
  );
  app.use(cookieParser());
  app.use('/api', setJsonContentType);
  // Ответы API (данные заключений) не сохраняются в кэше браузера и прокси.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(
    '/api',
    // Весь офис выходит в интернет с одного адреса, а автосохранение шлёт
    // запрос после каждой паузы в наборе: 300 за 15 минут на всех было мало.
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 3000,
      standardHeaders: true,
      legacyHeaders: false,
    }),
  );
  app.use(
    morgan('combined', {
      stream: {
        write: (message) => logger.info(message.trim()),
      },
    }),
  );

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // CSRF (double-submit cookie) for all mutating /api requests; needs cookieParser first.
  app.use('/api', csrfMiddleware);

  app.use('/api', authRouter);
  app.use('/api/experts', expertsRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/reference', referenceRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Built frontend (single-service deployment): hashed assets are immutable,
  // index.html is always revalidated, and every non-API GET falls back to the SPA.
  if (existsSync(env.STATIC_DIR)) {
    const indexHtml = path.join(env.STATIC_DIR, 'index.html');
    app.use(
      express.static(env.STATIC_DIR, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader(
              'Cache-Control',
              'public, max-age=31536000, immutable',
            );
          } else {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      }),
    );
    app.get(/^\/(?!api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use(errorHandler);

  return app;
}
