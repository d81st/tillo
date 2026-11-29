import { randomUUID } from 'node:crypto';
import { query } from '../../db/pool.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { HttpError } from '../../middleware/errors.js';
import { pricesSchema, type PricesInput } from './pchall.schema.js';

/**
 * Цены ПК-зала: тарифы зон и пакеты задаёт владелец на сайте, касса приложения забирает их при обмене
 * (версия прайса — в ответе на heartbeat). Пока прайса на сайте нет, касса ведёт цены сама.
 */

export interface PricesView {
  /** Прайс на сайте; null — ещё не задан (цены ведёт касса) */
  prices: (PricesInput & { version: number; updatedAt: string }) | null;
  /** Что сейчас в кассе — чтобы взять за основу */
  reported: { tariffs: unknown[]; packages: unknown[] } | null;
  /** Зоны компьютеров зала — подсказка для тарифов */
  zones: string[];
}

export async function getPrices(): Promise<PricesView> {
  const [p, rep, zones] = await Promise.all([
    query<{ tariffs: PricesInput['tariffs']; packages: PricesInput['packages']; version: number; updated_at: Date }>(
      'SELECT tariffs, packages, version, updated_at FROM pc_prices WHERE business_id = app_business_id()',
    ),
    query<{ reported_prices: { tariffs: unknown[]; packages: unknown[] } | null }>(
      'SELECT reported_prices FROM club_apps WHERE business_id = app_business_id() AND revoked_at IS NULL AND reported_prices IS NOT NULL ORDER BY last_seen_at DESC NULLS LAST LIMIT 1',
    ),
    query<{ zone: string }>(`SELECT DISTINCT zone FROM pc_hosts WHERE business_id = app_business_id() AND is_active AND zone <> '' ORDER BY zone`),
  ]);
  const r = p.rows[0];
  return {
    prices: r ? { tariffs: r.tariffs, packages: r.packages, version: r.version, updatedAt: r.updated_at.toISOString() } : null,
    reported: rep.rows[0]?.reported_prices ?? null,
    zones: zones.rows.map((z) => z.zone),
  };
}

export async function savePrices(d: PricesInput, userId: number): Promise<PricesView> {
  // Новым пакетам — постоянный номер: по нему касса отличит новый пакет от изменённого
  const packages = d.packages.map((p) => ({ ...p, key: p.key ?? randomUUID() }));
  await withTx(async (db) => {
    await db.query(
      `INSERT INTO pc_prices (tariffs, packages, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (business_id) DO UPDATE SET tariffs = EXCLUDED.tariffs, packages = EXCLUDED.packages,
         version = pc_prices.version + 1, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [JSON.stringify(d.tariffs), JSON.stringify(packages), userId],
    );
    await audit(db, userId, 'pchall.prices', 'pc_prices', null, null, { tariffs: d.tariffs.length, packages: packages.length });
  });
  return getPrices();
}

/** Для кассы: текущая версия прайса (0 — прайса нет) */
export async function pricesVersion(): Promise<number> {
  const { rows } = await query<{ version: number }>('SELECT version FROM pc_prices WHERE business_id = app_business_id()');
  return rows[0]?.version ?? 0;
}

/** Для кассы: прайс целиком */
export async function appPrices() {
  const { rows } = await query<{ tariffs: unknown; packages: unknown; version: number }>('SELECT tariffs, packages, version FROM pc_prices WHERE business_id = app_business_id()');
  if (!rows[0]) throw new HttpError(404, 'Цены на сайте не заданы — касса ведёт их сама', 'NO_PRICES');
  // Прайс в базе проверен при сохранении; проверка ещё раз — защита кассы от испорченной записи
  const ok = pricesSchema.safeParse({ tariffs: rows[0].tariffs, packages: rows[0].packages });
  if (!ok.success) throw new HttpError(500, 'Прайс на сайте испорчен — сохраните его заново', 'BAD_PRICES');
  return { version: rows[0].version, ...ok.data };
}
