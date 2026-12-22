import { randomUUID } from 'node:crypto';
import type { Db } from './db.js';
import { HallError } from './errors.js';
import type { Guests } from './guests.js';

/**
 * Бар в кассе зала: товары приходят с сайта Tillo (каталог, цены, остаток на баре), касса продаёт их и без
 * интернета — наличными, картой, прочим или с баланса гостя. Проданное уходит на сайт обычными продажами бара:
 * там списывается склад, считается себестоимость и выручка. Остаток в кассе — справочный: сайт присылает
 * свежий при обмене, а между обменами касса уменьшает его сама.
 */

export interface BarProduct {
  id: number;
  name: string;
  price: number;
  category: string;
  /** Учитывается ли остаток. Нет — продаётся без ограничений (услуга, напиток из кулера) */
  trackStock: boolean;
  stock: number;
}

export interface BarItemInput {
  productId: number;
  qty: number;
}

export interface BarPayment {
  cash?: number;
  card?: number;
  other?: number;
  balance?: number;
}

export interface BarSaleView {
  id: number;
  extId: string;
  at: number;
  total: number;
  cash: number;
  card: number;
  other: number;
  balance: number;
  guestName: string;
  pcName: string;
  operator: string;
  items: Array<{ productId: number; name: string; price: number; qty: number; amount: number }>;
  synced: boolean;
  syncError: string | null;
}

/** Продажа бара в том виде, в каком её принимает сайт (POST /api/club-app/bar-sales) */
export interface BarSaleUpload {
  extId: string;
  at: string;
  operator: string;
  pcName: string;
  guestExtId?: string;
  guestName: string;
  items: Array<{ productId: number; name: string; price: number; qty: number }>;
  total: number;
  cash: number;
  card: number;
  other: number;
  balance: number;
}

interface Deps {
  now: () => number;
  guests: Guests;
  /** Открытая смена — без неё не продают */
  shiftId: () => number;
  /** ПК и гость сессии, к которой относится покупка (для чека и отчёта) */
  sessionInfo: (sessionId: number) => { pcName: string; guestId: number | null; guestName: string } | null;
  log: (kind: string, e: { sessionId?: number; operator?: string; data?: unknown }) => void;
}

const MAX_QTY = 99;

export class Bar {
  constructor(
    private readonly db: Db,
    private readonly d: Deps,
  ) {}

  /* ---------- Каталог с сайта ---------- */

  products(): BarProduct[] {
    return this.db
      .all<{ id: number; name: string; price: number; category: string; track_stock: number; stock: number }>(
        'SELECT id, name, price, category, track_stock, stock FROM bar_products WHERE active = 1 ORDER BY category, sort, name',
      )
      .map((r) => ({ id: r.id, name: r.name, price: r.price, category: r.category, trackStock: !!r.track_stock, stock: r.stock }));
  }

  /**
   * Каталог с сайта целиком. Пропавшие с сайта товары перестают продаваться (в старых чеках остаются).
   * Остаток сайта уменьшается на проданное в кассе, но ещё не дошедшее до сайта, — иначе между обменами
   * касса «вернула» бы уже проданное.
   */
  applyCatalog(list: BarProduct[]): void {
    const pending = new Map<number, number>();
    for (const r of this.db.all<{ product_id: number; qty: number }>(
      `SELECT i.product_id, SUM(i.qty) AS qty FROM bar_sales s CROSS JOIN bar_items i ON i.sale_id = s.id WHERE s.synced_at IS NULL GROUP BY i.product_id`,
    )) pending.set(r.product_id, r.qty);
    this.db.tx(() => {
      this.db.run('UPDATE bar_products SET active = 0');
      list.forEach((p, i) => {
        this.db.run(
          `INSERT INTO bar_products (id, name, price, category, track_stock, stock, active, sort) VALUES (?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT (id) DO UPDATE SET name = excluded.name, price = excluded.price, category = excluded.category,
             track_stock = excluded.track_stock, stock = excluded.stock, active = 1, sort = excluded.sort`,
          p.id, p.name.slice(0, 80), p.price, (p.category ?? '').slice(0, 40), p.trackStock ? 1 : 0, p.stock - (pending.get(p.id) ?? 0), i,
        );
      });
    });
  }

  /* ---------- Продажа ---------- */

  /**
   * Продать товары бара. Цена — из каталога кассы (кассир её не меняет). Остаток проверяется по кассе:
   * больше, чем есть на баре, не продаётся. С баланса — только у гостя с аккаунтом и только деньгами
   * (бонус тратится на время). Можно привязать к сессии компьютера: тогда в чеке — ПК и гость.
   */
  sell(i: { items: BarItemInput[]; payment: BarPayment; sessionId?: number | null; guestId?: number | null; operator: string }): BarSaleView {
    if (!i.items?.length) throw new HallError('VALIDATION', 'Корзина пуста');
    const qty = new Map<number, number>();
    for (const it of i.items) {
      if (!Number.isInteger(it.qty) || it.qty < 1) throw new HallError('VALIDATION', 'Количество — целое число от 1');
      qty.set(it.productId, (qty.get(it.productId) ?? 0) + it.qty);
    }
    const lines: Array<{ p: BarProduct; qty: number; amount: number }> = [];
    const all = new Map(this.products().map((p) => [p.id, p]));
    for (const [id, n] of qty) {
      const p = all.get(id);
      if (!p) throw new HallError('NOT_FOUND', 'Товара нет в каталоге — обновите список товаров');
      if (n > MAX_QTY) throw new HallError('VALIDATION', `«${p.name}»: не больше ${MAX_QTY} шт за раз`);
      if (p.trackStock && p.stock < n) throw new HallError('OUT_OF_STOCK', p.stock <= 0 ? `«${p.name}»: на баре нет` : `«${p.name}»: на баре только ${p.stock} шт`);
      lines.push({ p, qty: n, amount: p.price * n });
    }
    const total = lines.reduce((s, l) => s + l.amount, 0);
    const pay = { cash: i.payment.cash ?? 0, card: i.payment.card ?? 0, other: i.payment.other ?? 0, balance: i.payment.balance ?? 0 };
    if (Object.values(pay).some((v) => !Number.isInteger(v) || v < 0)) throw new HallError('VALIDATION', 'Суммы оплаты — целые неотрицательные числа');
    if (pay.cash + pay.card + pay.other + pay.balance !== total) throw new HallError('PAYMENT_MISMATCH', `К оплате ${total} сум — сумма оплаты не совпадает`);

    const session = i.sessionId ? this.d.sessionInfo(i.sessionId) : null;
    if (i.sessionId && !session) throw new HallError('NOT_FOUND', 'Сессия не найдена');
    const guestId = i.guestId ?? session?.guestId ?? null;
    if (pay.balance) {
      if (!guestId) throw new HallError('VALIDATION', 'С баланса платит только гость с аккаунтом');
      const g = this.d.guests.get(guestId);
      if (!g.active) throw new HallError('GUEST_OFF', `Аккаунт гостя «${g.name}» закрыт`);
      if (g.balance - g.bonus < pay.balance) throw new HallError('NO_BALANCE', `На балансе деньгами ${g.balance - g.bonus} сум — бонус тратится только на время`);
    }
    const guestName = guestId ? this.d.guests.get(guestId).name : (session?.guestName ?? '');

    const id = this.db.tx(() => {
      const shiftId = this.d.shiftId();
      const now = this.d.now();
      const sale = this.db.run(
        `INSERT INTO bar_sales (ext_id, at, shift_id, session_id, guest_id, guest_name, pc_name, total, cash, card, other, balance, operator)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        randomUUID(), now, shiftId, i.sessionId ?? null, guestId, guestName, session?.pcName ?? '', total, pay.cash, pay.card, pay.other, pay.balance, i.operator,
      );
      for (const l of lines) {
        this.db.run('INSERT INTO bar_items (sale_id, product_id, name, price, qty) VALUES (?, ?, ?, ?, ?)', sale.id, l.p.id, l.p.name, l.p.price, l.qty);
        if (l.p.trackStock) this.db.run('UPDATE bar_products SET stock = stock - ? WHERE id = ?', l.qty, l.p.id);
      }
      for (const m of ['cash', 'card', 'other'] as const) {
        if (pay[m]) this.db.run(`INSERT INTO money (at, shift_id, session_id, bar_sale_id, kind, method, amount, operator) VALUES (?, ?, ?, ?, 'sale', ?, ?, ?)`, now, shiftId, null, sale.id, m, pay[m], i.operator);
      }
      if (pay.balance && guestId) this.d.guests.move(guestId, 'spend', -pay.balance, { shiftId, operator: i.operator, note: 'Бар', at: now });
      this.d.log('bar.sale', { sessionId: i.sessionId ?? undefined, operator: i.operator, data: { total, items: lines.map((l) => `${l.p.name} × ${l.qty}`) } });
      return sale.id;
    });
    return this.view(id);
  }

  view(id: number): BarSaleView {
    const r = this.db.get<{ id: number; ext_id: string; at: number; total: number; cash: number; card: number; other: number; balance: number; guest_name: string; pc_name: string; operator: string; synced_at: number | null; sync_error: string | null }>(
      'SELECT * FROM bar_sales WHERE id = ?', id,
    );
    if (!r) throw new HallError('NOT_FOUND', 'Продажа не найдена');
    const items = this.db
      .all<{ product_id: number; name: string; price: number; qty: number }>('SELECT product_id, name, price, qty FROM bar_items WHERE sale_id = ? ORDER BY id', id)
      .map((x) => ({ productId: x.product_id, name: x.name, price: x.price, qty: x.qty, amount: x.price * x.qty }));
    return {
      id: r.id, extId: r.ext_id, at: r.at, total: r.total, cash: r.cash, card: r.card, other: r.other, balance: r.balance,
      guestName: r.guest_name, pcName: r.pc_name, operator: r.operator, items, synced: r.synced_at !== null, syncError: r.sync_error,
    };
  }

  /** Продажи открытой смены (или последние) — новые сверху */
  recent(limit = 30): BarSaleView[] {
    return this.db.all<{ id: number }>('SELECT id FROM bar_sales ORDER BY id DESC LIMIT ?', limit).map((r) => this.view(r.id));
  }

  /** Итог бара за смену: сколько чеков и на какую сумму */
  shiftTotal(shiftId: number): { count: number; total: number } {
    const r = this.db.get<{ n: number; total: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM bar_sales WHERE shift_id = ?', shiftId);
    return { count: r?.n ?? 0, total: r?.total ?? 0 };
  }

  /* ---------- Очередь на сайт ---------- */

  uploadQueue(limit = 100): BarSaleUpload[] {
    return this.db
      .all<{ id: number; ext_id: string; at: number; operator: string; pc_name: string; guest_name: string; guest_ext: string | null; total: number; cash: number; card: number; other: number; balance: number }>(
        `SELECT s.id, s.ext_id, s.at, s.operator, s.pc_name, s.guest_name, g.ext_id AS guest_ext, s.total, s.cash, s.card, s.other, s.balance
         FROM bar_sales s LEFT JOIN guests g ON g.id = s.guest_id
         WHERE s.synced_at IS NULL AND s.sync_error IS NULL ORDER BY s.id LIMIT ?`,
        limit,
      )
      .map((r) => ({
        extId: r.ext_id,
        at: new Date(r.at).toISOString(),
        operator: r.operator.slice(0, 60),
        pcName: r.pc_name.slice(0, 40),
        ...(r.guest_ext ? { guestExtId: r.guest_ext } : {}),
        guestName: r.guest_name.slice(0, 80),
        items: this.db.all<{ product_id: number; name: string; price: number; qty: number }>('SELECT product_id, name, price, qty FROM bar_items WHERE sale_id = ? ORDER BY id', r.id).map((x) => ({ productId: x.product_id, name: x.name, price: x.price, qty: x.qty })),
        total: r.total,
        cash: r.cash,
        card: r.card,
        other: r.other,
        balance: r.balance,
      }));
  }

  markUploaded(extIds: string[]): void {
    const now = this.d.now();
    this.db.tx(() => {
      for (const e of extIds) this.db.run('UPDATE bar_sales SET synced_at = ?, sync_error = NULL WHERE ext_id = ?', now, e);
    });
  }

  markRejected(extId: string, error: string): void {
    this.db.run('UPDATE bar_sales SET sync_error = ? WHERE ext_id = ? AND synced_at IS NULL', error.slice(0, 300) || 'Отклонено', extId);
  }

  /** Отклонённые сайтом — снова в очередь (после того как владелец поправил товар на сайте) */
  retryRejected(): number {
    return this.db.run('UPDATE bar_sales SET sync_error = NULL WHERE sync_error IS NOT NULL AND synced_at IS NULL').changes;
  }

  uploadCounts(): { pending: number; rejected: number } {
    const r = this.db.get<{ pending: number; rejected: number }>(
      'SELECT COALESCE(SUM(sync_error IS NULL), 0) AS pending, COALESCE(SUM(sync_error IS NOT NULL), 0) AS rejected FROM bar_sales WHERE synced_at IS NULL',
    );
    return { pending: r?.pending ?? 0, rejected: r?.rejected ?? 0 };
  }
}
