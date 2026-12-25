import { existsSync, readdirSync } from 'node:fs';
import { PUBLIC_DIR } from '../paths.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, relative } from 'node:path';
import etag from 'etag';
import fresh from 'fresh';
import send from 'send';
import { errorResponse } from '../middleware/errors.js';
import { apiHeaders, sharedMiddleware } from './shared.js';

/**
 * Всё, что не взяли адреса API и серверные функции: файлы экранов (apps/hub/public), переход на index.html (адреса разделов знает только
 * сам экран) и ответ «не найдено».
 */

type Req = IncomingMessage & { reqId?: string };
type Next = (err?: unknown) => void;
type Step = (req: Req, res: ServerResponse, next: Next) => void;

/** Путь без строки запроса (не раскодирован) */
const pathOf = (req: Req) => (req.url ?? '/').split('?')[0];

/** Адрес под /api: без учёта регистра, «/api», «/api/» и всё ниже */
const API = /^\/api\/?(?=\/|$)/i;
const onlyApi = (step: Step): Step => (req, res, next) => (API.test(pathOf(req)) ? step(req, res, next) : next());

/** Ответ JSON: тип с charset, длина, слабый ETag; свежий GET (2xx) — пустой 304 */
function sendJson(req: Req, res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  const buf = Buffer.from(text, 'utf8');
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (!res.getHeader('ETag')) res.setHeader('ETag', etag(buf, { weak: true }));
  const method = req.method ?? 'GET';
  const ok = (status >= 200 && status < 300) || status === 304;
  if ((method === 'GET' || method === 'HEAD') && ok && fresh(req.headers, { etag: res.getHeader('ETag') as string, 'last-modified': res.getHeader('Last-Modified') as string })) {
    res.statusCode = 304;
    res.removeHeader('Content-Type');
    res.removeHeader('Content-Length');
    res.removeHeader('Transfer-Encoding');
    res.end();
    return;
  }
  res.setHeader('Content-Length', String(buf.length));
  res.end(method === 'HEAD' ? undefined : buf);
}

const notFound: Step = (req, res) => sendJson(req, res, 404, { error: 'Not found' });

function onError(err: unknown, req: Req, res: ServerResponse) {
  // Часть файла за его концом (Range: bytes=999999999-) — это ошибка запроса, а не сбой сервера:
  // 416 с Content-Range от send, тело — JSON
  const e = err as { status?: number; headers?: Record<string, string> } | null;
  if (e?.status === 416) {
    for (const [k, v] of Object.entries(e.headers ?? {})) res.setHeader(k, v);
    return sendJson(req, res, 416, { error: 'Запрошенная часть файла вне его размера' });
  }
  const { status, body } = errorResponse(err, { method: req.method ?? 'GET', path: pathOf(req), requestId: req.reqId });
  sendJson(req, res, status, body);
}


const TYPES: Record<string, string> = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', webmanifest: 'application/manifest+json' };
const IMMUTABLE = 'public, max-age=31536000, immutable';

const accepted = (header: string, coding: string) => new RegExp(`\\b${coding}\\b(?!\\s*;\\s*q=0(?:\\.0*)?(?:,|$))`).test(header);

function screens(publicDir: string): Step[] {
  // Что лежит в папке — известно с запуска: новая сборка экранов приходит вместе с новым сервером
  const ready = new Set(readdirSync(publicDir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => `/${relative(publicDir, join(e.parentPath, e.name)).replaceAll('\\', '/')}`));
  /** Отдать файл; ошибка — дальше по цепочке, без пометки «сжато»: ответ об ошибке — обычный JSON */
  const file = (req: Req, res: ServerResponse, next: Next, name: string) =>
    send(req, name, { root: publicDir, cacheControl: false })
      .on('error', (e) => {
        res.removeHeader('Content-Encoding');
        next(e);
      })
      .pipe(res);
  return [
    (req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      const path = pathOf(req);
      if (path !== '/' && ready.has(path)) {
        // Имена в /assets — с отпечатком содержимого: не меняются никогда. Service worker — всегда свежий
        res.setHeader('Cache-Control', path.startsWith('/assets/') ? IMMUTABLE : path === '/sw.js' || path === '/index.html' ? 'no-cache' : 'public, max-age=0');
        // Код и стили сжаты при сборке (scripts/press.mjs): браузер понимает br или gzip — отдаём готовую копию, а не сжимаем каждый раз
        const type = TYPES[path.slice(path.lastIndexOf('.') + 1)];
        const accepts = String(req.headers['accept-encoding'] ?? '');
        const [coding, ext] = type && accepted(accepts, 'br') && ready.has(`${path}.br`) ? ['br', '.br'] : type && accepted(accepts, 'gzip') && ready.has(`${path}.gz`) ? ['gzip', '.gz'] : [];
        if (coding) {
          res.setHeader('Content-Type', `${type}; charset=utf-8`);
          res.setHeader('Content-Encoding', coding);
        }
        return file(req, res, next, path + (ext ?? ''));
      }
      // Раздел сайта (/reports, /b/имя) — index.html; несуществующий файл из /assets — честный 404
      if (path.startsWith('/assets/')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      file(req, res, next, '/index.html');
    },
  ];
}

/** Общие заголовки → «не найдено» для /api → экраны */
export function createFallback(publicDir = PUBLIC_DIR): (req: IncomingMessage, res: ServerResponse) => void {
  const chain: Step[] = [
    ...(sharedMiddleware as unknown as Step[]),
    onlyApi(apiHeaders as unknown as Step),
    onlyApi(notFound),
    ...(existsSync(publicDir) ? screens(publicDir) : []),
    notFound,
  ];
  return (req, res) => {
    let i = 0;
    const next: Next = (err) => {
      if (err) return onError(err, req, res);
      const step = chain[i++];
      if (!step) return notFound(req, res, next);
      try {
        step(req, res, next);
      } catch (e) {
        onError(e, req, res);
      }
    };
    next();
  };
}
