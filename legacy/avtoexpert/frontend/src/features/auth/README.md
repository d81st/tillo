# Модуль auth (frontend)

Вся авторизация SPA в одной папке; переносится копированием.

```text
features/auth/
  api/authApi.ts            login / logout / refreshSession / me
  hooks/useAuthSession.ts   проверка cookie-сессии через /me при старте
  model/authMutations.ts    react-query мутации логина/логаута
  model/useAuthStore.ts     zustand-стор профиля (persist в localStorage, без JWT)
  types/auth.ts             AuthUser, UserRole
  types/index.ts            LoginResponse
  ui/Login.tsx              форма входа
```

## Контракт переноса

- axios-клиент `@/shared/api/client` с `withCredentials: true`, CSRF-заголовком и
  single-flight refresh по 401 (клиент импортирует `useAuthStore` из этого модуля
  для `forceLogout`);
- бэкенд с cookie-эндпоинтами `POST /api/login`, `/session/logout`, `/session/refresh`, `/password`, `GET /api/me`, `/sessions`;
- `react-router-dom` (`PrivateRoute` в `app/routing` читает `isAuthenticated` из стора),
  `@/shared/notifications/notify` для тостов.
