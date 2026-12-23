import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { guest } from './guest.ts';
import { Refusal, tillo, type Fn, type In } from './tillo.ts';

/**
 * Сервер сайта «Луза»: раздаёт страницы, показывает гостю зал, а сотруднику — кассу. Своей базы нет, всё в Tillo.
 */

export interface Options {
  tilloUrl: string;
  tilloKey: string;
  dist: string;
  /** Сайт открыт по https — cookie только по нему */
  secure?: boolean;
  /** Перед нами прокси хостинга: адрес гостя — в его заголовке */
  behindProxy?: boolean;
}

/** Что касса сайта просит у ядра. Права сотрудника проверит само ядро, но лишнего через наш сайт не проходит */
const STAFF = new Set<string>([
  '/shifts/open', '/shifts/close', '/club/sessions/quote', '/club/sessions/start', '/club/sessions/preview', '/club/sessions/extend', '/club/sessions/pause',
  '/club/sessions/resume', '/club/sessions/close', '/sales/create', '/club/bookings/cancel',
] satisfies Fn[]);

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' };
const COOKIE = 'luza_session';

/** Не больше n за час с одного адреса */
function limiter(n: number) {
  const seen = new Map<string, number[]>();
  return (who: string) => {
    const hour = Date.now() - 3_600_000;
    if (seen.size > 5_000) for (const [k, v] of seen) if (v.at(-1)! < hour) seen.delete(k);
    const mine = (seen.get(who) ?? []).filter((t) => t > hour);
    if (mine.length >= n) return false;
    seen.set(who, [...mine, Date.now()]);
    return true;
  };
}

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new Refusal(415, 'JSON', 'Нужен JSON');
  let text = '';
  for await (const part of req) {
    text += String(part);
    if (text.length > 20_000) throw new Refusal(413, 'BIG', 'Слишком большой запрос');
  }
  try {
    const v = JSON.parse(text || '{}') as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* ниже */
  }
  throw new Refusal(400, 'JSON', 'Нужен JSON');
}

export function site(o: Options): Server {
  const core = tillo(o.tilloUrl, o.tilloKey);
  const g = guest(core);
  const mayBook = limiter(6);

  const session = (req: IncomingMessage) => {
    const s = req.headers.cookie?.split('; ').find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
    if (!s) throw new Refusal(401, 'LOGIN', 'Войдите');
    return s;
  };
  // Strict: чужая страница не сможет нажать на кнопки кассы от имени вошедшего
  const setSession = (res: ServerResponse, value: string, seconds: number) =>
    res.setHeader('set-cookie', `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${seconds}${o.secure ? '; Secure' : ''}`);
  const once = (req: IncomingMessage) => {
    const k = req.headers['idempotency-key'];
    if (typeof k !== 'string' || !/^[\w-]{8,60}$/.test(k)) throw new Refusal(400, 'ONCE', 'Обновите страницу и попробуйте ещё раз');
    return k;
  };

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<unknown> {
    const path = url.pathname.slice(4);
    if (req.method === 'GET') {
      if (path === '/hall') return g.hall();
      if (path === '/slots') return g.free(Number(url.searchParams.get('table')), url.searchParams.get('date') ?? '');
      if (path === '/staff') {
        const who = { session: session(req) };
        const [stations, shift, bookings, products] = await Promise.all([
          core('/club/stations/list', {}, who), core('/shifts/current', {}, who), core('/club/bookings/day', {}, who), core('/products/list', {}, who),
        ]);
        return { stations, shift: shift.shift, bookings: bookings.rows, products };
      }
      throw new Refusal(404, 'NONE', 'Нет такой страницы');
    }
    if (req.method !== 'POST') throw new Refusal(405, 'METHOD', 'Нельзя');
    const b = await body(req);
    if (path === '/book') {
      const key = once(req);
      const from = (o.behindProxy && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)?.trim()) || (req.socket.remoteAddress ?? '');
      const name = String(b.name ?? '').trim().slice(0, 60);
      const phone = String(b.phone ?? '').replace(/[^\d+]/g, '');
      if (name.length < 2 || !/^\+?\d{9,12}$/.test(phone)) throw new Refusal(400, 'CHECK', 'Проверьте имя и номер телефона');
      if (!mayBook(from)) throw new Refusal(429, 'OFTEN', 'Слишком много броней подряд. Позвоните нам — запишем по телефону');
      await g.book({ tableId: Number(b.tableId), date: String(b.date), at: String(b.at), hours: Number(b.hours), name, phone }, key);
      return { ok: true };
    }
    if (path === '/login') {
      const s = await core('/session', { username: String(b.username ?? ''), password: String(b.password ?? '') });
      setSession(res, s.session, 12 * 3600);
      return { ok: true };
    }
    if (path === '/logout') {
      setSession(res, '', 0);
      return { ok: true };
    }
    if (path.startsWith('/do/')) {
      const fn = path.slice(3);
      if (!STAFF.has(fn)) throw new Refusal(404, 'NONE', 'Нет такого действия');
      return core(fn as Fn, b as In<Fn>, { session: session(req), once: once(req) });
    }
    throw new Refusal(404, 'NONE', 'Нет такого действия');
  }

  async function file(res: ServerResponse, path: string): Promise<void> {
    const name = normalize(path).replace(/^[/\\]+/, '');
    const asset = name.startsWith('assets/') && !name.includes('..');
    const bytes = await readFile(join(o.dist, asset ? name : 'index.html')).catch(() => null);
    if (!bytes) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': asset ? (TYPES[extname(name)] ?? 'application/octet-stream') : TYPES['.html'], 'cache-control': asset ? 'public, max-age=31536000, immutable' : 'no-cache' }).end(bytes);
  }

  return createServer((req, res) => {
    void (async () => {
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('x-frame-options', 'DENY');
      res.setHeader('referrer-policy', 'same-origin');
      res.setHeader('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'");
      try {
        const url = new URL(req.url ?? '/', 'http://x');
        if (!url.pathname.startsWith('/api/')) return await file(res, decodeURIComponent(url.pathname));
        const data = await api(req, res, url);
        res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(data));
      } catch (e) {
        const r = e instanceof Refusal ? e : new Refusal(500, 'ERROR', 'Что-то сломалось. Попробуйте ещё раз');
        if (!(e instanceof Refusal)) console.error(e);
        // Ключ или вход больше не действует. Для кассы это «войдите заново», остальное — забота того, кто настраивает сайт
        if (r.code === 'BAD_KEY' || r.code === 'EXTRA_OFF') {
          console.error(`Tillo не принимает ключ сайта: ${r.message}`);
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ code: 'SITE_OFF', error: 'Сайт временно не работает. Позвоните нам' }));
          return;
        }
        res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ code: r.code, error: r.message }));
      }
    })();
  });
}
