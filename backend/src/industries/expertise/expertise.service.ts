import type { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { num, withTx, type Db } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { resolveCustomer } from '../../core/lib/customers.js';
import { likeContains } from '../../core/lib/like.js';
import { requireOpenShift } from '../../core/lib/shift.js';
import { settle } from '../../core/lib/settlement.js';
import { caseMissing, missingCounts } from './expertise.completeness.js';
import { resolveExpert } from './expertise.experts.js';
import { currentHash } from './conclusion/conclusion.service.js';
import { newCaseDefaults } from './valuation/index.js';
import { checkManualNumber, nextNumber } from '../../core/numbering/index.js';
import { HttpError } from '../../middleware/errors.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import type { caseSchema, listQuery, payCaseSchema } from './expertise.schema.js';
import { EXPERT_STATUSES, type ExpertiseCase, type ExpertiseExpert, type ExpertiseList, type ExpertiseStatus } from './expertise.types.js';

/** Ряд номеров дел (core/numbering; объявлен в expertise.numbering.ts) */
const NUMBER_SERIES = 'expertise_case';

/** Автоэкспертиза: дела и оплата заключения. Деньги идут в общую кассу через settle(), «за что» — expertise_case + номер дела */

interface Row {
  id: number;
  number: string;
  received_on: string;
  reported_on: string | null;
  car_model: string;
  car_year: number | null;
  plate: string;
  vin: string;
  mileage: number | null;
  owner_name: string;
  purpose: string;
  note: string;
  fee: string;
  settled: string;
  status: ExpertiseStatus;
  customer_id: number | null;
  customer_name: string | null;
  customer_phone: string | null;
  expert_id: number | null;
  signer_id: number | null;
  expert_name: string | null;
  issued_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

const SELECT = `SELECT x.id, x.number, x.received_on::text AS received_on, x.reported_on::text AS reported_on, x.car_model, x.car_year, x.plate, x.vin, x.mileage, x.owner_name, x.purpose, x.note,
                       x.fee, x.settled, x.status, x.customer_id, c.name AS customer_name, c.phone AS customer_phone,
                       x.expert_id, x.signer_id, ex.name AS expert_name, x.issued_at, x.created_at, x.updated_at
                FROM expertise_cases x
                LEFT JOIN customers c ON c.id = x.customer_id
                LEFT JOIN expertise_experts ex ON ex.id = x.signer_id`;

const view = (r: Row): ExpertiseCase => ({
  id: r.id,
  number: r.number,
  receivedOn: r.received_on,
  reportedOn: r.reported_on,
  carModel: r.car_model,
  carYear: r.car_year,
  plate: r.plate,
  vin: r.vin,
  mileage: r.mileage,
  ownerName: r.owner_name,
  purpose: r.purpose,
  note: r.note,
  fee: num(r.fee),
  settled: num(r.settled),
  status: r.status,
  customerId: r.customer_id,
  customerName: r.customer_name,
  customerPhone: r.customer_phone,
  expertId: r.signer_id,
  expertName: r.expert_name,
  expertUserId: r.expert_id,
  issuedAt: r.issued_at ? r.issued_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});

/** Офис (дела, касса, отчёты) видит все дела; эксперт — только назначенные ему */
export const seesAll = (user: AuthUser) => can(user, 'expertise.manage') || can(user, 'expertise.pay') || can(user, 'reports.view');

export async function getCase(id: number, user: AuthUser): Promise<ExpertiseCase> {
  const { rows } = await query<Row>(`${SELECT} WHERE x.id = $1`, [id]);
  const r = rows[0];
  // Чужое дело эксперту не показываем даже по номеру: «не найдено», как будто его нет
  if (!r || (!seesAll(user) && r.expert_id !== user.id)) throw new HttpError(404, 'Дело не найдено');
  return view(r);
}

/**
 * Для списка дел: выдавали ли заключение (скачивали) и менялось ли дело после. Отпечаток считаем только у дел, которые трогали после
 * последней выдачи (`updated_at` позже выдачи) — таких единицы; остальные заведомо не менялись.
 */
async function withIssueState(rows: Row[]): Promise<Map<number, { conclusionIssued: boolean; editedAfterIssue: boolean }>> {
  const out = new Map<number, { conclusionIssued: boolean; editedAfterIssue: boolean }>();
  if (!rows.length) return out;
  const issues = await query<{ ref_id: number; content_hash: string; issued_at: Date }>(
    `SELECT DISTINCT ON (ref_id) ref_id, content_hash, issued_at FROM document_issues WHERE kind = 'expertise_conclusion' AND ref_id = ANY($1::int[]) ORDER BY ref_id, id DESC`,
    [rows.map((r) => r.id)],
  );
  const byId = new Map(issues.rows.map((i) => [i.ref_id, i]));
  for (const r of rows) {
    const i = byId.get(r.id);
    if (!i) continue;
    // Дело трогали после выдачи — сверяем отпечаток; иначе точно не менялось
    const touched = r.updated_at.getTime() > i.issued_at.getTime();
    out.set(r.id, { conclusionIssued: true, editedAfterIssue: touched ? (await currentHash(pool, r.id)) !== i.content_hash : false });
  }
  return out;
}

/** Дела, у которых ещё есть что заполнять (в списке показываем, сколько пунктов осталось) */
const ACTIVE_STATUSES: ExpertiseStatus[] = ['new', 'inspection', 'in_work', 'ready'];

export async function listCases(f: z.infer<typeof listQuery>, user: AuthUser): Promise<ExpertiseList> {
  const mineOnly = !seesAll(user);
  const where: string[] = [];
  const params: unknown[] = [];
  if (mineOnly) {
    params.push(user.id);
    where.push(`x.expert_id = $${params.length}`);
  }
  if (f.status) {
    params.push(f.status);
    where.push(`x.status = $${params.length}`);
  }
  if (f.q) {
    params.push(likeContains(f.q));
    const p = `$${params.length}`;
    // Госномер хранится как «30/A407KB», а ищут «30a407»: сравниваем ещё и без «/», пробелов и дефисов
    params.push(likeContains(f.q.replace(/[\s/-]/g, '')));
    const pc = `$${params.length}`;
    where.push(
      `(LOWER(x.car_model) LIKE ${p} ESCAPE '\\' OR LOWER(x.plate) LIKE ${p} ESCAPE '\\' OR REGEXP_REPLACE(LOWER(x.plate), '[\\s/-]', '', 'g') LIKE ${pc} ESCAPE '\\' OR LOWER(x.vin) LIKE ${p} ESCAPE '\\'
        OR LOWER(x.number) LIKE ${p} ESCAPE '\\' OR LOWER(x.owner_name) LIKE ${p} ESCAPE '\\' OR LOWER(COALESCE(c.name, '')) LIKE ${p} ESCAPE '\\')`,
    );
  }
  const { rows } = await query<Row>(`${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY x.id DESC LIMIT 500`, params);
  const totals = await query<{ open: number; ready: number; unpaid: string }>(
    `SELECT COUNT(*) FILTER (WHERE status IN ('new', 'inspection', 'in_work'))::int AS open,
            COUNT(*) FILTER (WHERE status = 'ready')::int AS ready,
            COALESCE(SUM(fee - settled) FILTER (WHERE status <> 'cancelled' AND fee > settled), 0) AS unpaid
     FROM expertise_cases ${mineOnly ? 'WHERE expert_id = $1' : ''}`,
    mineOnly ? [user.id] : [],
  );
  const t = totals.rows[0];
  // Нагрузка по экспертам — офису: кто сколько ведёт сейчас и сколько выдал в этом месяце (месяц по ташкентскому времени)
  const byExpert = mineOnly
    ? []
    : (
        await query<{ name: string; open: number; issued_month: number }>(
          `SELECT COALESCE(ex.name, 'Без эксперта') AS name,
                  COUNT(*) FILTER (WHERE x.status IN ('new', 'inspection', 'in_work', 'ready'))::int AS open,
                  COUNT(*) FILTER (WHERE x.status = 'issued' AND x.issued_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent')::int AS issued_month
           FROM expertise_cases x LEFT JOIN expertise_experts ex ON ex.id = x.signer_id
           WHERE x.status <> 'cancelled' GROUP BY 1 HAVING COUNT(*) FILTER (WHERE x.status IN ('new', 'inspection', 'in_work', 'ready')) > 0
              OR COUNT(*) FILTER (WHERE x.status = 'issued' AND x.issued_at >= date_trunc('month', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent') > 0
           ORDER BY open DESC, issued_month DESC, name`,
        )
      ).rows.map((r) => ({ name: r.name, open: r.open, issuedMonth: r.issued_month }));
  const issue = await withIssueState(rows);
  const active = rows.filter((r) => ACTIVE_STATUSES.includes(r.status));
  const missing = await missingCounts(pool, active.map((r) => r.id));
  return { cases: rows.map((r) => ({ ...view(r), ...issue.get(r.id), ...(missing.has(r.id) ? { missingCount: missing.get(r.id) } : {}) })), open: t.open, ready: t.ready, unpaid: mineOnly ? 0 : num(t.unpaid), mineOnly, byExpert };
}

/** Номер дела уникален в бизнесе: понятная ошибка вместо ошибки базы */
function numberTaken(e: unknown): never | void {
  if ((e as { code?: string; constraint?: string }).code === '23505' && (e as { constraint?: string }).constraint === 'uq_expertise_cases_number') {
    throw new HttpError(409, 'Дело с таким номером уже есть', 'DUPLICATE', 'number');
  }
}

export async function createCase(d: z.infer<typeof caseSchema>, user: AuthUser): Promise<ExpertiseCase> {
  // Номер не введён — ставим следующий по ряду. Два дела, созданные одновременно, могут взять один номер:
  // уникальный индекс не даст записать второе, и оно просто берёт следующий
  const auto = d.number === '';
  for (let attempt = 0; ; attempt++) {
    try {
      const id = await withTx(async (db) => {
        const expert = await resolveExpert(db, d.expertId);
        const customerId = await resolveCustomer(db, d, false);
        const numberDate = d.reportedOn ?? d.receivedOn;
        const number = auto ? (await nextNumber(db, NUMBER_SERIES, numberDate)).number : d.number;
        if (!auto) await checkManualNumber(db, NUMBER_SERIES, number, numberDate);
        const { rows } = await db.query<{ id: number }>(
          `INSERT INTO expertise_cases (customer_id, expert_id, number, received_on, reported_on, car_model, car_year, plate, vin, mileage, owner_name, purpose, note, fee, created_by, details, signer_id)
           VALUES ($1, $2, $3, $4, $15, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $16::jsonb, $17) RETURNING id`,
          [customerId, expert.userId, number, d.receivedOn, d.carModel, d.carYear, d.plate, d.vin, d.mileage, d.ownerName, d.purpose, d.note, d.fee, user.id, d.reportedOn, JSON.stringify(newCaseDefaults(d.carModel)), expert.signerId],
        );
        await audit(db, user.id, 'expertise.create', 'expertise_case', rows[0].id, null, { car: d.carModel, plate: d.plate, fee: d.fee, number });
        return rows[0].id;
      });
      return getCase(id, user);
    } catch (e) {
      if (auto && attempt < 4 && (e as { code?: string; constraint?: string }).code === '23505' && (e as { constraint?: string }).constraint === 'uq_expertise_cases_number') continue;
      numberTaken(e);
      throw e;
    }
  }
}

export async function updateCase(id: number, d: z.infer<typeof caseSchema>, user: AuthUser): Promise<ExpertiseCase> {
  await withTx(async (db) => {
    const cur = await db.query<{ settled: string; fee: string; status: string }>('SELECT settled, fee, status FROM expertise_cases WHERE id = $1 FOR UPDATE', [id]);
    const c = cur.rows[0];
    if (!c) throw new HttpError(404, 'Дело не найдено');
    if (c.status === 'issued' || c.status === 'cancelled') throw new HttpError(400, 'Дело закрыто — менять нельзя', 'CLOSED');
    // Сумма не меньше уже оплаченного: иначе оплата «уйдёт в минус»
    if (d.fee < num(c.settled)) throw new HttpError(400, `Уже оплачено ${num(c.settled).toLocaleString('ru-RU')} сум — сумма не может быть меньше`, 'VALIDATION', 'fee');
    const expert = await resolveExpert(db, d.expertId);
    const customerId = await resolveCustomer(db, d, false);
    await checkManualNumber(db, NUMBER_SERIES, d.number, d.reportedOn ?? d.receivedOn);
    try {
      await db.query(
        `UPDATE expertise_cases SET customer_id = $2, expert_id = $3, number = $4, received_on = $5, car_model = $6, car_year = $7, plate = $8, vin = $9,
                mileage = $10, owner_name = $11, purpose = $12, note = $13, fee = $14, reported_on = $15, signer_id = $16, updated_at = now() WHERE id = $1`,
        [id, customerId, expert.userId, d.number, d.receivedOn, d.carModel, d.carYear, d.plate, d.vin, d.mileage, d.ownerName, d.purpose, d.note, d.fee, d.reportedOn, expert.signerId],
      );
    } catch (e) {
      numberTaken(e);
      throw e;
    }
    await audit(db, user.id, 'expertise.update', 'expertise_case', id, { fee: num(c.fee) }, { car: d.carModel, plate: d.plate, fee: d.fee });
  });
  return getCase(id, user);
}

/**
 * Статус дела. Офис — любой; эксперт — только ход работы по своему делу (осмотр, заключение, готово).
 * Выдать можно после оплаты (деньгами или записью в долг); отменить — пока денег по делу не принято.
 */
export async function setCaseStatus(id: number, status: ExpertiseStatus, user: AuthUser): Promise<ExpertiseCase> {
  await withTx(async (db) => {
    const cur = await db.query<{ status: ExpertiseStatus; settled: string; fee: string; expert_id: number | null }>(
      'SELECT status, settled, fee, expert_id FROM expertise_cases WHERE id = $1 FOR UPDATE',
      [id],
    );
    const c = cur.rows[0];
    if (!c) throw new HttpError(404, 'Дело не найдено');
    const office = can(user, 'expertise.manage');
    if (!office) {
      if (!can(user, 'expertise.own') || c.expert_id !== user.id) throw new HttpError(404, 'Дело не найдено');
      if (!EXPERT_STATUSES.includes(status)) throw new HttpError(403, 'Выдачу и отмену дела делает офис', 'FORBIDDEN', 'status');
    }
    if (c.status === 'issued' || c.status === 'cancelled') throw new HttpError(400, 'Дело закрыто — статус менять нельзя', 'CLOSED');
    if (status === 'cancelled' && num(c.settled) > 0) {
      throw new HttpError(400, 'По делу уже приняты деньги — отменить нельзя, сначала верните оплату', 'HAS_PAYMENTS');
    }
    if (status === 'issued' && num(c.fee) > num(c.settled)) {
      throw new HttpError(400, `Заключение выдают после оплаты: осталось ${(num(c.fee) - num(c.settled)).toLocaleString('ru-RU')} сум`, 'UNPAID_ISSUE', 'status');
    }
    // «Готово» и «выдано» — только когда заключение заполнено: иначе клиенту уйдёт документ с пустыми местами
    if ((status === 'ready' || status === 'issued') && status !== c.status) {
      const missing = await caseMissing(db, id);
      if (missing.length) {
        const shown = missing.slice(0, 6).map((m) => m.label).join(', ');
        throw new HttpError(409, `Заключение заполнено не полностью: ${shown}${missing.length > 6 ? ` и ещё ${missing.length - 6}` : ''}`, 'NOT_COMPLETE', 'status');
      }
    }
    await db.query(`UPDATE expertise_cases SET status = $2, issued_at = CASE WHEN $2 = 'issued' THEN now() ELSE issued_at END, updated_at = now() WHERE id = $1`, [id, status]);
    await audit(db, user.id, 'expertise.status', 'expertise_case', id, { status: c.status }, { status });
  });
  return getCase(id, user);
}

/** Принять оплату заключения: в смену, в общую кассу; больше остатка принять нельзя */
export async function payCase(id: number, d: z.infer<typeof payCaseSchema>, user: AuthUser): Promise<ExpertiseCase> {
  await withTx(async (db) => {
    const cur = await db.query<{ car_model: string; plate: string; fee: string; settled: string; status: string }>(
      'SELECT car_model, plate, fee, settled, status FROM expertise_cases WHERE id = $1 FOR UPDATE',
      [id],
    );
    const c = cur.rows[0];
    if (!c) throw new HttpError(404, 'Дело не найдено');
    if (c.status === 'cancelled') throw new HttpError(400, 'Дело отменено — оплату принять нельзя', 'CANCELLED');
    const left = num(c.fee) - num(c.settled);
    if (d.amount > left) throw new HttpError(400, `К оплате осталось ${Math.max(0, left).toLocaleString('ru-RU')} сум`, 'VALIDATION', 'amount');
    const shift = await requireOpenShift(db);
    await settle(db, {
      due: d.amount,
      settlement: { payments: d.payments, debt: d.debt },
      source: 'expertise',
      ref: { type: 'expertise_case', id },
      user,
      shiftId: shift.id,
      debtReason: `Автоэкспертиза: ${c.car_model} ${c.plate}`.trim(),
    });
    await db.query('UPDATE expertise_cases SET settled = settled + $2, updated_at = now() WHERE id = $1', [id, d.amount]);
    await audit(db, user.id, 'expertise.pay', 'expertise_case', id, null, { amount: d.amount });
  });
  return getCase(id, user);
}
