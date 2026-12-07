import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { asSystem, query, withBusinessContext } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { requireModule } from '../../core/lib/modules.js';
import { config } from '../../config.js';
import { creditLimitsSchema, appNameSchema, heartbeatSchema, onlineTopupSchema, pairSchema, pcsSchema, sessionsBatchSchema, barSalesBatchSchema, staffLoginSchema, pricesSchema, sessionsListSchema, shiftsBatchSchema, topupsBatchSchema } from './pchall.schema.js';
import { createApp, listPcGuests, listPcSessions, listPcTopups, newAppCode, pcHallOverview, renameApp, revokeApp } from './pchall.service.js';
import { appGuests, appInfo, claimAppCode, createOnlineTopup, getOnlineTopup, heartbeat, markOnlineTopupApplied, paidOnlineTopups, resolveApp, syncPcs, uploadSessions, uploadShifts, uploadTopups } from './pchall.app.service.js';
import type { AppRef } from './pchall.types.js';
import { appPrices, getPrices, savePrices } from './pchall.prices.service.js';
import { appProducts, uploadBarSales } from './pchall.bar.service.js';
import { appStaff, appStaffLogin } from './pchall.staff.service.js';
import { appCredit, getCredit, saveCredit } from './pchall.credit.service.js';
import { appLicense } from './pchall.license.service.js';

/** CRM: подключённые приложения ПК-зала, компьютеры и сессии */
export const pcHallRouter = Router();
pcHallRouter.use(authRequired, requireModule('pchall'));
pcHallRouter.get('/', requirePerm('settings.manage', 'reports.view'), asyncHandler(async (_req, res) => res.json(await pcHallOverview())));
pcHallRouter.get('/sessions', requirePerm('reports.view'), asyncHandler(async (req, res) => {
  const q = parseBody(sessionsListSchema, req.query);
  res.json(await listPcSessions(q.from, q.to));
}));
// Баланс гостей: пополнения и возвраты остатка, у кого сколько лежит
pcHallRouter.get('/topups', requirePerm('reports.view'), asyncHandler(async (req, res) => {
  const q = parseBody(sessionsListSchema, req.query);
  res.json(await listPcTopups(q.from, q.to));
}));
pcHallRouter.get('/guests', requirePerm('reports.view'), asyncHandler(async (_req, res) => res.json(await listPcGuests())));
const manage = requirePerm('settings.manage');
pcHallRouter.get('/prices', requirePerm('settings.manage', 'reports.view'), asyncHandler(async (_req, res) => res.json(await getPrices())));
pcHallRouter.get('/credit', requirePerm('settings.manage', 'reports.view'), asyncHandler(async (_req, res) => res.json(await getCredit())));
pcHallRouter.put('/credit', manage, asyncHandler(async (req, res) => res.json(await saveCredit(parseBody(creditLimitsSchema, req.body), req.user!.id))));
pcHallRouter.put('/prices', manage, asyncHandler(async (req, res) => res.json(await savePrices(parseBody(pricesSchema, req.body), req.user!.id))));
pcHallRouter.post('/apps', manage, asyncHandler(async (req, res) => res.status(201).json(await createApp(parseBody(appNameSchema, req.body).name, req.user!))));
pcHallRouter.post('/apps/:id(\\d+)/code', manage, asyncHandler(async (req, res) => res.json(await newAppCode(parseId(req.params.id), req.user!))));
pcHallRouter.put('/apps/:id(\\d+)', manage, asyncHandler(async (req, res) => res.json(await renameApp(parseId(req.params.id), parseBody(appNameSchema, req.body).name, req.user!))));
pcHallRouter.delete('/apps/:id(\\d+)', manage, asyncHandler(async (req, res) => res.json(await revokeApp(parseId(req.params.id), req.user!))));

/**
 * Приложение ПК-зала: вход по ключу приложения (заголовок X-App-Key), не по сотруднику.
 * Каждый запрос выполняется в контексте бизнеса этого приложения — чужие данные база не покажет.
 */
export const clubAppRouter = Router();

/** Подбор кода: 6 цифр — поэтому мало попыток с одного адреса */
const pairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

clubAppRouter.post(
  '/pair',
  pairLimiter,
  asyncHandler(async (req, res) => {
    const b = parseBody(pairSchema, req.body, 'Введите 6 цифр кода');
    res.json(await asSystem(() => claimAppCode(b.code, b.version, b.machine)));
  }),
);

function asApp<T>(req: Request, fn: (app: AppRef) => Promise<T>): Promise<T> {
  return asSystem(() => resolveApp(String(req.headers['x-app-key'] ?? ''))).then((app) => {
    if (!app) throw new HttpError(401, 'Приложение отключено от CRM — подключите его заново кодом', 'APP_REVOKED');
    return withBusinessContext(app.businessId, async () => {
      // Модуль «ПК-зал» выключен — касса не обменивается с сайтом (ключ не отзывается: включат — продолжит с очереди)
      const on = await query<{ on: boolean }>(`SELECT 'pchall' = ANY(modules) AS on FROM business_settings WHERE business_id = app_business_id()`);
      if (!on.rows[0]?.on) throw new HttpError(403, 'Модуль «ПК-зал» выключен в настройках бизнеса на сайте', 'MODULE_OFF');
      return fn(app);
    });
  });
}

clubAppRouter.get('/me', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => appInfo(app)))));
clubAppRouter.put('/pcs', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => syncPcs(app, parseBody(pcsSchema, req.body).pcs)))));
clubAppRouter.post('/heartbeat', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => heartbeat(app, parseBody(heartbeatSchema, req.body))))));
clubAppRouter.post('/sessions', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => uploadSessions(app, parseBody(sessionsBatchSchema, req.body).sessions)))));
// Баланс гостя: пополнения и возвраты остатка с кассы приложения; список гостей — чтобы восстановить балансы после переустановки
clubAppRouter.post('/topups', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => uploadTopups(app, parseBody(topupsBatchSchema, req.body).topups)))));
// Вход в кассу логином Tillo: список сотрудников и проверка пароля (неудачные попытки ограничены, как на сайте)
const staffLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток входа. Подождите 15 минут.', code: 'RATE_LIMIT' },
});
clubAppRouter.get('/staff', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => appStaff(app)))));
// Сначала ключ кассы, потом поля: без ключа — «нет доступа», а не «неверные данные», как у остальных адресов кассы
clubAppRouter.post('/staff/login', staffLoginLimiter, asyncHandler(async (req, res) => {
  res.json(await asApp(req, (app) => {
    const b = parseBody(staffLoginSchema, req.body);
    return appStaffLogin(app, b.login, b.password);
  }));
}));
// Бар: каталог для кассы и проданное ею — на сайте это продажи бара со списанием склада
clubAppRouter.get('/products', asyncHandler(async (req, res) => res.json(await asApp(req, () => appProducts()))));
clubAppRouter.post('/bar-sales', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => uploadBarSales(app, parseBody(barSalesBatchSchema, req.body).sales)))));
clubAppRouter.get('/prices', asyncHandler(async (req, res) => res.json(await asApp(req, () => appPrices()))));
clubAppRouter.post('/shifts', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => uploadShifts(app, parseBody(shiftsBatchSchema, req.body).shifts)))));
clubAppRouter.get('/license', asyncHandler(async (req, res) => res.json(await asApp(req, (app) => appLicense(app, String(req.query.machine ?? ''))))));
clubAppRouter.get('/credit', asyncHandler(async (req, res) => res.json(await asApp(req, () => appCredit()))));
clubAppRouter.get('/guests', asyncHandler(async (req, res) => res.json(await asApp(req, () => appGuests()))));

// Онлайн-пополнение баланса: ссылка на оплату для гостя, список оплаченных и подтверждение зачисления.
// Адрес страницы оплаты — внешний адрес сервера (как у оплаты по QR на сайте)
const origin = (req: Request) => config.publicUrl.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
clubAppRouter.post('/online-topups', asyncHandler(async (req, res) => res.status(201).json(await asApp(req, (app) => createOnlineTopup(app, parseBody(onlineTopupSchema, req.body), origin(req))))));
clubAppRouter.get('/online-topups', asyncHandler(async (req, res) => res.json(await asApp(req, () => paidOnlineTopups()))));
clubAppRouter.get('/online-topups/:id(\\d+)', asyncHandler(async (req, res) => res.json(await asApp(req, () => getOnlineTopup(parseId(req.params.id))))));
clubAppRouter.post('/online-topups/:id(\\d+)/applied', asyncHandler(async (req, res) => res.json(await asApp(req, () => markOnlineTopupApplied(parseId(req.params.id))))));
