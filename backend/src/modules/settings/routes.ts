import { Router } from 'express';
import { MODULES, assertModuleDeps, requireModule, type ModuleKey } from '../../lib/modules.js';
import { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { audit } from '../../lib/audit.js';
import { INDUSTRIES, getSettings } from '../../lib/settings.js';
import { normalizePhone } from '../../lib/phone.js';
import { config } from '../../config.js';
import { mountStationRates } from './rates.routes.js';

export const settingsRouter = Router();
settingsRouter.use(authRequired);
// Тарифы и пакеты — часть модуля «Точки»
settingsRouter.use(['/rate-plans', '/packages'], requireModule('stations'));

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const time = (msg: string) => z.string().regex(TIME_RE, msg);

// ---------- Профиль клуба ----------
settingsRouter.get(
  '/business',
  asyncHandler(async (_req, res) => {
    res.json({ ...(await getSettings(pool)), timezone: config.clubTimezone });
  }),
);

settingsRouter.put(
  '/business',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const b = parseBody(
      z.object({
        name: z.string().trim().min(1, 'Укажите название клуба').max(60),
        phone: z.string().max(30).optional().default(''),
        address: z.string().trim().max(200).optional().default(''),
        openTime: time('Время в формате ЧЧ:ММ'),
        closeTime: time('Время в формате ЧЧ:ММ'),
        // Склад отдельно от бара (продают только с бара)
        separateWarehouse: z.boolean().optional(),
        industry: z.enum(INDUSTRIES).optional(),
        // Долги: лимиты по умолчанию, срок возврата, быстрые причины
        creditLimitNormal: z.number().int().min(0).optional(),
        creditLimitReliable: z.number().int().min(0).optional(),
        debtTermDays: z.number().int().min(1, 'Срок — от 1 дня').max(365, 'Срок — не больше 365 дней').optional(),
        debtReasons: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
        // Брони
        bookingGraceMin: z.number().int().min(0, 'От 0 минут').max(120, 'Не больше 120 минут').optional(),
        bookingNoShowMin: z.number().int().min(5, 'От 5 минут').max(240, 'Не больше 240 минут').optional(),
        bookingDaysAhead: z.number().int().min(1, 'От 1 дня').max(365, 'Не больше 365 дней').optional(),
        // Старт с опозданием: 0 — выключен
        lateStartMaxMin: z.number().int().min(0, 'От 0 минут').max(120, 'Не больше 120 минут').optional(),
        // Чек-листы смены: до 20 пунктов, каждый до 80 символов
        checklistOpen: z.array(z.string().trim().min(1).max(80, 'Пункт чек-листа — до 80 символов')).max(20, 'Не больше 20 пунктов').optional(),
        checklistClose: z.array(z.string().trim().min(1).max(80, 'Пункт чек-листа — до 80 символов')).max(20, 'Не больше 20 пунктов').optional(),
        // Работы владельца за кассой больше нет: поле принимается от старых экранов и игнорируется
        ownerWorks: z.boolean().optional(),
        // Автовыход сотрудников при простое: 0 — выключен
        idleLogoutMin: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60)]).optional(),
      }),
      req.body,
    );
    const old = await getSettings(pool);
    b.ownerWorks = undefined;
    // «Надёжному» доверяют больше — его лимит не может быть меньше лимита «Обычного»
    const normal = b.creditLimitNormal ?? old.creditLimitNormal;
    const reliable = b.creditLimitReliable ?? old.creditLimitReliable;
    if (reliable < normal) {
      throw new HttpError(400, 'Лимит «Надёжного» не может быть меньше «Обычного»', 'VALIDATION', 'creditLimitReliable');
    }
    if ((b.bookingNoShowMin ?? old.bookingNoShowMin) <= (b.bookingGraceMin ?? old.bookingGraceMin)) {
      throw new HttpError(400, '«Не пришёл» — позже, чем «опаздывает»', 'VALIDATION', 'bookingNoShowMin');
    }
    const phone = normalizePhone(b.phone);
    await query(
      `UPDATE business_settings SET name = $1, phone = $2, address = $3, open_time = $4, close_time = $5,
              allow_negative_stock = FALSE,
              separate_warehouse = COALESCE($6, separate_warehouse),
              industry = COALESCE($17, industry),
              credit_limit_normal = COALESCE($7, credit_limit_normal),
              credit_limit_reliable = COALESCE($8, credit_limit_reliable),
              debt_term_days = COALESCE($9, debt_term_days),
              debt_reasons = COALESCE($10, debt_reasons),
              booking_grace_min = COALESCE($11, booking_grace_min),
              booking_noshow_min = COALESCE($12, booking_noshow_min),
              booking_days_ahead = COALESCE($13, booking_days_ahead),
              late_start_max_min = COALESCE($14, late_start_max_min),
              checklist_open = COALESCE($15, checklist_open),
              checklist_close = COALESCE($16, checklist_close),
              owner_works = COALESCE($18, owner_works),
              idle_logout_min = COALESCE($19, idle_logout_min),
              updated_at = now()
       WHERE club_id = app_club_id()`,
      [
        b.name,
        phone,
        b.address,
        b.openTime,
        b.closeTime,
        b.separateWarehouse ?? null,
        b.creditLimitNormal ?? null,
        b.creditLimitReliable ?? null,
        b.debtTermDays ?? null,
        b.debtReasons ? [...new Set(b.debtReasons)] : null,
        b.bookingGraceMin ?? null,
        b.bookingNoShowMin ?? null,
        b.bookingDaysAhead ?? null,
        b.lateStartMaxMin ?? null,
        b.checklistOpen ? [...new Set(b.checklistOpen)] : null,
        b.checklistClose ? [...new Set(b.checklistClose)] : null,
        b.industry ?? null,
        b.ownerWorks ?? null,
        b.idleLogoutMin ?? null,
      ],
    );
    if (b.ownerWorks !== undefined && b.ownerWorks !== old.ownerWorks) {
      await audit(pool, req.user!.id, 'settings.owner_works', 'business', req.user!.clubId, { ownerWorks: old.ownerWorks }, { ownerWorks: b.ownerWorks });
    }
    // Склад выключили — всё, что было на складе, переезжает на бар (движения видны в истории товара)
    if (old.separateWarehouse && b.separateWarehouse === false) {
      await query(
        `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by)
         SELECT id, -warehouse_qty, 'to_bar', 'warehouse', cost_price, 'Отдельный склад выключен', $1::int FROM products WHERE warehouse_qty <> 0
         UNION ALL
         SELECT id, warehouse_qty, 'to_bar', 'bar', cost_price, 'Отдельный склад выключен', $1::int FROM products WHERE warehouse_qty <> 0`,
        [req.user!.id],
      );
      await query('UPDATE products SET stock_qty = stock_qty + warehouse_qty, warehouse_qty = 0 WHERE warehouse_qty <> 0');
    }
    // Название клуба видно и в списке клубов у администратора системы
    await query('UPDATE clubs SET name = $1 WHERE id = app_club_id()', [b.name]);
    await audit(pool, req.user!.id, 'settings.update', 'business', req.user!.clubId, old, { ...b, phone });
    res.json(await getSettings(pool));
  }),
);

mountStationRates(settingsRouter);


// ---------- Модули клуба ----------
const modulesSchema = z.array(z.enum(MODULES)).max(MODULES.length);

/** Выключить модуль можно, только если по нему ничего не «висит» */
async function assertCanDisable(next: ModuleKey[]) {
  // Модуль без того, что ему нужно (бронь без точек, бот без долгов), не включается
  assertModuleDeps(next);
  if (!next.includes('bookings')) {
    const b = await query(`SELECT COUNT(*)::int AS n FROM bookings WHERE status = 'booked'`);
    if (b.rows[0].n > 0) {
      throw new HttpError(409, `Есть ожидаемые брони: ${b.rows[0].n}. Отмените их — потом выключайте «Бронирование»`, 'MODULE_BUSY', 'modules');
    }
  }
  if (!next.includes('stations')) {
    const s = await query('SELECT 1 FROM sessions WHERE status = $1 LIMIT 1', ['active']);
    if (s.rowCount) throw new HttpError(409, 'Сначала закройте активные сессии — потом выключайте «Точки»', 'MODULE_BUSY', 'modules');
  }
  if (!next.includes('hotel')) {
    const living = await query(`SELECT 1 FROM hotel_stays WHERE status = 'in_house' LIMIT 1`);
    if (living.rowCount) throw new HttpError(409, 'В номерах ещё живут гости. Выселите их — потом выключайте «Гостиницу»', 'MODULE_BUSY', 'modules');
  }
  if (!next.includes('shop')) {
    const open = await query(`SELECT 1 FROM shop_orders WHERE status = 'open' LIMIT 1`);
    if (open.rowCount) throw new HttpError(409, 'Есть неоплаченные заказы магазина. Оплатите или отмените их — потом выключайте «Интернет-магазин»', 'MODULE_BUSY', 'modules');
  }
  if (!next.includes('delivery')) {
    const out = await query(`SELECT 1 FROM shop_orders WHERE fulfillment = 'delivery' AND status <> 'cancelled' AND delivery_status = 'out' LIMIT 1`);
    if (out.rowCount) throw new HttpError(409, 'Курьер ещё везёт заказ. Отметьте доставку — потом выключайте «Доставку»', 'MODULE_BUSY', 'modules');
  }
  if (!next.includes('shifts')) {
    const s = await query(`SELECT 1 FROM shifts WHERE status = 'open' LIMIT 1`);
    if (s.rowCount) throw new HttpError(409, 'Сначала закройте смену — потом выключайте «Смены и касса»', 'MODULE_BUSY', 'modules');
  }
  // Долги нельзя «спрятать», пока клиенты должны или погашения ждут утверждения — деньги пропали бы из вида
  if (!next.includes('debts')) {
    const d = await query<{ customers: number; total: string; pending: number }>(
      `SELECT (SELECT COUNT(*)::int FROM (SELECT customer_id FROM debt_ledger GROUP BY customer_id HAVING SUM(amount) > 0) x) AS customers,
              (SELECT COALESCE(SUM(b), 0) FROM (SELECT SUM(amount) AS b FROM debt_ledger GROUP BY customer_id HAVING SUM(amount) > 0) y) AS total,
              (SELECT COUNT(*)::int FROM payments WHERE voided_at IS NULL AND review_status IN ('pending', 'disputed')) AS pending`,
    );
    const r = d.rows[0];
    if (r.customers > 0) {
      throw new HttpError(
        409,
        `Клиенты ещё должны: ${r.customers} чел. на ${Number(r.total).toLocaleString('ru-RU')} сум. Примите оплату или спишите долги — потом выключайте «Долги»`,
        'MODULE_BUSY',
        'modules',
      );
    }
    if (r.pending > 0) {
      throw new HttpError(409, `Погашения ждут решения владельца: ${r.pending}. Разберите их — потом выключайте «Долги»`, 'MODULE_BUSY', 'modules');
    }
  }
}

settingsRouter.put(
  '/modules',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => {
    const { modules } = parseBody(z.object({ modules: modulesSchema }), req.body);
    const next = [...new Set(modules)];
    await assertCanDisable(next);
    const old = req.user!.modules;
    await query('UPDATE business_settings SET modules = $1, updated_at = now() WHERE club_id = app_club_id()', [next]);
    await audit(pool, req.user!.id, 'settings.modules', 'business', req.user!.clubId, { modules: old }, { modules: next });
    res.json({ modules: next });
  }),
);

// Окно первого входа владельца: название клуба и модули
settingsRouter.post(
  '/onboarding',
  asyncHandler(async (req, res) => {
    if (req.user!.role !== 'owner') throw new HttpError(403, 'Первую настройку клуба делает владелец', 'FORBIDDEN');
    const b = parseBody(
      z.object({ name: z.string().trim().min(1, 'Укажите название клуба').max(60), modules: modulesSchema, industry: z.enum(INDUSTRIES).optional() }),
      req.body,
    );
    const next = [...new Set(b.modules)];
    await assertCanDisable(next);
    await query(
      `UPDATE business_settings SET name = $1, modules = $2, industry = COALESCE($3, industry), onboarding_done = TRUE, updated_at = now()
       WHERE club_id = app_club_id()`,
      [b.name, next, b.industry ?? null],
    );
    await query('UPDATE clubs SET name = $1 WHERE id = app_club_id()', [b.name]);
    await audit(pool, req.user!.id, 'settings.onboarding', 'business', req.user!.clubId, null, { name: b.name, modules: next, industry: b.industry });
    res.json({ ok: true });
  }),
);
