import { existsSync, readdirSync } from 'node:fs';
import { PUBLIC_DIR } from '../paths.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import bodyParser from 'body-parser';
import etag from 'etag';
import fresh from 'fresh';
import send from 'send';
import serveStatic from 'serve-static';
import { errorResponse } from '../middleware/errors.js';
import { apiHeaders, sharedMiddleware } from './shared.js';

/**
 * Всё, что не взял родной маршрут Fastify: экраны сайта (собранный фронтенд), SPA-переход на index.html
 * и ответ «не найдено». Раньше это делал Express — здесь тот же порядок и те же библиотеки, что были у него внутри
 * (body-parser — это express.json, serve-static и send — express.static и res.sendFile), без самого Express.
 */

type Req = IncomingMessage & { reqId?: string };
type Next = (err?: unknown) => void;
type Step = (req: Req, res: ServerResponse, next: Next) => void;

/** Путь без строки запроса — как req.path у Express (не раскодирован) */
const pathOf = (req: Req) => (req.url ?? '/').split('?')[0];

/** Адрес под /api — как app.use('/api') у Express: без учёта регистра, «/api», «/api/» и всё ниже */
const API = /^\/api\/?(?=\/|$)/i;
const onlyApi = (step: Step): Step => (req, res, next) => (API.test(pathOf(req)) ? step(req, res, next) : next());

/** Ответ JSON — как res.json у Express: тип с charset, длина, слабый ETag; свежий GET (2xx) — пустой 304 */
function sendJson(req: Req, res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  const buf = Buffer.from(text, 'utf8');
  res.statusCode = status;
  // Тип уже задан (ошибка посреди отдачи файла) — Express оставлял его, но с charset=utf-8
  const type = res.getHeader('Content-Type');
  res.setHeader('Content-Type', typeof type === 'string' ? `${type.split(';')[0]}; charset=utf-8` : 'application/json; charset=utf-8');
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
  // Часть файла за его концом (Range: bytes=999999999-) — это ошибка запроса, а не сбой сервера (у Express было 500
  // и сообщение о сбое в Telegram): 416 с Content-Range от send, тело — JSON вместо типа файла
  const e = err as { status?: number; headers?: Record<string, string> } | null;
  if (e?.status === 416) {
    for (const [k, v] of Object.entries(e.headers ?? {})) res.setHeader(k, v);
    res.removeHeader('Content-Type');
    return sendJson(req, res, 416, { error: 'Запрошенная часть файла вне его размера' });
  }
  const { status, body } = errorResponse(err, { method: req.method ?? 'GET', path: pathOf(req), requestId: req.reqId });
  sendJson(req, res, status, body);
}


const TYPES: Record<string, string> = { js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', json: 'application/json', webmanifest: 'application/manifest+json' };
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** Файлы, сжатые при сборке (scripts/press.mjs): браузер понимает br или gzip — отдаём готовую копию, а не сжимаем заново на каждый запрос */
function pressed(publicDir: string): Step {
  const ready = new Set(readdirSync(publicDir, { recursive: true, encoding: 'utf8' }).map((f) => `/${f.replaceAll('\\', '/')}`));
  return (req, res, next) => {
    const path = pathOf(req);
    const type = TYPES[path.slice(path.lastIndexOf('.') + 1)];
    if (!type || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    const accepts = String(req.headers['accept-encoding'] ?? '');
    const [coding, ext] = /\bbr\b(?!\s*;\s*q=0(?:\.0*)?(?:,|$))/.test(accepts) && ready.has(`${path}.br`) ? ['br', '.br'] : /\bgzip\b(?!\s*;\s*q=0(?:\.0*)?(?:,|$))/.test(accepts) && ready.has(`${path}.gz`) ? ['gzip', '.gz'] : [];
    if (!coding) return next();
    res.setHeader('Content-Type', `${type}; charset=utf-8`);
    res.setHeader('Content-Encoding', coding);
    res.setHeader('Cache-Control', path.startsWith('/assets/') ? IMMUTABLE : path === '/sw.js' ? 'no-cache' : 'public, max-age=0');
    send(req, path + ext, { root: publicDir, cacheControl: false })
      .on('error', (e) => {
        res.removeHeader('Content-Encoding'); // ответ об ошибке — обычный JSON, не сжатый
        next(e);
      })
      .pipe(res);
  };
}

function screens(publicDir: string): Step[] {
  const files = serveStatic(publicDir, {
    setHeaders: (res, path) => {
      // index.html и service worker — всегда свежие, хэшированные ассеты — надолго
      if (path.endsWith('index.html') || path.endsWith('sw.js')) res.setHeader('Cache-Control', 'no-cache');
      else if (path.includes(`${join('assets', '')}`)) res.setHeader('Cache-Control', IMMUTABLE);
    },
  }) as unknown as Step;
  // SPA: все не-API GET (и HEAD) отдают index.html; несуществующий файл из /assets — честный 404. Как res.sendFile у Express
  const index = join(publicDir, 'index.html');
  const spa: Step = (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !/^\/(?!api\/|assets\/).*/.test(pathOf(req))) return next();
    res.setHeader('Cache-Control', 'no-cache');
    let done = false;
    const finish = (err?: NodeJS.ErrnoException) => {
      if (done) return;
      done = true;
      if (err?.code === 'EISDIR') return next();
      if (err && err.code !== 'ECONNABORTED' && err.syscall !== 'write') next(err);
    };
    send(req, encodeURI(index))
      .on('directory', () => finish(Object.assign(new Error('EISDIR, read'), { code: 'EISDIR' })))
      .on('error', finish)
      .on('end', () => finish())
      .pipe(res);
  };
  return [pressed(publicDir), files, spa];
}

/** Обработчик запроса, не взятого родными маршрутами: общие заголовки, разбор JSON, экраны, «не найдено» */
export function createFallback(publicDir = PUBLIC_DIR): (req: IncomingMessage, res: ServerResponse) => void {
  const chain: Step[] = [
    ...(sharedMiddleware as unknown as Step[]),
    // Тело JSON разбирается и у неизвестного адреса (как express.json, общий у Express): битое — 400, большое — 413
    bodyParser.json({ limit: '200kb' }) as unknown as Step,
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
