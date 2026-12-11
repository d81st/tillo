/**
 * Запросы к серверу зала. В программе «Касса Tillo» (Tauri) экран вшит в саму программу и ходит к серверу зала на этом
 * компьютере по адресу http://localhost:4780; сервер узнаёт программу по её метке (Origin), которую браузер подделать
 * не может. В браузере при разработке — те же адреса /api через прокси Vite.
 * Ключ входа живёт в программе до выхода или 16 часов.
 */

const TOKEN_KEY = 'tillo-hall-token';

/** Окно программы Tauri, а не вкладка браузера */
export const inApp = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/**
 * Сервер зала на этом компьютере. Порт — 4780, как у службы TilloKassa.exe по умолчанию; другой порт придётся вписать
 * и сюда, и в разрешённые адреса окна (src-tauri/tauri.conf.json, connect-src). При разработке окно открывает экран
 * с сервера Vite — тогда запросы идут через его прокси, как в браузере
 */
const BASE = inApp && !import.meta.env.DEV ? 'http://localhost:4780/api' : '/api';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

let token: string | null = null;
try {
  token = localStorage.getItem(TOKEN_KEY);
} catch {
  // Хранилище закрыто — вход проживёт до закрытия окна
}

/** Ключ перестал действовать — экран возвращается ко входу */
let onAuthLost: () => void = () => {};
export const setAuthLostHandler = (fn: () => void) => {
  onAuthLost = fn;
};

export const hasToken = () => !!token;

export function setToken(next: string | null): void {
  token = next;
  try {
    if (next) localStorage.setItem(TOKEN_KEY, next);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // см. выше
  }
}

export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('NETWORK', 'Нет связи с сервером зала', 0);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) {
    if (res.status === 401 && data.code === 'AUTH') {
      setToken(null);
      onAuthLost();
    }
    throw new ApiError(data.code ?? 'ERROR', data.error ?? 'Не получилось', res.status);
  }
  return data as T;
}

export const get = <T>(path: string) => api<T>('GET', path);
export const post = <T>(path: string, body?: unknown) => api<T>('POST', path, body ?? {});
export const put = <T>(path: string, body?: unknown) => api<T>('PUT', path, body ?? {});
export const del = <T>(path: string) => api<T>('DELETE', path);

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : 'Не получилось');
