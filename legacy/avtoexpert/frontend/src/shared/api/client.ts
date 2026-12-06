import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { useAuthStore } from '@/features/auth/model/useAuthStore';
import { sanitizeErrorMessage } from '@/shared/api/error-mapping';
import { useGlobalLoadingStore } from '@/shared/loading/useGlobalLoadingStore';
import { notify } from '@/shared/notifications/notify';

/**
 * HTTP verbs that change server state. For these verbs the request interceptor
 * mirrors the non-HttpOnly `csrf_token` cookie into the `X-CSRF-Token` header
 * so the backend `csrfMiddleware` can perform double-submit validation.
 * Safe methods (GET/HEAD/OPTIONS) are bypassed.
 */
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const apiClient = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
  // by the backend on POST /api/login. axios must include those cookies on
  // every request so the cookie-based authMiddleware can read `access_token`.
  withCredentials: true,
});

// --- Refresh_Coordinator module-level state ---

/**
 * Общий in-flight Promise single-flight refresh: `null` — refresh не идёт.
 * Любой 401 либо подписывается на существующий Promise, либо запускает новый;
 * сбрасывается в `finally`, чтобы следующий 401 начал новую попытку.
 */
let inFlightRefresh: Promise<void> | null = null;

/**
 * `window.location.href = '/login'` асинхронен, и несколько 401-веток могут
 * сработать подряд; гард гарантирует ровно один logout + redirect.
 */
let logoutTriggered = false;

/**
 * Возвращает текущий refresh-Promise или запускает новый. `authService`
 * импортируется динамически, чтобы избежать циклической зависимости.
 */
const ensureRefresh = (): Promise<void> => {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }
  inFlightRefresh = import('@/features/auth/api/authApi')
    .then(({ authService }) => authService.refreshSession())
    .finally(() => {
      inFlightRefresh = null;
    });
  return inFlightRefresh;
};

/** Ровно один глобальный logout + hard-redirect на /login. */
const forceLogout = (): void => {
  if (logoutTriggered) {
    return;
  }
  logoutTriggered = true;
  useAuthStore.getState().logout();
  window.location.href = '/login';
};

/**
 * Сброс состояния refresh-координатора между тестами (в браузере его
 * сбрасывает hard-reload). Только для тестов.
 */
export const __resetAuthClientForTests = (): void => {
  inFlightRefresh = null;
  logoutTriggered = false;
};

/**
 * Decrements the global loading counter for non-background requests. Runs
 * before any other handling so the counter never gets stuck.
 */
const finalizeRequest = (config: { background?: boolean } | undefined) => {
  if (!config?.background) {
    useGlobalLoadingStore.getState().decrementRequests();
  }
};

/** Reads a cookie value; `csrf_token` is non-HttpOnly on purpose. */
const readCookie = (name: string): string | null => {
  if (typeof document === 'undefined') {
    return null;
  }
  const target = `${name}=`;
  const parts = document.cookie ? document.cookie.split('; ') : [];
  for (const part of parts) {
    if (part.startsWith(target)) {
      return decodeURIComponent(part.slice(target.length));
    }
  }
  return null;
};

// --- REQUEST INTERCEPTOR ---
apiClient.interceptors.request.use(
  (config: InternalAxiosRequestConfig) => {
    // the X-CSRF-Token header so the backend csrfMiddleware can verify the
    // double-submit. Safe verbs (GET/HEAD/OPTIONS) are skipped.
    const method = (config.method ?? 'get').toUpperCase();
    if (MUTATING_METHODS.has(method)) {
      const csrfToken = readCookie('csrf_token');
      if (csrfToken) {
        config.headers.set('X-CSRF-Token', csrfToken);
      }
    }

    // Increment only for non-background requests
    if (!config.background) {
      useGlobalLoadingStore.getState().incrementRequests();
    }

    return config;
  },
  (error) => Promise.reject(error),
);

// --- RESPONSE INTERCEPTOR ---
apiClient.interceptors.response.use(
  (response) => {
    // Decrement on success
    finalizeRequest(response.config);
    return response;
  },
  async (error: AxiosError) => {
    // Decrement even on error/cancel, before any other branch
    finalizeRequest(error.config);

    // 403 «сначала смените временный пароль»: отметить в профиле —
    // PrivateRoute переведёт на страницу смены пароля. Без всплывающей ошибки.
    if (
      error.response?.status === 403 &&
      (error.response.data as { error?: unknown } | undefined)?.error === 'password_change_required'
    ) {
      const { user, setUser } = useAuthStore.getState();
      if (user && !user.must_change_password) {
        setUser({ ...user, must_change_password: true });
      }
      return Promise.reject(error);
    }

    // 403 «CSRF token mismatch»: ключ защиты устарел или стёрт браузером.
    // Как и с 401, продлеваем вход (refresh выдаёт новый ключ) и повторяем.
    const csrfRejected =
      error.response?.status === 403 &&
      (error.response.data as { error?: unknown } | undefined)?.error === 'CSRF token mismatch';

    if (error.response?.status === 401 || csrfRejected) {
      // 401 handling:
      //
      // | config.url | _retried | Refresh? | Retry? | forceLogout? |
      // |-------------|----------|----------|--------|--------------|
      // | /login | — | no | no | no |
      // | /session/logout | — | no | no | no |
      // | /session/refresh | — | no | no | yes |
      // | any other | false | yes | yes/no | yes (reject) |
      // | any other | true | no | no | yes |
      const cfg = error.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
      const url = cfg?.url ?? '';

      // /login: bad creds / lockout. Reject caller; никакого
      // refresh и никакого forceLogout, иначе login-форма не сможет
      // показать inline-toast перед hard-redirect'ом.
      if (url === '/login') {
        return Promise.reject(error);
      }

      // /logout: серверный logout сам по себе не должен запускать
      // refresh-эпоху. Reject пробрасывается в `authService.logout`,
      // который проглатывает ошибку в catch.
      if (url === '/session/logout') {
        return Promise.reject(error);
      }

      // /refresh: refresh expired/revoked. Terminal sink.
      if (url === '/session/refresh') {
        forceLogout();
        return Promise.reject(error);
      }

      // retry уже исчерпан, второй refresh запрещён.
      if (cfg?._retried) {
        forceLogout();
        return Promise.reject(error);
      }

      // single-flight refresh + однократный retry.
      // На retry request interceptor отработает повторно и подставит свежий
      // `X-CSRF-Token` из обновлённой `csrf_token` cookie.
      try {
        await ensureRefresh();
      } catch {
        // refresh провалился (401 / network error). Terminal sink.
        forceLogout();
        return Promise.reject(error);
      }

      if (!cfg) {
        // Edge: axios отдал error без config (теоретически невозможно для
        // нашего request flow, но TS требует guard). Идём в terminal sink,
        // чтобы не зависнуть в неопределённом состоянии.
        forceLogout();
        return Promise.reject(error);
      }

      cfg._retried = true;
      return apiClient(cfg);
    }

    // Derive user-facing message via the central sanitizer and
    // surface it on `error.message` for any consumers that read it directly.
    const userMessage = sanitizeErrorMessage(error);
    error.message = userMessage;

    // Automatic toast for unhandled errors. Background requests
    // (e.g. autosave) and locally-handled requests (silent) are excluded
    // to avoid duplicate or misleading notifications.
    if (!error.config?.silent && !error.config?.background) {
      notify.error(userMessage);
    }

    return Promise.reject(error);
  },
);

export default apiClient;
