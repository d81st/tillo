import { type Db, HttpError, num } from '@hub/kit';
import type { SalonPayMethod, Visit, VisitItem, VisitStatus } from './salon.types.js';

/** Время для экрана — строкой ISO (через функцию дата пришла бы датой, а экран считает от строки) */
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : null);

export const OPEN = ['booked', 'waiting', 'in_service', 'finished'] as const;

export interface VisitRow {
  id: number;
  status: (typeof OPEN)[number] | 'done' | 'cancelled' | 'no_show';
  master_id: number | null;
  customer_id: number | null;
  customer_name: string;
  starts_at: Date | null;
  ends_at: Date | null;
}

export async function lockVisit(db: Db, id: number): Promise<VisitRow> {
  const { rows } = await db.query<VisitRow>(
    'SELECT id, status, master_id, customer_id, customer_name, starts_at, ends_at FROM visits WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Визит не найден');
  return rows[0];
}

/** Услуги визита по списку id (с повторами): цена и длительность — из справочника, работник цену не подменяет */
export async function loadServices(db: Db, ids: number[]) {
  if (!ids.length) return [];
  const { rows } = await db.query<{ id: number; name: string; price: number; duration_min: number }>(
    'SELECT id, name, price, duration_min FROM services WHERE id = ANY($1::int[]) AND is_active',
    [[...new Set(ids)]],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: Array<{ id: number; name: string; price: number; duration_min: number; qty: number }> = [];
  for (const id of ids) {
    const s = byId.get(id);
    if (!s) throw new HttpError(400, 'Услуга не найдена или скрыта', 'VALIDATION', 'serviceIds');
    const same = out.find((o) => o.id === id);
    if (same) same.qty += 1;
    else out.push({ ...s, qty: 1 });
  }
  return out;
}

export async function replaceItems(db: Db, visitId: number, services: Awaited<ReturnType<typeof loadServices>>) {
  await db.query('DELETE FROM visit_items WHERE visit_id = $1', [visitId]);
  for (const s of services) {
    await db.query(
      `INSERT INTO visit_items (visit_id, service_id, name, price, qty, duration_min) VALUES ($1, $2, $3, $4, $5, $6)`,
      [visitId, s.id, s.name, s.price, s.qty, s.duration_min],
    );
  }
}

export const durationOf = (services: Awaited<ReturnType<typeof loadServices>>) =>
  Math.max(15, services.reduce((sum, s) => sum + s.duration_min * s.qty, 0));

export function isOverlap(err: unknown) {
  return (err as { code?: string }).code === '23P01';
}

export async function visitView(db: Db, ids: number[] | null, where = '', params: unknown[] = []): Promise<Visit[]> {
  const { rows } = await db.query(
    `SELECT v.*, COALESCE(NULLIF(m.full_name, ''), m.username) AS master_name,
            COALESCE(c.name, NULLIF(v.customer_name, '')) AS customer_display, c.phone AS customer_phone,
            COALESCE((SELECT json_agg(json_build_object('id', i.id, 'serviceId', i.service_id, 'name', i.name, 'price', i.price,
                                     'qty', i.qty, 'durationMin', i.duration_min, 'commissionAmount', i.commission_amount) ORDER BY i.id)
                      FROM visit_items i WHERE i.visit_id = v.id), '[]') AS items,
            COALESCE((SELECT SUM(s.total) FROM sales s WHERE s.ref_type = 'visit' AND s.ref_id = v.id AND s.deleted_at IS NULL), 0)::bigint AS products_total
     FROM visits v
     LEFT JOIN users m ON m.id = v.master_id
     LEFT JOIN customers c ON c.id = v.customer_id
     WHERE ${ids ? 'v.id = ANY($1::int[])' : where}
     ORDER BY COALESCE(v.starts_at, v.queued_at, v.created_at), v.id`,
    ids ? [ids] : params,
  );
  return rows.map((r) => {
    const items = r.items as VisitItem[];
    const servicesAmount = items.reduce((s, i) => s + i.price * i.qty, 0);
    return {
      id: r.id as number,
      status: r.status as VisitStatus,
      masterId: r.master_id as number | null,
      masterName: (r.master_name as string | null) ?? null,
      customerId: r.customer_id as number | null,
      customerName: (r.customer_display as string | null) ?? null,
      customerPhone: (r.customer_phone as string | null) ?? null,
      startsAt: iso(r.starts_at),
      endsAt: iso(r.ends_at),
      queuedAt: iso(r.queued_at),
      startedAt: iso(r.started_at),
      finishedAt: iso(r.finished_at),
      note: r.note as string,
      items,
      durationMin: items.reduce((s, i) => s + i.durationMin * i.qty, 0),
      // Открытый визит — живые суммы; оплаченный — зафиксированные при оплате
      servicesAmount: r.status === 'done' ? (r.services_amount as number) : servicesAmount,
      productsAmount: r.status === 'done' ? (r.products_amount as number) : num(r.products_total),
      discountAmount: r.discount_amount as number,
      totalDue: r.total_due as number | null,
      paymentMethod: r.payment_method as SalonPayMethod | null,
      commissionAmount: r.commission_amount as number,
      cancelReason: r.cancel_reason as string,
      // Запись через Telegram-бота и подтверждение клиента из напоминания
      source: r.source as 'staff' | 'telegram',
      clientConfirmed: !!r.client_confirmed_at,
      reminded: !!r.reminded_at,
      createdAt: iso(r.created_at)!,
    };
  });
}

export async function one(db: Db, id: number): Promise<Visit> {
  return (await visitView(db, [id]))[0];
}
