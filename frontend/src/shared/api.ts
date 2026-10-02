/**
 * API-клиент: access-токен + автообновление по refresh-cookie,
 * единая обработка 401 (на логин), 409 (конфликт → событие для перезагрузки данных), офлайн.
 */
const TOKEN_KEY = 'gameclub_token';

let accessToken: string | null = null;
try {
  accessToken = localStorage.getItem(TOKEN_KEY);
} catch {
  accessToken = null;
}

export function getToken(): string | null {
  return accessToken;
}

export function setToken(token: string | null) {
  accessToken = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* приватный режим — токен живёт только в памяти */
  }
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

/** События API: 'conflict' (данные устарели), 'unauthorized' (нужен вход), 'refreshed' (новый пользователь/права) */
export const apiEvents = new EventTarget();

let logoutReason: string | null = null;

/** Почему пользователя выкинуло из приложения (один раз — для экрана входа) */
export function takeLogoutReason(): string | null {
  const r = logoutReason;
  logoutReason = null;
  return r;
}

let refreshing: Promise<boolean> | null = null;

/** Обновить access-токен по httpOnly refresh-cookie (один запрос на всех) */
export function refreshToken(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin' })
      .then(async (res) => {
        if (!res.ok) return false;
        const data = (await res.json()) as { token: string; user: unknown };
        setToken(data.token);
        apiEvents.dispatchEvent(new CustomEvent('refreshed', { detail: data.user }));
        return true;
      })
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

async function doFetch(path: string, method: string, body: unknown): Promise<Response> {
  const headers: Record<string, string> = {};
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

export async function api<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = options.method ?? 'GET';
  let res: Response;
  try {
    res = await doFetch(path, method, options.body);
  } catch {
    throw new ApiError(0, navigator.onLine ? 'Сервер недоступен. Повторите попытку.' : 'Нет связи с интернетом', 'OFFLINE');
  }

  const isAuthCall = path.startsWith('/api/auth/login') || path.startsWith('/api/auth/refresh');
  if (res.status === 401 && !isAuthCall) {
    // Access-токен истёк — пробуем обновить и повторить запрос один раз
    if (await refreshToken()) {
      res = await doFetch(path, method, options.body);
    }
    if (res.status === 401) {
      setToken(null);
      apiEvents.dispatchEvent(new Event('unauthorized'));
      throw new ApiError(401, 'Сессия истекла, войдите заново', 'AUTH_REQUIRED');
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data as { error?: string; code?: string; field?: string };
    if (res.status === 409) apiEvents.dispatchEvent(new CustomEvent('conflict', { detail: d.code }));
    // Клуб заблокирован администратором системы — выходим и показываем причину на экране входа
    if (res.status === 403 && d.code === 'CLUB_BLOCKED') {
      logoutReason = d.error ?? 'Клуб заблокирован';
      setToken(null);
      apiEvents.dispatchEvent(new Event('unauthorized'));
    }
    throw new ApiError(res.status, d.error ?? 'Ошибка запроса', d.code, d.field);
  }
  return data as T;
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Ошибка';
}
