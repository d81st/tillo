import { query } from '../../db/pool.js';
import { withTx, type Db } from '../../core/lib/db.js';
import { methodLabel } from '../../core/lib/settlement.js';
import { loadForSale, takeStock } from '../../core/products/index.js';
import { pcBarSaleSchema, type PcBarSaleInput } from './pchall.schema.js';
import type { AppRef, UploadResult } from './pchall.types.js';

/**
 * Бар в кассе приложения ПК-зала. Касса берёт отсюда каталог (товары на продажу, цены, остаток на баре)
 * и присылает проданное. На сайте продажа кассы — обычная продажа бара: строки чека, списание склада
 * (по техкарте — продуктами), себестоимость, оплаты. Смены сайта у неё нет: деньги лежат в кассе зала
 * и сдаются её сменой. Часть, оплаченная с баланса гостя, в сумму чека не входит — эти деньги уже
 * пришли пополнением.
 */

interface CatalogRow {
  id: number;
  name: string;
  price: number;
  category: string;
  track_stock: boolean;
  stock_qty: number;
  has_recipe: boolean;
}

const CATALOG_SQL = `SELECT p.id, p.name, p.price, p.category, p.track_stock, p.stock_qty,
         EXISTS (SELECT 1 FROM product_recipe_items r WHERE r.product_id = p.id) AS has_recipe
  FROM products p
  WHERE p.is_active AND p.for_sale AND NOT p.by_weight
  ORDER BY p.category, p.sort_order, p.name, p.id`;

/** Товары для кассы. Блюдо по техкарте продаётся без счёта штук: склад списывается продуктами на сайте */
export async function appProducts() {
  const { rows } = await query<CatalogRow>(CATALOG_SQL);
  return {
    products: rows.map((r) => ({
      id: r.id,
      name: r.name,
      price: r.price,
      category: r.category,
      trackStock: r.track_stock && !r.has_recipe,
      stock: Math.max(0, r.stock_qty),
    })),
  };
}

/** Отпечаток каталога: касса забирает товары, только когда он изменился (цена, остаток, новый товар) */
export async function productsHash(): Promise<string> {
  const { rows } = await query<{ h: string | null }>(
    `SELECT md5(string_agg(concat_ws(':', id, name, price, category, track_stock, stock_qty), '|' ORDER BY id)) AS h
     FROM products WHERE is_active AND for_sale AND NOT by_weight`,
  );
  return rows[0]?.h ?? 'empty';
}

function checkSale(s: PcBarSaleInput): string | null {
  if (new Date(s.at).getTime() > Date.now() + 5 * 60_000) return 'Продажа из будущего — проверьте часы компьютера';
  const total = s.items.reduce((sum, i) => sum + i.price * i.qty, 0);
  if (total !== s.total) return 'Сумма строк не равна сумме чека';
  if (s.cash + s.card + s.other + s.balance !== s.total) return 'Наличные + карта + прочее + баланс не равны сумме чека';
  return null;
}

/** От чьего имени запись на сайте: кто подключал кассу, иначе владелец бизнеса */
async function actor(db: Db, app: AppRef): Promise<number | null> {
  const { rows } = await db.query<{ id: number | null }>(
    `SELECT COALESCE((SELECT created_by FROM club_apps WHERE id = $1),
                     (SELECT u.id FROM users u WHERE u.role = 'owner' AND u.business_id = app_business_id() ORDER BY u.id LIMIT 1)) AS id`,
    [app.id],
  );
  return rows[0]?.id ?? null;
}

/**
 * Пачка продаж бара. Ответ — как у сессий: принято, уже было, отклонено с причиной. Деньги кассир уже
 * взял, поэтому остаток на сайте не проверяется: проданное списывается, даже если на сайте его «нет»
 * (расхождение покажет ревизия). Цена — та, по которой продала касса.
 */
export async function uploadBarSales(app: AppRef, raw: unknown[]): Promise<UploadResult> {
  const out: UploadResult = { accepted: [], duplicates: [], rejected: [] };
  const valid: PcBarSaleInput[] = [];
  for (const item of raw) {
    const parsed = pcBarSaleSchema.safeParse(item);
    const extId = typeof (item as { extId?: unknown })?.extId === 'string' ? String((item as { extId: string }).extId).slice(0, 64) : '';
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      out.rejected.push({ extId, error: `Неверное поле ${issue?.path?.join('.') || ''}`.trim() });
      continue;
    }
    const err = checkSale(parsed.data);
    if (err) out.rejected.push({ extId: parsed.data.extId, error: err });
    else valid.push(parsed.data);
  }
  if (!valid.length) return out;

  await withTx(async (db) => {
    const userId = await actor(db, app);
    for (const s of valid) {
      const dup = await db.query('SELECT 1 FROM pc_bar_sales WHERE ext_id = $1', [s.extId]);
      if (dup.rowCount) {
        out.duplicates.push(s.extId);
        continue;
      }
      if (!userId) {
        out.rejected.push({ extId: s.extId, error: 'У бизнеса нет владельца — продажу не к кому записать' });
        continue;
      }
      const products = await loadForSale(db, s.items.map((i) => i.productId));
      const missing = s.items.find((i) => !products.has(i.productId));
      if (missing) {
        out.rejected.push({ extId: s.extId, error: `Товар «${missing.name}» удалён на сайте — верните его или спишите продажу вручную` });
        continue;
      }
      // В сумму чека — только деньги через кассу; баланс гостя раскладывается по строкам как скидка
      const money = s.cash + s.card + s.other;
      const note = ['Касса ПК-зала', s.pcName, s.guestName, s.operator && `кассир ${s.operator}`, s.balance ? `с баланса ${s.balance}` : ''].filter(Boolean).join(' · ');
      const parts = [
        { method: 'cash', amount: s.cash },
        { method: 'card', amount: s.card },
        { method: 'transfer', amount: s.other },
      ];
      const label = money === 0 ? 'balance' : methodLabel(parts, 0);
      const sale = await db.query<{ id: number }>(
        `INSERT INTO sales (created_at, created_by, payment_method, total, note, kept_by)
         VALUES ($1, $2, $3, $4, $5, 'pchall') RETURNING id`,
        [s.at, userId, label, money, note.slice(0, 300)],
      );
      const saleId = sale.rows[0].id;
      // Из какой кассы и под каким номером — в таблице модуля (повтор не дублирует), с баланса гостя — там же
      await db.query('INSERT INTO pc_bar_sales (sale_id, app_id, ext_id, balance) VALUES ($1, $2, $3, $4)', [saleId, app.id, s.extId, s.balance]);
      let left = s.balance;
      for (const [k, it] of s.items.entries()) {
        const p = products.get(it.productId)!;
        const amount = it.price * it.qty;
        const cut = k === s.items.length - 1 ? left : Math.floor((s.balance * amount) / Math.max(1, s.total));
        left -= cut;
        await db.query(
          `INSERT INTO sale_items (sale_id, product_id, product_name, unit_price, qty, amount, unit_cost, qty_unit)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 1)`,
          [saleId, p.id, p.name, it.price, it.qty, amount - cut, p.unitCost],
        );
        await takeStock(db, saleId, userId, p, it.qty);
      }
      for (const part of parts) {
        if (part.amount > 0) {
          await db.query(
            `INSERT INTO payments (created_at, created_by, method, amount, source, sale_id, note) VALUES ($1, $2, $3, $4, 'sale', $5, 'Касса ПК-зала')`,
            [s.at, userId, part.method, part.amount, saleId],
          );
        }
      }
      out.accepted.push(s.extId);
    }
  });
  return out;
}

/** Чек кассы зала на сайте не удаляют и не возвращают: его деньги и смена — в кассе зала (подключение — src/modules.ts) */
export const pchallSaleKeeper = {
  module: 'pchall',
  deleteError: 'Продажа из кассы ПК-зала — её деньги в кассе зала, здесь она не удаляется',
  returnError: 'Чек кассы ПК-зала — возврат оформляется в кассе зала',
};
