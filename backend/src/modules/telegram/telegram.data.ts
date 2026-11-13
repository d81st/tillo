import { asSystem, pool, query, withBusinessContext } from '../../db/pool.js';
import { creditHistory } from '../../core/credit.js';
import { num } from '../../core/db.js';

/**
 * Данные для клиента в боте. Клиент один, клубов может быть несколько:
 * сперва в системном режиме находим его записи по номеру во всех работающих клубах,
 * потом считаем долг каждого — в контексте своего клуба (лимиты и сроки у клубов свои).
 */

export interface BusinessDebt {
  businessId: number;
  businessName: string;
  customerId: number;
  customerName: string;
  balance: number;
  totalBorrowed: number;
  paid: number;
  nextDueDate: string | null;
  overdueDays: number;
}

export interface LedgerEvent {
  id: number;
  businessName: string;
  customerId: number;
  kind: 'charge' | 'payment' | 'writeoff' | 'correction';
  amount: number;
  balance: number;
  title: string;
  at: Date;
}

interface CustomerRow {
  id: number;
  business_id: number;
  name: string;
  business_name: string;
}

/** Записи клиента с этим номером во всех работающих клубах */
export function customersByPhone(phone: string): Promise<CustomerRow[]> {
  return asSystem(async () => {
    const { rows } = await query<CustomerRow>(
      `SELECT c.id, c.business_id, c.name, COALESCE(NULLIF(bs.name, ''), cl.name) AS business_name
       FROM customers c
       JOIN businesses cl ON cl.id = c.business_id AND cl.status = 'active'
       -- Только клубы, где владелец включил модуль «Telegram-бот для клиентов»
       JOIN business_settings bs ON bs.business_id = c.business_id AND 'telegram' = ANY(bs.modules)
       WHERE c.phone = $1
       ORDER BY cl.id, c.id`,
      [phone],
    );
    return rows;
  });
}

export async function debtsByPhone(phone: string): Promise<BusinessDebt[]> {
  const customers = await customersByPhone(phone);
  const out: BusinessDebt[] = [];
  for (const c of customers) {
    const item = await withBusinessContext(c.business_id, async () => {
      const h = await creditHistory(pool, c.id);
      const paid = await query<{ paid: string }>(
        `SELECT COALESCE(-SUM(amount), 0) AS paid FROM debt_ledger WHERE customer_id = $1 AND kind = 'payment'`,
        [c.id],
      );
      return {
        businessId: c.business_id,
        businessName: c.business_name,
        customerId: c.id,
        customerName: c.name,
        balance: h.balance,
        totalBorrowed: h.totalBorrowed,
        paid: num(paid.rows[0]?.paid),
        nextDueDate: h.nextDueDate,
        overdueDays: h.currentOverdueDays,
      };
    });
    out.push(item);
  }
  return out;
}

function eventTitle(kind: string, reason: string, method: string | null, source: string | null): string {
  if (kind === 'charge') return reason || (source === 'session' ? 'Игра' : source === 'sale' ? 'Бар' : 'Долг');
  if (kind === 'payment') return method === 'card' ? 'Оплата картой' : method === 'online' ? 'Оплата онлайн' : 'Оплата наличными';
  if (kind === 'writeoff') return 'Долг списан клубом';
  return 'Исправление записи';
}

/**
 * Записи журнала долгов клиента (по всем клубам) — новые сверху.
 * afterId — только записи новее этой (для уведомлений «новый долг / оплата»).
 */
export function ledgerByPhone(phone: string, opts: { limit: number; afterId?: number }): Promise<LedgerEvent[]> {
  return asSystem(async () => {
    const { rows } = await query(
      `SELECT l.id, l.customer_id, l.kind, l.amount, l.reason, l.method, l.created_at, d.source,
              COALESCE(NULLIF(bs.name, ''), cl.name) AS business_name,
              SUM(l.amount) OVER (PARTITION BY l.customer_id ORDER BY l.created_at, l.id) AS balance
       FROM debt_ledger l
       JOIN customers c ON c.id = l.customer_id
       JOIN businesses cl ON cl.id = c.business_id AND cl.status = 'active'
       -- Только клубы, где владелец включил модуль «Telegram-бот для клиентов»
       JOIN business_settings bs ON bs.business_id = c.business_id AND 'telegram' = ANY(bs.modules)
       LEFT JOIN debts d ON d.id = l.debt_id
       WHERE c.phone = $1`,
      [phone],
    );
    return rows
      .map((r) => ({
        id: Number(r.id),
        businessName: r.business_name as string,
        customerId: r.customer_id as number,
        kind: r.kind,
        amount: num(r.amount),
        balance: Math.max(0, num(r.balance)),
        title: eventTitle(r.kind, r.reason ?? '', r.method, r.source),
        at: new Date(r.created_at),
      }))
      .filter((e) => opts.afterId === undefined || e.id > opts.afterId)
      .sort((a, b) => b.id - a.id)
      .slice(0, opts.limit);
  });
}

/** Самая свежая запись журнала по номеру — с неё начинаются уведомления после привязки */
export function lastLedgerId(phone: string): Promise<number> {
  return asSystem(async () => {
    const { rows } = await query<{ id: string | null }>(
      `SELECT MAX(l.id) AS id FROM debt_ledger l JOIN customers c ON c.id = l.customer_id WHERE c.phone = $1`,
      [phone],
    );
    return num(rows[0]?.id);
  });
}
