/**
 * API-клиент: access-токен + автообновление по refresh-cookie,
 * единая обработка 401 (на логин), 409 (конфликт → событие для перезагрузки данных), офлайн.
 */
import { createRpcClient } from '@tillo/rpc/client';
import type { ServerFns } from '../../../hub/src/server-fns';
import { setServerNow } from './clock';
import { getDevice } from './device';

/**
 * Access-токен только в памяти вкладки. В localStorage его нельзя: любой скрипт на странице
 * прочитал бы сессию кассы. После перезагрузки вход поднимается refresh-cookie.
 * Старые ключи стираем, чтобы уже сохранённый токен не остался на диске.
 */
let accessToken: string | null = null;
try {
  localStorage.removeItem('tillo_token');
  localStorage.removeItem('gameclub_token');
} catch {
  /* приватный режим — хранить было негде */
}

export function getToken(): string | null {
  return accessToken;
}

/**
 * Последний ответ на каждый GET: ETag + тело. Повторный запрос идёт с If-None-Match,
 * и если данные не изменились, сервер отвечает 304 без тела — берём тело отсюда.
 * Только в памяти вкладки; при выходе очищается.
 */
const MAX_ETAG_ENTRIES = 100;
const etagCache = new Map<string, { etag: string; body: string }>();

function rememberEtag(path: string, etag: string, body: string) {
  etagCache.delete(path);
  etagCache.set(path, { etag, body });
  if (etagCache.size > MAX_ETAG_ENTRIES) etagCache.delete(etagCache.keys().next().value!);
}

export function setToken(token: string | null) {
  const changed = token !== accessToken;
  accessToken = token;
  if (!token) etagCache.clear();
  // Канал живых данных переоткрывается с новым входом (solid/shared/live.ts)
  if (changed) apiEvents.dispatchEvent(new Event('token'));
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public field?: string,
  ) {
    super(message);
  }
}

/** События API: 'conflict' (данные устарели), 'unauthorized' (нужен вход), 'refreshed' (новый пользователь/права), 'token' (сменился токен входа) */
export const apiEvents = new EventTarget();

let logoutReason: string | null = null;

/** Почему пользователя выкинуло из приложения (один раз — для экрана входа) */
export function takeLogoutReason(): string | null {
  const r = logoutReason;
  logoutReason = null;
  return r;
}

export function setLogoutReason(message: string) {
  logoutReason = message;
}

let refreshing: Promise<boolean> | null = null;

/**
 * Функции сессии (rpc.auth.refresh) — своим клиентом, без обновления токена при 401: обновление и есть этот вызов.
 * Refresh-cookie браузер отправляет сам — её путь /api/rpc/auth.
 */
const session = createRpcClient<ServerFns>({
  url: '/api/rpc',
  fetch: (request) => fetch(request, { credentials: 'same-origin' }),
  toError: ({ status, body }) => new ApiError(status, (body as { error?: string }).error ?? 'Ошибка запроса', (body as { code?: string }).code),
});

async function attemptRefresh(retried: boolean): Promise<boolean> {
  try {
    const data = await session.auth.refresh();
    setToken(data.token);
    apiEvents.dispatchEvent(new CustomEvent('refreshed', { detail: data.user }));
    return true;
  } catch (err) {
    const e = err instanceof ApiError ? err : null;
    // Другая вкладка успела обновить ту же куку. Повторяем один раз: в банке уже новая.
    if (e?.status === 401 && e.code === 'REFRESH_RACE' && !retried) {
      await new Promise((r) => setTimeout(r, 300));
      return attemptRefresh(true);
    }
    if (e?.code === 'SESSION_REUSE') logoutReason = e.message;
    return false;
  }
}

/** Обновить access-токен по httpOnly refresh-cookie (один запрос на всех) */
export function refreshToken(): Promise<boolean> {
  if (!refreshing) {
    refreshing = attemptRefresh(false)
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

/**
 * Ключ повтора (Idempotency-Key, как у Stripe) для изменяющих запросов: сервер не проведёт одну и ту же
 * продажу, оплату или расход дважды. Если ответ не дошёл (оборвалась связь), запрос повторяется с тем же ключом,
 * а ключ запоминается: кассир нажмёт «Оплатить» ещё раз с теми же данными — уйдёт тот же ключ, и сервер вернёт
 * результат первой попытки вместо второй операции. Пришёл любой ответ — исход известен, ключ забывается.
 */
const UNSURE_TTL_MS = 30 * 60_000;
const unsureKeys = new Map<string, { key: string; at: number }>();

function newKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

function keyFor(sig: string): string {
  const now = Date.now();
  for (const [s, v] of unsureKeys) if (now - v.at > UNSURE_TTL_MS) unsureKeys.delete(s);
  return unsureKeys.get(sig)?.key ?? newKey();
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Паузы перед повтором изменяющего запроса, когда ответ не дошёл */
const RETRY_DELAYS_MS = [500, 1500];

/** Изменяющий запрос с ключом повтора: при обрыве связи — ещё попытки с тем же ключом */
function sendOnce(path: string, method: string, body: unknown, key: string): Promise<Response> {
  return retrying(() => doFetch(path, method, body, key));
}

async function retrying(send: () => Promise<Response>): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (err) {
      if (attempt >= RETRY_DELAYS_MS.length || !navigator.onLine) throw err;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  }
}

async function doFetch(path: string, method: string, body: unknown, idempotencyKey?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  // Касса клуба: ключ устройства — сервер привязывает к нему вход
  const device = getDevice();
  if (device) headers['X-Device-Token'] = device.token;
  const cached = method === 'GET' ? etagCache.get(path) : undefined;
  if (cached) {
    headers['If-None-Match'] = cached.etag;
    // Иначе браузер сам добавит Cache-Control: no-cache, и сервер всегда ответит полностью
    headers['Cache-Control'] = 'max-age=0';
  }
  const sentAt = Date.now();
  const res = await fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  // Копия из кэша service worker (нет связи) несёт старое время — по ней часы не сверяем
  if (!res.headers.get('X-From-Cache')) setServerNow(res.headers.get('X-Server-Now'), sentAt);
  return res;
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = options.method ?? 'GET';
  // Изменяющий запрос вошедшего сотрудника — с ключом повтора (вход, регистрация и чтение — без него)
  const sig = method !== 'GET' && accessToken ? `${method} ${path} ${JSON.stringify(options.body ?? null)}` : null;
  const key = sig ? keyFor(sig) : undefined;
  let res: Response;
  try {
    res = key ? await sendOnce(path, method, options.body, key) : await doFetch(path, method, options.body);
  } catch {
    // Исход неизвестен: операция могла пройти. Тот же запрос пойдёт с этим же ключом
    if (sig && key) unsureKeys.set(sig, { key, at: Date.now() });
    throw new ApiError(0, navigator.onLine ? 'Сервер недоступен. Повторите попытку.' : 'Нет связи с интернетом', 'OFFLINE');
  }
  if (sig) unsureKeys.delete(sig);

  if (res.status === 401) {
    // Access-токен истёк — пробуем обновить и повторить запрос один раз
    if (await refreshToken()) {
      res = await doFetch(path, method, options.body, key);
    }
    if (res.status === 401) {
      setToken(null);
      apiEvents.dispatchEvent(new Event('unauthorized'));
      throw new ApiError(401, 'Сессия истекла, войдите заново', 'AUTH_REQUIRED');
    }
  }

  // Данные не изменились — тело из прошлого ответа (разбираем заново: у каждого вызова свой объект)
  const cached = method === 'GET' ? etagCache.get(path) : undefined;
  if (res.status === 304 && cached) return JSON.parse(cached.body) as T;

  const text = await res.text().catch(() => '');
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (method === 'GET') {
    const etag = res.headers.get('ETag');
    if (res.ok && etag && text) rememberEtag(path, etag, text);
    else etagCache.delete(path);
  }
  if (!res.ok) throw apiFailure(res.status, data as { error?: string; code?: string; field?: string });
  return data as T;
}

/** Отказ сервера → ApiError; заодно общие последствия: конфликт данных и заблокированный клуб (и для серверных функций) */
export function apiFailure(status: number, d: { error?: string; code?: string; field?: string }): ApiError {
  if (status === 409) apiEvents.dispatchEvent(new CustomEvent('conflict', { detail: d.code }));
  // Клуб заблокирован администратором системы — выходим и показываем причину на экране входа
  if (status === 403 && d.code === 'BUSINESS_BLOCKED') {
    logoutReason = d.error ?? 'Клуб заблокирован';
    setToken(null);
    apiEvents.dispatchEvent(new Event('unauthorized'));
  }
  return new ApiError(status, d.error ?? 'Ошибка запроса', d.code, d.field);
}

/** Вход: 401 на нём — неверный пароль, а не истёкшая сессия */
const LOGIN_FN = /^\/api\/rpc\/auth\/login$/;

/**
 * Отправка вызова серверной функции (shared/rpc.ts): тот же вход, ключ повтора, повтор при обрыве связи и обновление
 * токена, что у api(). Тело готовит oRPC (JSON или multipart с файлом), ответ разбирает тоже он (в том числе файл).
 * Ключ повтора уходит с каждым JSON-вызовом — сервер занимает его только у изменяющих функций.
 */
export async function rpcFetch(request: Request): Promise<Response> {
  // Файл во входе (z.file()): oRPC шлёт multipart — тело байтами, не текстом (текст испортил бы файл).
  // Ключа повтора у такой загрузки нет, как не было у apiBinary: граница multipart своя у каждого вызова
  const files = (request.headers.get('content-type') ?? '').startsWith('multipart/form-data');
  const body = request.method === 'GET' ? undefined : files ? await request.arrayBuffer() : await request.text();
  const sig = accessToken && !files ? `RPC ${request.url} ${body ?? ''}` : null;
  const key = sig ? keyFor(sig) : undefined;
  const send = async () => {
    const headers = new Headers(request.headers);
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    if (key) headers.set('Idempotency-Key', key);
    const device = getDevice();
    if (device) headers.set('X-Device-Token', device.token);
    const sentAt = Date.now();
    const res = await fetch(request.url, { method: request.method, headers, body, credentials: 'same-origin', signal: request.signal });
    if (!res.headers.get('X-From-Cache')) setServerNow(res.headers.get('X-Server-Now'), sentAt);
    return res;
  };
  let res: Response;
  try {
    res = await retrying(send);
  } catch {
    if (sig && key) unsureKeys.set(sig, { key, at: Date.now() });
    throw new ApiError(0, navigator.onLine ? 'Сервер недоступен. Повторите попытку.' : 'Нет связи с интернетом', 'OFFLINE');
  }
  if (sig) unsureKeys.delete(sig);
  // Неверный пароль при входе — ответ, а не истёкшая сессия: обновлять нечего
  if (res.status === 401 && !LOGIN_FN.test(new URL(request.url, location.href).pathname)) {
    if (await refreshToken()) res = await send();
    if (res.status === 401) {
      setToken(null);
      apiEvents.dispatchEvent(new Event('unauthorized'));
      throw new ApiError(401, 'Сессия истекла, войдите заново', 'AUTH_REQUIRED');
    }
  }
  return res;
}

async function authed(path: string, method: string, body: BodyInit | undefined, contentType?: string, extra?: Record<string, string>): Promise<Response> {
  const headers: Record<string, string> = { ...extra };
  if (contentType) headers['Content-Type'] = contentType;
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const device = getDevice();
  if (device) headers['X-Device-Token'] = device.token;
  return fetch(path, { method, headers, credentials: 'same-origin', body });
}

/** Файл, не JSON: фото клиента. Тот же вход и обновление токена, что у api(). */
export async function apiBinary<T>(path: string, body: Blob, contentType: string, headers?: Record<string, string>, method = 'POST'): Promise<T> {
  let res: Response;
  try {
    res = await authed(path, method, body, contentType, headers);
  } catch {
    throw new ApiError(0, navigator.onLine ? 'Сервер недоступен. Повторите попытку.' : 'Нет связи с интернетом', 'OFFLINE');
  }
  if (res.status === 401 && (await refreshToken())) res = await authed(path, method, body, contentType, headers);
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string; field?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Ошибка запроса', data.code, data.field);
  return data as T;
}

/** Файл с сервера (картинка, документ). Адрес в <img> не подходит: туда не встаёт токен входа. */
export async function apiBlob(path: string): Promise<Blob> {
  let res: Response;
  try {
    res = await authed(path, 'GET', undefined);
  } catch {
    throw new ApiError(0, navigator.onLine ? 'Сервер недоступен. Повторите попытку.' : 'Нет связи с интернетом', 'OFFLINE');
  }
  if (res.status === 401 && (await refreshToken())) res = await authed(path, 'GET', undefined);
  if (!res.ok) {
    const d = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new ApiError(res.status, d.error ?? 'Не удалось открыть файл', d.code);
  }
  return res.blob();
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Ошибка';
}
