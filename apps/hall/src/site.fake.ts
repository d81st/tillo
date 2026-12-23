import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer, type RequestListener } from 'node:http';
import { createServer as createSecure } from 'node:https';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { callName, lostFields, mergeShape, shapeOf, unknownFields, type Contract } from '../../../packages/contract/src/index.js';

/**
 * Связь кассы с сайтом. Сайт здесь — подставной сервер с теми же адресами и ответами, что у настоящего
 * (backend/src/industries/pchall): он умеет пропадать, терять ответы, отклонять сессии и отзывать ключ.
 */

/**
 * Договор формата с сайтом (contracts/club-app.json, учебник, глава 30): форму ответов записал тест сайта с настоящих
 * ответов. Подставной сайт ниже сверяется с ним — касса не должна ждать поля, которого сайт не присылает, и звать
 * адрес, которого у сайта нет. Запросы кассы записываются сюда же (CONTRACT_RECORD=1): сайт проверяет, что принимает их.
 */
const CONTRACT_FILE = fileURLToPath(new URL('../../../contracts/club-app.json', import.meta.url));
const RECORD = process.env.CONTRACT_RECORD === '1';
export const contract: Contract = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'));
export const contractProblems: string[] = [];
const sentRequests: Record<string, { shape: ReturnType<typeof shapeOf>; example: unknown }> = {};

export interface Site {
  url: string;
  codes: Map<string, string>;
  /** Ключи, которые сайт признаёт */
  keys: Set<string>;
  pcs: Array<{ extId: string; name: string; zone: string }>;
  pcsPuts: number;
  /** Сколько раз касса спросила список оплаченных онлайн-пополнений */
  topupGets: number;
  statuses: Map<string, string>;
  /** Балансы гостей «на сейчас», как их сообщила касса */
  balances: Map<string, number>;
  sessions: Map<string, any>;
  topups: Map<string, any>;
  shifts: Map<string, any>;
  /** Прайс на сайте и цены, которые сообщила касса */
  prices: { version: number; tariffs: any[]; packages: any[] } | null;
  reported: { tariffs: any[]; packages: any[] } | null;
  priceGets: number;
  /** Каталог бара на сайте и принятые продажи кассы */
  products: Array<{ id: number; name: string; price: number; category: string; trackStock: boolean; stock: number }>;
  barSales: Map<string, any>;
  /** Сотрудники сайта: логин → пароль и описание */
  staff: Map<string, { password: string; userId: number; name: string; role: 'admin' | 'operator'; version: string }>;
  /** Ответ сайта на запрос лицензии: null — ключ подписи не задан; иначе строка и подпись */
  license: { payload: string; signature: string } | null;
  licenseMachines: string[];
  /** Фирменный стиль; null — обычный вид */
  brand: { mark: string; accent: string; logo: { hash: string; data: string } | null } | null;
  /** Лимиты долга по уровням доверия, которые сайт отдаёт кассе */
  credit: Array<{ extId: string; level: string; limit: number }>;
  creditGets: number;
  /** Гости, которых помнит сайт (для восстановления после переустановки) */
  guests: Array<{ extId: string; name: string; phone?: string; balance: number }>;
  /** Онлайн-оплата клуба на сайте и выданные ссылки на пополнение */
  onlineOn: boolean;
  online: Map<number, { id: number; guestExtId: string; amount: number; status: string; applied: boolean; expiresAt: string }>;
  posts: number;
  /** Сайт не отвечает */
  down: boolean;
  /** Сайт принял пачку, но ответ до кассы не дошёл */
  loseAnswer: boolean;
  /** Сессии, которые сайт отклоняет: номер → причина */
  reject: Map<string, string>;
  /** То же, но по содержимому: у двух касс номера разные */
  rejectIf: ((item: any) => string | null) | null;
  /** Отклонять всё с суммой больше этой — как «сессию из будущего» при сбитых часах */
  now: () => number;
  /** Подставить поломку: «POST /shifts» или путь → код ответа */
  broken: Map<string, number>;
  /** Что касса спрашивала, по порядку */
  calls: string[];
  heard: Array<{ call: string; key: string; body: any }>;
  /** Сколько сайт думает над обычным запросом, мс */
  slowMs: number;
  /** Пускать ли постоянное подключение; сказать кассе новость; закрыть подключение с кодом */
  sockets: boolean;
  tell: (news: object) => void;
  kick: (code: number) => void;
  close: () => Promise<void>;
}

export const licenseKeys = generateKeyPairSync('ec', { namedCurve: 'P-256' });

export async function fakeSite(now: () => number, tls?: { key: string; cert: string }): Promise<Site> {
  const site: Site = {
    url: '', codes: new Map(), keys: new Set(), pcs: [], pcsPuts: 0, topupGets: 0, statuses: new Map(), balances: new Map(), sessions: new Map(), topups: new Map(), shifts: new Map(), prices: null, reported: null, priceGets: 0, products: [], barSales: new Map(), staff: new Map(), guests: [], brand: null, credit: [], creditGets: 0, license: null, licenseMachines: [], onlineOn: true, online: new Map(),
    posts: 0, down: false, loseAnswer: false, reject: new Map(), rejectIf: null, now, broken: new Map(), calls: [], heard: [], slowMs: 0, sockets: false, tell: () => {}, kick: () => {}, close: async () => {},
  };
  /** Ответ сайта; null — связь оборвалась, ответа не будет */
  const answer = (method: string, path: string, query: URLSearchParams, key: string, body: any): { status: number; data: unknown } | null => {
    site.calls.push(`${method} ${path}`);
    site.heard.push({ call: `${method} ${path}`, key, body });
    if (site.down) return null;
    const broken = site.broken.get(`${method} ${path}`) ?? site.broken.get(path);
    if (broken) return { status: broken, data: { error: `Поломка ${broken}`, code: 'BROKEN' } };
    const call = callName(method, path);
    if (method !== 'GET') {
      if (RECORD) sentRequests[call] = sentRequests[call] ? { ...sentRequests[call], shape: mergeShape(sentRequests[call].shape, shapeOf(body)) } : { shape: shapeOf(body), example: body };
      else if (contract[call]?.request) contractProblems.push(...lostFields(contract[call].request!, body, `${call}: запрос`));
    }
    if (!RECORD && !contract[call]) contractProblems.push(`${call}: касса зовёт адрес, которого нет в договоре с сайтом`);
    const send = (status: number, data: unknown) => {
      // Подставной ответ — только такой, какой присылает настоящий сайт
      if (!RECORD && status < 300 && contract[call]?.response) contractProblems.push(...unknownFields(contract[call].response!, JSON.parse(JSON.stringify(data)), `${call}: ответ`));
      return { status, data };
    };
    if (method === 'POST' && path === '/pair') {
      const issued = site.codes.get(body.code);
      if (!issued) return send(400, { error: 'Код не подошёл или устарел — возьмите в CRM новый', code: 'BAD_CODE' });
      site.codes.delete(body.code);
      site.keys.add(issued);
      return send(200, { key: issued, app: { id: 1, name: 'ПК-зал', businessName: 'Arena' } });
    }
    if (!site.keys.has(key)) return send(401, { error: 'Приложение отключено от CRM — подключите его заново кодом', code: 'APP_REVOKED' });
    if (method === 'PUT' && path === '/pcs') {
      site.pcs = body.pcs;
      site.pcsPuts++;
      return send(200, { pcs: site.pcs.length });
    }
    if (method === 'POST' && path === '/heartbeat') {
      for (const p of body.pcs) site.statuses.set(p.extId, p.status);
      for (const g of body.guests ?? []) site.balances.set(g.extId, g.balance);
      if (body.prices) site.reported = body.prices;
      return send(200, { ok: true, serverTime: new Date(site.now()).toISOString(), online: { on: site.onlineOn, provider: 'test', title: 'Тестовая оплата', test: true }, pricesVersion: site.prices?.version ?? 0, brand: site.brand?.mark ?? '', staffHash: [...site.staff.values()].map((u) => `${u.userId}:${u.version}`).join('|') || 'none', productsHash: site.products.length ? JSON.stringify(site.products).length.toString(16) + site.products.map((p) => p.stock).join('.') : undefined, onlineTopupsPaid: [...site.online.values()].filter((t) => t.status === 'paid' && !t.applied).length });
    }
    if (method === 'POST' && path === '/sessions') {
      site.posts++;
      const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
      for (const s of body.sessions) {
        const why = site.reject.get(s.extId) ?? site.rejectIf?.(s) ?? (s.cash + s.card + s.other + (s.balance ?? 0) !== s.amount ? 'Наличные + карта + прочее + баланс не равны сумме' : null);
        if (why) out.rejected.push({ extId: s.extId, error: why });
        else if (site.sessions.has(s.extId)) out.duplicates.push(s.extId);
        else {
          site.sessions.set(s.extId, s);
          out.accepted.push(s.extId);
        }
      }
      if (site.loseAnswer) return null;
      return send(200, out);
    }
    if (method === 'POST' && path === '/topups') {
      const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
      for (const t of body.topups) {
        const why = site.reject.get(t.extId) ?? site.rejectIf?.(t) ?? (t.cash + t.card + t.other !== t.amount ? 'Наличные + карта + прочее не равны сумме' : null);
        if (why) out.rejected.push({ extId: t.extId, error: why });
        else if (site.topups.has(t.extId)) out.duplicates.push(t.extId);
        else {
          site.topups.set(t.extId, t);
          out.accepted.push(t.extId);
        }
      }
      return send(200, out);
    }
    if (method === 'POST' && path === '/shifts') {
      const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
      for (const sh of body.shifts) {
        const why = site.reject.get(sh.extId) ?? site.rejectIf?.(sh);
        if (why) out.rejected.push({ extId: sh.extId, error: why });
          else if (site.shifts.has(sh.extId)) out.duplicates.push(sh.extId);
        else {
          site.shifts.set(sh.extId, sh);
          out.accepted.push(sh.extId);
        }
      }
      return send(200, out);
    }
    if (method === 'GET' && path === '/guests') return send(200, { guests: site.guests });
    if (method === 'GET' && path === '/license') {
      site.licenseMachines.push(query.get('machine') ?? '');
      return send(200, site.license ? { configured: true, ...site.license } : { configured: false });
    }
    if (method === 'GET' && path === '/brand') return send(200, { mark: site.brand?.mark ?? '', brand: site.brand && { accent: site.brand.accent, logo: site.brand.logo } });
    if (method === 'GET' && path === '/credit') {
      site.creditGets++;
      return send(200, { guests: site.credit });
    }
    const staffView = (login: string, u: { userId: number; name: string; role: string; version: string }) => ({ userId: u.userId, login, name: u.name, role: u.role, version: u.version });
    if (method === 'GET' && path === '/staff') return send(200, { staff: [...site.staff.entries()].map(([l, u]) => staffView(l, u)) });
    if (method === 'POST' && path === '/staff/login') {
      const u = site.staff.get(String(body.login).trim().toLowerCase());
      if (!u || u.password !== body.password) return send(401, { error: 'Неверный логин или пароль', code: 'BAD_CREDENTIALS' });
      return send(200, staffView(String(body.login).trim().toLowerCase(), u));
    }
    if (method === 'GET' && path === '/products') return send(200, { products: site.products });
    if (method === 'POST' && path === '/bar-sales') {
      const out = { accepted: [] as string[], duplicates: [] as string[], rejected: [] as Array<{ extId: string; error: string }> };
      for (const b of body.sales) {
        const why = site.rejectIf?.(b);
        if (why) out.rejected.push({ extId: b.extId, error: why });
        else if (site.barSales.has(b.extId)) out.duplicates.push(b.extId);
        else {
          site.barSales.set(b.extId, b);
          for (const it of b.items) {
            const p = site.products.find((x) => x.id === it.productId);
            if (p) p.stock -= it.qty;
          }
          out.accepted.push(b.extId);
        }
      }
      return send(200, out);
    }
    if (method === 'GET' && path === '/prices') {
      site.priceGets++;
      return site.prices ? send(200, site.prices) : send(404, { error: 'Цены на сайте не заданы', code: 'NO_PRICES' });
    }
    const view = (t: { id: number; guestExtId: string; amount: number; status: string; applied: boolean; expiresAt: string }) => ({ ...t, payUrl: `${site.url}/pay/test/tok-${t.id}`, test: true });
    if (method === 'POST' && path === '/online-topups') {
      if (!site.onlineOn) return send(400, { error: 'Онлайн-оплата не подключена', code: 'ONLINE_OFF' });
      const t = { id: 700 + site.online.size, guestExtId: body.guestExtId, amount: body.amount, status: 'pending', applied: false, expiresAt: new Date(site.now() + 15 * 60_000).toISOString() };
      site.online.set(t.id, t);
      return send(201, view(t));
    }
    if (method === 'GET' && path === '/online-topups') site.topupGets++;
    if (method === 'GET' && path === '/online-topups') return send(200, { topups: [...site.online.values()].filter((t) => t.status === 'paid' && !t.applied).map(view) });
    const m = /^\/online-topups\/(\d+)(\/applied)?$/.exec(path);
    if (m) {
      const t = site.online.get(Number(m[1]));
      if (!t) return send(404, { error: 'Пополнение не найдено', code: 'NOT_FOUND' });
      if (method === 'GET') return send(200, view(t));
      if (t.status !== 'paid') return send(409, { error: 'Не оплачено', code: 'NOT_PAID' });
      t.applied = true;
      return send(200, { ok: true });
    }
    return send(404, { error: 'Нет такого адреса' });
  };
  const listener: RequestListener = (req, res) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (c: string) => (text += c)).on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const go = () => {
        const out = answer(req.method ?? 'GET', url.pathname.replace('/api/club-app', ''), url.searchParams, String(req.headers['x-app-key'] ?? ''), text ? JSON.parse(text) : {});
        if (!out) return req.socket.destroy();
        res.writeHead(out.status, { 'Content-Type': 'application/json' }).end(JSON.stringify(out.data));
      };
      if (site.slowMs) setTimeout(go, site.slowMs);
      else go();
    });
  };
  const server = tls ? createSecure(tls, listener) : createServer(listener);
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const key = String(req.headers['x-app-key'] ?? '');
    if (!site.sockets || !site.keys.has(key) || site.down) return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on('message', (raw) => {
        const f = JSON.parse(String(raw)) as { id: number; method: string; path: string; body?: unknown };
        const url = new URL(f.path, 'http://x');
        const out = answer(f.method, url.pathname, url.searchParams, key, f.body ?? {});
        if (out) ws.send(JSON.stringify({ id: f.id, ...out }));
        else ws.terminate();
      });
    });
  });
  site.tell = (news) => wss.clients.forEach((ws) => ws.send(JSON.stringify({ t: 'news', ...news })));
  site.kick = (code) => wss.clients.forEach((ws) => ws.close(code));
  await new Promise<void>((resolve) => server.listen(0, tls ? 'localhost' : '127.0.0.1', resolve));
  site.url = `${tls ? 'https://localhost' : 'http://127.0.0.1'}:${(server.address() as AddressInfo).port}`;
  site.close = () =>
    new Promise<void>((resolve) => {
      for (const ws of wss.clients) ws.terminate();
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return site;
}

/** Запомнить запросы кассы для договора с сайтом */
export function recordContract(): void {
  if (!RECORD) return;
  const fresh: Contract = JSON.parse(readFileSync(CONTRACT_FILE, 'utf8'));
  for (const [call, r] of Object.entries(sentRequests)) fresh[call] = { ...fresh[call], request: r.shape, requestExample: r.example };
  writeFileSync(CONTRACT_FILE, JSON.stringify(Object.fromEntries(Object.entries(fresh).sort(([a], [b]) => a.localeCompare(b))), null, 2) + '\n');
}
