import { randomBytes } from 'node:crypto';
import { asSystem, pool, query, withBusinessContext } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { audit } from '../../core/lib/audit.js';
import type { AuthUser } from '../../middleware/auth.js';

/**
 * QR-меню: гость сканирует код на столе и видит меню с ценами — без входа и без приложения.
 * Адрес — /m/<код>: код секретный (не номер бизнеса), его можно сменить, и старые наклейки перестанут работать.
 */

const newToken = () => randomBytes(12).toString('base64url');

export async function menuLink() {
  const cur = await query<{ menu_token: string | null }>('SELECT menu_token FROM business_settings WHERE business_id = app_business_id()');
  if (cur.rows[0]?.menu_token) return { token: cur.rows[0].menu_token };
  const token = newToken();
  await query('UPDATE business_settings SET menu_token = $1 WHERE business_id = app_business_id()', [token]);
  return { token };
}

export async function resetMenuLink(user: AuthUser) {
  const token = newToken();
  await query('UPDATE business_settings SET menu_token = $1 WHERE business_id = app_business_id()', [token]);
  await audit(pool, user.id, 'cafe.menu_link_reset', 'business', user.businessId);
  return { token };
}

interface MenuItem {
  id: number;
  name: string;
  price: number;
  options: Array<{ group: string; kind: 'one' | 'add'; name: string; priceDelta: number }>;
}

/** Меню для гостя: только то, что продаётся (активные блюда и товары, не ингредиенты), по категориям */
export async function publicMenu(token: string, tableId: number | null) {
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(token)) throw new HttpError(404, 'Меню не найдено');
  const biz = await asSystem(() =>
    query<{ business_id: number; name: string; status: string; service_pct: string; cafe_on: boolean }>(
      `SELECT bs.business_id, b.name, b.status, bs.cafe_service_pct AS service_pct, 'cafe' = ANY(bs.modules) AS cafe_on
       FROM business_settings bs JOIN businesses b ON b.id = bs.business_id WHERE bs.menu_token = $1`,
      [token],
    ),
  );
  const b = biz.rows[0];
  if (!b || b.status === 'blocked' || !b.cafe_on) throw new HttpError(404, 'Меню не найдено');
  return withBusinessContext(b.business_id, async () => {
    const [products, options, table] = await Promise.all([
      query<{ id: number; name: string; price: number; category: string }>(
        `SELECT id, name, price, category FROM products WHERE is_active AND for_sale AND NOT by_weight AND price > 0 ORDER BY category, sort_order, name`,
      ),
      query<{ product_id: number; kind: 'one' | 'add'; group_name: string; name: string; price_delta: number }>(
        `SELECT product_id, kind, group_name, name, price_delta FROM product_options WHERE is_active ORDER BY product_id, sort_order, id`,
      ),
      tableId ? query<{ name: string }>('SELECT name FROM cafe_tables WHERE id = $1 AND is_active', [tableId]) : Promise.resolve({ rows: [] as Array<{ name: string }> }),
    ]);
    const opts = new Map<number, MenuItem['options']>();
    for (const o of options.rows) {
      const list = opts.get(o.product_id) ?? [];
      list.push({ group: o.group_name, kind: o.kind, name: o.name, priceDelta: o.price_delta });
      opts.set(o.product_id, list);
    }
    const cats = new Map<string, MenuItem[]>();
    for (const p of products.rows) {
      const list = cats.get(p.category) ?? [];
      list.push({ id: p.id, name: p.name, price: p.price, options: opts.get(p.id) ?? [] });
      cats.set(p.category, list);
    }
    return {
      business: b.name,
      table: table.rows[0]?.name ?? null,
      servicePct: Number(b.service_pct ?? 0),
      categories: [...cats.entries()].map(([name, items]) => ({ name, items })),
    };
  });
}
