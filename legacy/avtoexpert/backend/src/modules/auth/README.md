# Модуль auth (backend)

Самодостаточный вертикальный срез: логин, выдача и обновление токенов,
lockout, middleware аутентификации и CSRF. Переносится в другой проект копированием
этой папки целиком.

```text
modules/auth/
  auth.routes.ts        POST /login, /session/logout, /session/refresh, /password, GET /me, /sessions
  auth.service.ts       проверка пароля, смена пароля, выпуск JWT, cookie-атрибуты
  auth.schemas.ts       Zod-схемы логина и смены пароля
  password.ts           временный пароль, правила нового пароля, bcrypt
  sessions.service.ts   сеансы (устройства), проверка сеанса и учётной записи на каждом запросе
  lockout.service.ts    5 неудачных попыток / 15 минут по (ip, login)
  middleware/auth.ts    authMiddleware (+ AllowPendingPassword), adminMiddleware, requireCreator
  middleware/csrf.ts    double-submit cookie для мутирующих /api запросов
```

## Контракт переноса

Модулю нужно в целевом проекте:

- `env.JWT_SECRET` (≥ 32 символа) и `env.NODE_ENV` (`Secure` cookie вне `development`);
- таблицы `creators` (`id uuid`, `login`, `password_hash` bcrypt, `full_name`, `role 'creator'|'admin'`,
  `must_change_password`, `password_changed_at`, `disabled_at`), `sessions`
  и `auth_failures` (`email`, `client_ip`, `user_agent`, `created_at`), Drizzle-клиент `db`;
- `common/errors/httpError.ts` (`unauthorized`, `forbidden`, `tooManyRequests`), `validate` middleware, `logger`;
- `cookie-parser` и `express-rate-limit` в приложении; `app.set('trust proxy', 1)` за прокси.

Подключение: `app.use('/api', csrfMiddleware); app.use('/api', authRoutes);` и
`authMiddleware` на защищённых роутах. Фронтенд должен слать `withCredentials`
и копировать cookie `csrf_token` в заголовок `X-CSRF-Token` на POST/PATCH/DELETE.

## Поведение

- access-токен 15 минут и refresh-токен 7 дней в HttpOnly cookie (`SameSite=Strict`),
  CSRF-токен в обычной cookie; JWT никогда не возвращается в теле ответа;
- payload access-токена валидируется Zod-схемой, refresh-токен на access-эндпоинтах отвергается;
- `POST /refresh` ограничен 10 запросами в минуту с IP;
- логин/успех/lockout пишутся в лог событиями `auth_failure`, `auth_success`, `auth_lockout`.
