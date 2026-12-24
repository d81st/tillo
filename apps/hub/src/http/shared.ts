import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUBLIC_DIR } from '../paths.js';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { config } from '../config.js';

/**
 * Общие заголовки ответа для родных маршрутов Fastify (native.ts) и запасного обработчика (fallback.ts:
 * файлы экрана, «не найдено»). Отдельным файлом, чтобы маршруты модулей не тянули server.ts.
 */

/** Встроенный в index.html код (тема до первого кадра) разрешён по отпечатку: чужой или изменённый браузер не выполнит */
export function inlineScripts(publicDir: string): string[] {
  try {
    const html = readFileSync(join(publicDir, 'index.html'), 'utf8');
    return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  } catch {
    return []; // экраны не собраны
  }
}

/** Заголовки защиты: helmet (CSP и др.) */
const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'", ...inlineScripts(PUBLIC_DIR)],
      // blob: — фото и вложения открываются из загруженного браузером файла (адрес с токеном в <img> не встанет)
      'img-src': ["'self'", 'data:', 'blob:'],
      'connect-src': ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
});

type Middleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void;

/** Камера — только самому приложению (штрихкоды в кассе магазина); микрофон, геолокация и т.п. запрещены */
const permissionsPolicy: Middleware = (_req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()');
  next();
};

/**
 * Защита, сжатие и CORS — по порядку, для каждого запроса. Общие для родных маршрутов Fastify
 * (http/native.ts) и запасного обработчика (http/fallback.ts): заголовки ответа одни и те же, кто бы ни обработал запрос.
 */
export const sharedMiddleware: readonly Middleware[] = [
  securityHeaders as unknown as Middleware,
  permissionsPolicy,
  compression() as unknown as Middleware,
  cors({ origin: config.corsOrigin, credentials: true, exposedHeaders: ['ETag', 'X-Server-Now', 'X-Request-Id', 'X-Tillo-Build'] }) as unknown as Middleware,
];

/**
 * Ответы API: браузер их не хранит (данные клуба не остаются на диске устройства),
 * а повторный опрос с If-None-Match получает 304 без тела, если данные не изменились
 * (ETag считается по телу ответа). Время сервера — в заголовке, а не в теле,
 * чтобы тело не менялось на каждом запросе.
 */
export const apiHeaders: Middleware = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Server-Now', new Date().toISOString());
  // Номер сборки экранов, которую отдаёт сервер: вкладка со старой узнаёт о новой (учебник, глава 30)
  const build = deskBuild();
  if (build) res.setHeader('X-Tillo-Build', build);
  next();
};

let build: string | null | undefined;
/** Номер собранных экранов (dist/build.txt, vite.config.ts); экраны не собраны — null */
function deskBuild(): string | null {
  if (build === undefined) {
    try {
      build = readFileSync(join(PUBLIC_DIR, 'build.txt'), 'utf8').trim() || null;
    } catch {
      build = null;
    }
  }
  return build;
}
