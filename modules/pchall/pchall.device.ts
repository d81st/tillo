import { asSystem, changed, config, type FastifyRequest, HttpError, type NativeRoutes, parseBody, parseId, query, rateLimit, requestOrigin, withBusinessContext, withDefaults } from '@hub/kit';
import { heartbeatSchema, onlineTopupSchema, pairSchema, pcsSchema, sessionsBatchSchema, barSalesBatchSchema, staffLoginSchema, shiftsBatchSchema, topupsBatchSchema } from './pchall.schema.js';
import { appGuests, appInfo, claimAppCode, createOnlineTopup, getOnlineTopup, heartbeat, markOnlineTopupApplied, paidOnlineTopups, resolveApp, syncPcs, uploadSessions, uploadShifts, uploadTopups } from './pchall.app.service.js';
import type { AppRef } from './pchall.types.js';
import { appPrices } from './pchall.prices.service.js';
import { appProducts, uploadBarSales } from './pchall.bar.service.js';
import { appStaff, appStaffLogin } from './pchall.staff.service.js';
import { appCredit } from './pchall.credit.service.js';
import { appLicense } from './pchall.license.service.js';

/*
 * Обмен с установленной кассой ПК-зала (`/api/club-app`, учебник, глава 21). Это адреса, а не серверные функции:
 * формат адресов и JSON зафиксирован у касс, которые уже стоят в залах (apps/hall/src/cloud.ts), — менять его можно
 * только вместе с выпуском кассы. Экраны сайта ходят в серверные функции (pchall.server.ts).
 */

const id = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Подбор кода: 6 цифр — поэтому мало попыток с одного адреса */
const pairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

// Вход в кассу логином Tillo: список сотрудников и проверка пароля (неудачные попытки ограничены, как на сайте)
const staffLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skipSuccessfulRequests: true,
  message: { error: 'Слишком много попыток входа. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

function asApp<T>(req: FastifyRequest, fn: (app: AppRef) => Promise<T>): Promise<T> {
  return asSystem(() => resolveApp(String(req.headers['x-app-key'] ?? ''))).then((app) => {
    if (!app) throw new HttpError(401, 'Приложение отключено от CRM — подключите его заново кодом', 'APP_REVOKED');
    return withBusinessContext(app.businessId, async () => {
      // Модуль «ПК-зал» выключен — касса не обменивается с сайтом (ключ не отзывается: включат — продолжит с очереди)
      const on = await query<{ on: boolean }>(`SELECT 'pchall' = ANY(modules) AS on FROM business_settings WHERE business_id = app_business_id()`);
      if (!on.rows[0]?.on) throw new HttpError(403, 'Модуль «ПК-зал» выключен в настройках бизнеса на сайте', 'MODULE_OFF');
      // Касса вернулась на связь — «на связи» в настройках и отчёты обновятся сами
      if (app.cameOnline) changed('pc-hall', app.businessId);
      return fn(app);
    });
  });
}

/**
 * Запрос кассы, который меняет данные зала (компьютеры, сессии, деньги): после успешного ответа экраны бизнеса
 * узнают о переменах — темой pc-hall и темами из topics. У кассы нет вошедшего сотрудника, поэтому бизнес — явно.
 */
function asAppChange<T>(req: FastifyRequest, fn: (app: AppRef) => Promise<T>, topics: string[] = []): Promise<T> {
  return asApp(req, async (app) => {
    const out = await fn(app);
    for (const t of ['pc-hall', ...topics]) changed(t, app.businessId);
    return out;
  });
}

// Онлайн-пополнение баланса: адрес страницы оплаты — внешний адрес сервера (как у оплаты по QR на сайте)
const origin = (req: FastifyRequest) => config.publicUrl.replace(/\/$/, '') || requestOrigin(req);

/**
 * Приложение ПК-зала: вход по ключу приложения (заголовок X-App-Key), не по сотруднику.
 * Каждый запрос выполняется в контексте бизнеса этого приложения — чужие данные база не покажет.
 * Для слоя адреса открытые (open): ключ проверяет asApp. Родные маршруты Fastify.
 */
export const clubAppRoutes: NativeRoutes = (root) => {
  const r = withDefaults(root, { open: true });
  r.post('/pair', { rateLimit: pairLimiter }, async (req) => {
    const b = parseBody(pairSchema, req.body, 'Введите 6 цифр кода');
    return asSystem(() => claimAppCode(b.code, b.version, b.machine));
  });
  r.get('/me', {}, async (req) => asApp(req, (app) => appInfo(app)));
  r.put('/pcs', {}, async (req) => asAppChange(req, (app) => syncPcs(app, parseBody(pcsSchema, req.body).pcs)));
  r.post('/heartbeat', {}, async (req) => asApp(req, (app) => heartbeat(app, parseBody(heartbeatSchema, req.body))));
  r.post('/sessions', {}, async (req) => asAppChange(req, (app) => uploadSessions(app, parseBody(sessionsBatchSchema, req.body).sessions)));
  // Баланс гостя: пополнения и возвраты остатка с кассы приложения; список гостей — чтобы восстановить балансы после переустановки
  r.post('/topups', {}, async (req) => asAppChange(req, (app) => uploadTopups(app, parseBody(topupsBatchSchema, req.body).topups)));
  r.get('/staff', {}, async (req) => asApp(req, (app) => appStaff(app)));
  // Сначала ключ кассы, потом поля: без ключа — «нет доступа», а не «неверные данные», как у остальных адресов кассы
  r.post('/staff/login', { rateLimit: staffLoginLimiter }, async (req) =>
    asApp(req, (app) => {
      const b = parseBody(staffLoginSchema, req.body);
      return appStaffLogin(app, b.login, b.password);
    }),
  );
  // Бар: каталог для кассы и проданное ею — на сайте это продажи бара со списанием склада
  r.get('/products', {}, async (req) => asApp(req, () => appProducts()));
  r.post('/bar-sales', {}, async (req) => asAppChange(req, (app) => uploadBarSales(app, parseBody(barSalesBatchSchema, req.body).sales), ['sales', 'products']));
  r.get('/prices', {}, async (req) => asApp(req, () => appPrices()));
  r.post('/shifts', {}, async (req) => asAppChange(req, (app) => uploadShifts(app, parseBody(shiftsBatchSchema, req.body).shifts)));
  r.get('/license', {}, async (req) => asApp(req, (app) => appLicense(app, String((req.query as Record<string, unknown>).machine ?? ''))));
  r.get('/credit', {}, async (req) => asApp(req, () => appCredit()));
  r.get('/guests', {}, async (req) => asApp(req, () => appGuests()));
  r.post('/online-topups', {}, async (req, reply) => {
    const out = await asApp(req, (app) => createOnlineTopup(app, parseBody(onlineTopupSchema, req.body), origin(req)));
    reply.code(201);
    return out;
  });
  r.get('/online-topups', {}, async (req) => asApp(req, () => paidOnlineTopups()));
  r.get('/online-topups/:id(^\\d+$)', {}, async (req) => asApp(req, () => getOnlineTopup(id(req))));
  r.post('/online-topups/:id(^\\d+$)/applied', {}, async (req) => asAppChange(req, () => markOnlineTopupApplied(id(req))));
};
