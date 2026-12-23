import { assertDirectionsFit, assertModuleDeps, type ModuleKey } from '../lib/modules.js';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../lib/audit.js';
import { withTx } from '../lib/db.js';
import { getOpenShift } from '../lib/shift.js';
import { getSettings } from '../lib/settings.js';
import { normalizePhone } from '../lib/phone.js';
import { config } from '../../config.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { BusinessInput, OnboardingInput } from './settings.schema.js';
import { changed } from '../live/index.js';

export async function getBusinessSettings() {
  return ({ ...(await getSettings(pool)), timezone: config.businessTimezone });
}

/** Профиль и правила клуба: часы, долги, брони, чек-листы, автовыход */
export async function updateBusinessSettings(b: BusinessInput, user: AuthUser) {
  const old = await getSettings(pool);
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
            idle_logout_min = COALESCE($18, idle_logout_min),
            updated_at = now()
     WHERE business_id = app_business_id()`,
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
      b.idleLogoutMin ?? null,
    ],
  );
  // Склад выключили — всё, что было на складе, переезжает на бар (движения видны в истории товара)
  if (old.separateWarehouse && b.separateWarehouse === false) {
    await query(
      `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by)
       SELECT id, -warehouse_qty, 'to_bar', 'warehouse', cost_price, 'Отдельный склад выключен', $1::int FROM products WHERE warehouse_qty <> 0
       UNION ALL
       SELECT id, warehouse_qty, 'to_bar', 'bar', cost_price, 'Отдельный склад выключен', $1::int FROM products WHERE warehouse_qty <> 0`,
      [user.id],
    );
    await query('UPDATE products SET stock_qty = stock_qty + warehouse_qty, warehouse_qty = 0 WHERE warehouse_qty <> 0');
    changed('products');
  }
  // Название клуба видно и в списке клубов у администратора системы
  await query('UPDATE businesses SET name = $1 WHERE id = app_business_id()', [b.name]);
  await audit(pool, user.id, 'settings.update', 'business', user.businessId, old, { ...b, phone });
  return (await getSettings(pool));
}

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
    const living = await query(`SELECT 1 FROM hotel_stays WHERE status IN ('in_house', 'unpaid') LIMIT 1`);
    if (living.rowCount) throw new HttpError(409, 'В номерах ещё живут гости или выезд не оплачен. Рассчитайте их — потом выключайте «Гостиницу»', 'MODULE_BUSY', 'modules');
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

/** Включить и выключить модули: зависимые включаются сами, занятый модуль не выключается */
export async function updateModules(modules: ModuleKey[], user: AuthUser) {
  const next = [...new Set(modules)];
  assertDirectionsFit(user.industry, next, user.modules);
  await assertCanDisable(next);
  const old = user.modules;
  // Когда модуль включён впервые — от этого дня идёт его пробный срок в подписке (повторное включение срок не обновляет)
  const added = next.filter((m) => !old.includes(m));
  await query(
    `UPDATE business_settings SET modules = $1, updated_at = now(),
       module_since = module_since || (SELECT COALESCE(jsonb_object_agg(m, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), '{}'::jsonb) FROM unnest($2::text[]) AS m WHERE NOT module_since ? m)
     WHERE business_id = app_business_id()`,
    [next, added],
  );
  await audit(pool, user.id, 'settings.modules', 'business', user.businessId, { modules: old }, { modules: next });
  return ({ modules: next });
}

/** Окно первого входа владельца: название клуба, отрасль и модули */
export async function completeOnboarding(b: OnboardingInput, user: AuthUser) {
  const next = [...new Set(b.modules)];
  assertDirectionsFit(b.industry ?? user.industry, next);
  await assertCanDisable(next);
  await query(
    `UPDATE business_settings SET name = $1, modules = $2, industry = COALESCE($3, industry), onboarding_done = TRUE, updated_at = now()
     WHERE business_id = app_business_id()`,
    [b.name, next, b.industry ?? null],
  );
  await query('UPDATE businesses SET name = $1 WHERE id = app_business_id()', [b.name]);
  await audit(pool, user.id, 'settings.onboarding', 'business', user.businessId, null, { name: b.name, modules: next, industry: b.industry });
  return ({ ok: true });
}

export async function setOwnerWorks(on: boolean, user: AuthUser) {
  return withTx(async (client) => {
    const { rows } = await client.query<{ owner_works: boolean }>('SELECT owner_works FROM business_settings WHERE business_id = app_business_id() FOR UPDATE');
    if (!rows[0] || rows[0].owner_works === on) return { ownerWorks: on };
    // Без прав кассира свою открытую смену он уже не сдаст, а работает он, скорее всего, один
    if (!on && (await getOpenShift(client))?.opened_by === user.id) {
      throw new HttpError(409, 'У вас открыта смена — сначала сдайте её', 'SHIFT_OPEN');
    }
    await client.query('UPDATE business_settings SET owner_works = $1, updated_at = now() WHERE business_id = app_business_id()', [on]);
    await audit(client, user.id, 'settings.owner_works', 'business', user.businessId, { on: !on }, { on });
    return { ownerWorks: on };
  });
}
