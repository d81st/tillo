import {
  audit, can, changed, getOpenShift, getSettings, HttpError, lineAmount, num, pool, query, requireOpenShift, seesShiftMoney, shiftSummary as coreSummary, withTx,
  type AuthUser, type Db,
} from '@hub/kit';
import type { CashMovementInput, CloseShiftInput, ConfirmShiftInput, OpenShiftInput } from './shifts.schema.js';
import { RECOUNT_LIMIT } from './shifts.recount.js';
import type { Handover, ShiftListRow, ShiftSummary, WaitingShift } from './shifts.types.js';

/** Работа «Смены» с базой: только сервер (вызывают серверные функции shifts.server.ts) */

/** Деньги смены считает ядро; срезы отраслей приходят как есть — тип ответа задаёт модуль (shifts.types.ts) */
const shiftSummary = (db: Db, id: number) => coreSummary(db, id) as Promise<ShiftSummary>;

/** Отмеченные пункты — только из чек-листа владельца, без повторов: лишнее с клиента отбрасываем */
function pickChecklist(done: string[], allowed: string[]): string[] {
  return allowed.filter((item) => done.includes(item));
}

/** money — сотрудник открывает смену: ему видно, сколько наличных оставила прошлая */
export async function handoverInfo(money: boolean): Promise<Handover> {
  const [last, s] = await Promise.all([
    query<{ id: number; handover_note: string; closed_at: Date; by: string | null; cash_actual: string | null }>(
      `SELECT sh.id, sh.handover_note, sh.closed_at, sh.cash_actual, COALESCE(NULLIF(u.full_name, ''), u.username) AS by
       FROM shifts sh LEFT JOIN users u ON u.id = sh.closed_by
       WHERE sh.status IN ('closed', 'confirmed') AND sh.closed_at IS NOT NULL
       ORDER BY sh.closed_at DESC LIMIT 1`,
    ),
    getSettings(pool),
  ]);
  const l = last.rows[0];
  return ({
    note: l && l.handover_note ? { shiftId: l.id, text: l.handover_note, by: l.by, closedAt: l.closed_at } : null,
    cashLeft: money && l && l.cash_actual !== null ? num(l.cash_actual) : null,
    checklistOpen: s.checklistOpen,
    checklistClose: s.checklistClose,
  });
}

export async function currentShift(): Promise<{ shift: ShiftSummary | null }> {
  const open = await getOpenShift(pool);
  return ({ shift: open ? await shiftSummary(pool, open.id) : null });
}

export async function openShift(b: OpenShiftInput, userId: number) {
  const { checklistOpen, cashLeft } = await handoverInfo(true);
  const done = pickChecklist(b.checklist, checklistOpen);
  try {
    const { rows } = await query<{ id: number }>(
      `INSERT INTO shifts (status, opened_at, opened_by, cash_start, note, checklist)
       VALUES ('open', now(), $1, $2, $3, jsonb_build_object('open', $4::jsonb, 'close', '[]'::jsonb)) RETURNING id`,
      [userId, b.cashStart, b.note, JSON.stringify(done)],
    );
    await audit(pool, userId, 'shift.open', 'shift', rows[0].id, null, {
      cashStart: b.cashStart,
      // Между сменами из кассы взяли или в неё положили — видно, кто открыл с другой суммой
      cashLeft: cashLeft !== null && cashLeft !== b.cashStart ? cashLeft : undefined,
      checklist: done,
    });
    return (await shiftSummary(pool, rows[0].id));
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Смена уже открыта', 'SHIFT_OPEN');
    throw err;
  }
}

/** Инкассация или внесение наличных в кассу открытой смены */
export async function addCashMovement(b: CashMovementInput, userId: number) {
  return withTx(async (client) => {
    const shift = await requireOpenShift(client);
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO cash_movements (shift_id, kind, amount, comment, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [shift.id, b.kind, b.amount, b.comment, userId],
    );
    await audit(client, userId, `cash.${b.kind}`, 'shift', shift.id, null, { amount: b.amount }, b.comment);
    return { id: rows[0].id };
  });
}

/** Сдать смену: сверка кассы, ревизия бара, записка следующей смене */
export async function closeShift(b: CloseShiftInput, user: AuthUser) {
  const doneClose = pickChecklist(b.checklist, (await getSettings(pool)).checklistClose);
  const id = await withTx(async (client) => {
    const open = await getOpenShift(client, 'close');
    if (!open) throw new HttpError(409, 'Нет открытой смены', 'NO_SHIFT');
    const active = await client.query(
      `SELECT se.id, st.name FROM sessions se JOIN stations st ON st.id = se.station_id
       WHERE se.status = 'active' ORDER BY st.sort_order, st.id`,
    );
    if (active.rowCount) {
      throw new HttpError(
        409,
        `Сначала закройте активные сессии: ${active.rows.map((r) => r.name).join(', ')}`,
        'ACTIVE_SESSIONS',
      );
    }
    // Салон: клиенты у мастеров или ждут оплаты — сначала рассчитать
    if (user.modules.includes('salon')) {
      const unpaid = await client.query(`SELECT COUNT(*)::int AS n FROM visits WHERE status IN ('in_service', 'finished')`);
      if (unpaid.rows[0].n > 0) {
        throw new HttpError(409, `Сначала рассчитайте клиентов салона: ${unpaid.rows[0].n} у мастеров или ждут оплаты`, 'ACTIVE_VISITS');
      }
    }
    // Гостиница: оплату выезда отменили, а заново не приняли — деньги остались бы в сданной смене ничьими
    if (user.modules.includes('hotel')) {
      const unpaid = await client.query(`SELECT COUNT(*)::int AS n FROM hotel_stays WHERE status = 'unpaid'`);
      if (unpaid.rows[0].n > 0) throw new HttpError(409, `Сначала рассчитайте выехавших гостей: ${unpaid.rows[0].n} без оплаты`, 'UNPAID_STAYS');
    }
    const sum = await shiftSummary(client, open.id);

    // Ревизия бара — как сверка наличных, только по товару: ждали столько, по факту столько.
    // Остаток бара становится фактическим, разница — недостача (или излишек) смены в деньгах.
    let revision: Array<{ productId: number; name: string; price: number; expected: number; actual: number; byWeight: boolean }> | null = null;
    let shortage: number | null = null;
    if (user.modules.includes('bar')) {
      const prods = await client.query<{ id: number; name: string; price: number; stock_qty: number; cost_price: number; by_weight: boolean }>(
        `SELECT id, name, price, stock_qty, cost_price, by_weight FROM products
         WHERE track_stock AND (is_active OR stock_qty <> 0) ORDER BY sort_order, name FOR UPDATE`,
      );
      if (prods.rowCount) {
        const counted = new Map((b.barCount ?? []).map((c) => [c.productId, c.actual]));
        const missing = prods.rows.filter((p) => !counted.has(p.id));
        if (missing.length && prods.rows.length <= RECOUNT_LIMIT) {
          throw new HttpError(400, `Пересчитайте бар: ${missing.slice(0, 3).map((p) => p.name).join(', ')}${missing.length > 3 ? '…' : ''}`, 'VALIDATION', 'barCount');
        }
        // Товаров много — пересчитали то, что прислали; ничего не пересчитывали — ревизии нет, а не «всё сошлось»
        const recounted = prods.rows.filter((p) => counted.has(p.id));
        if (recounted.length) {
          revision = [];
          shortage = 0;
        }
        for (const p of recounted) {
          const actual = counted.get(p.id)!;
          revision!.push({ productId: p.id, name: p.name, price: p.price, expected: p.stock_qty, actual, byWeight: p.by_weight });
          const diff = actual - p.stock_qty;
          // На вес: разница в граммах, цена за кг
          shortage! += lineAmount(p.price, -diff, p.by_weight);
          if (diff !== 0) {
            changed('products');
            await client.query('UPDATE products SET stock_qty = $1 WHERE id = $2', [actual, p.id]);
            await client.query(
              `INSERT INTO stock_moves (product_id, qty_delta, kind, location, unit_cost, comment, created_by, shift_id)
               VALUES ($1, $2, 'revision', 'bar', $3, $4, $5, $6)`,
              [p.id, diff, p.cost_price, `Ревизия бара, смена #${open.id}`, user.id, open.id],
            );
          }
        }
      }
    }

    await client.query(
      `UPDATE shifts
       SET status = 'closed', closed_at = now(), closed_by = $1,
           sessions_count = $2, total_minutes = $3, cash_expected = $4, card_expected = $5,
           transfer_expected = 0, cash_actual = $6, discrepancy = $7, revenue = $8, expenses_total = $9,
           note = CASE WHEN $10 = '' THEN note ELSE $10 END,
           handover_note = $12,
           checklist = jsonb_set(COALESCE(checklist, '{}'::jsonb), '{close}', $13::jsonb),
           bar_revision = $14::jsonb, bar_shortage = $15
       WHERE id = $11`,
      [
        user.id,
        sum.sessionsCount,
        sum.totalMinutes,
        sum.expectedCash,
        sum.card.totalIn - sum.card.expenses,
        b.cashActual,
        b.cashActual - sum.expectedCash,
        sum.revenue,
        sum.expenses,
        b.note,
        open.id,
        b.handoverNote,
        JSON.stringify(doneClose),
        revision ? JSON.stringify(revision) : null,
        shortage,
      ],
    );
    await audit(client, user.id, 'shift.close', 'shift', open.id, null, {
      expectedCash: sum.expectedCash,
      cashActual: b.cashActual,
      handoverNote: b.handoverNote ? true : undefined,
      checklist: doneClose,
      barShortage: shortage ?? undefined,
      barDiff: revision?.filter((r) => r.actual !== r.expected).map((r) => ({ name: r.name, expected: r.expected, actual: r.actual })),
    });
    return open.id;
  });
  return (await shiftSummary(pool, id));
}

/** Принять сданную смену: другой человек, не тот, кто её вёл */
export async function confirmShift(id: number, b: Omit<ConfirmShiftInput, 'id'>, user: AuthUser) {
  const userId = user.id;
  await withTx(async (client) => {
    const cur = await client.query(
      `SELECT status, cash_actual, cash_expected, note, opened_by, closed_by FROM shifts WHERE id = $1 FOR UPDATE`,
      [id],
    );
    const s = cur.rows[0];
    if (!s) throw new HttpError(404, 'Смена не найдена');
    if (s.status === 'open') throw new HttpError(409, 'Смена ещё открыта');
    // Принятая смена окончательна: её деньги уже сверены
    if (s.status === 'confirmed') throw new HttpError(409, 'Смена уже принята', 'SHIFT_CONFIRMED');
    // «Четыре глаза»: свою смену принимает другой человек. Владелец сам за кассой — над ним никого, иначе смена не принялась бы никогда
    if (!user.ownerWorks && (s.opened_by === userId || s.closed_by === userId)) {
      throw new HttpError(403, 'Свою смену принимает другой человек', 'OWN_SHIFT');
    }
    const cashActual = b.cashActual ?? (s.cash_actual === null ? null : num(s.cash_actual));
    await client.query(
      `UPDATE shifts SET status = 'confirmed', confirmed_at = now(), confirmed_by = $1,
              cash_actual = $2, discrepancy = CASE WHEN $2::bigint IS NULL THEN discrepancy ELSE $2::bigint - cash_expected END,
              note = COALESCE($3, note)
       WHERE id = $4`,
      [userId, cashActual, b.note ?? null, id],
    );
    await audit(client, userId, 'shift.confirm', 'shift', id,
      { cashActual: s.cash_actual === null ? null : num(s.cash_actual), note: s.note },
      { cashActual, note: b.note ?? s.note });
  });
  return (await shiftSummary(pool, id));
}

/** Сданные смены, которые ждут этого человека: свою смену принимает другой (владелец сам за кассой — принимает и свою) */
export async function waitingShifts(user: AuthUser): Promise<WaitingShift[]> {
  const { rows } = await query<{ id: number; closed_at: Date; discrepancy: string | null; bar_shortage: string | null; by: string | null }>(
    `SELECT sh.id, sh.closed_at, sh.discrepancy, sh.bar_shortage, COALESCE(NULLIF(u.full_name, ''), u.username) AS by
     FROM shifts sh LEFT JOIN users u ON u.id = sh.closed_by
     WHERE sh.status = 'closed' AND ($1 OR (sh.opened_by IS DISTINCT FROM $2 AND sh.closed_by IS DISTINCT FROM $2))
     ORDER BY sh.closed_at DESC LIMIT 50`,
    [user.ownerWorks, user.id],
  );
  return rows.map((r) => ({ id: r.id, closedAt: r.closed_at, closedBy: r.by, discrepancy: num(r.discrepancy), barShortage: num(r.bar_shortage) }));
}

/** Список смен: управляющему — все, сотруднику — свои */
export async function listShifts(limit: number, offset: number, all: boolean, userId: number): Promise<ShiftListRow[]> {
  const { rows } = await query(
    `SELECT sh.id, sh.status, sh.opened_at, sh.closed_at, sh.cash_start, sh.sessions_count, sh.total_minutes,
            sh.cash_expected, sh.card_expected, sh.transfer_expected, sh.cash_actual, sh.discrepancy,
            sh.revenue, sh.expenses_total, sh.note, sh.handover_note, sh.checklist, sh.bar_revision, sh.bar_shortage, sh.confirmed_at, sh.opened_by AS opened_by_id, sh.closed_by AS closed_by_id,
            COALESCE(NULLIF(u1.full_name, ''), u1.username) AS opened_by,
            COALESCE(NULLIF(u2.full_name, ''), u2.username) AS closed_by,
            COALESCE(NULLIF(u3.full_name, ''), u3.username) AS confirmed_by,
            (SELECT p.cash_actual FROM shifts p WHERE p.status <> 'open' AND p.closed_at <= sh.opened_at AND p.id <> sh.id ORDER BY p.closed_at DESC LIMIT 1) AS cash_left
     FROM shifts sh
     LEFT JOIN users u1 ON u1.id = sh.opened_by
     LEFT JOIN users u2 ON u2.id = sh.closed_by
     LEFT JOIN users u3 ON u3.id = sh.confirmed_by
     WHERE $3::int IS NULL OR sh.opened_by = $3 OR sh.closed_by = $3
     ORDER BY COALESCE(sh.closed_at, sh.opened_at) DESC NULLS LAST, sh.id DESC
     LIMIT $1 OFFSET $2`,
    [limit, offset, all ? null : userId],
  );
  return (
    rows.map((r) => ({
      id: r.id,
      status: r.status,
      openedAt: r.opened_at,
      closedAt: r.closed_at,
      openedBy: r.opened_by,
      closedBy: r.closed_by,
      openedById: r.opened_by_id,
      closedById: r.closed_by_id,
      confirmedBy: r.confirmed_by,
      confirmedAt: r.confirmed_at,
      cashStart: num(r.cash_start),
      cashLeft: r.cash_left === null ? null : num(r.cash_left),
      sessionsCount: r.sessions_count,
      totalMinutes: r.total_minutes,
      cashExpected: num(r.cash_expected),
      cardExpected: num(r.card_expected) + num(r.transfer_expected),
      cashActual: r.cash_actual === null ? null : num(r.cash_actual),
      discrepancy: r.discrepancy === null ? null : num(r.discrepancy),
      revenue: r.revenue === null ? null : num(r.revenue),
      expenses: r.expenses_total === null ? null : num(r.expenses_total),
      note: r.note,
      handoverNote: r.handover_note,
      checklist: { open: r.checklist?.open ?? [], close: r.checklist?.close ?? [] },
      barRevision: r.bar_revision ?? null,
      barShortage: r.bar_shortage === null ? null : num(r.bar_shortage),
    }))
  );
}

/** Свою прошлую смену работник может посмотреть (без изменений) */
export async function getShift(id: number, user: AuthUser) {
  const open = await getOpenShift(pool);
  if (!((open?.id === id && seesShiftMoney(user)) || can(user, 'reports.view') || can(user, 'shift.confirm'))) {
    // Свою прошлую смену работник может посмотреть (без изменений)
    const own = await query(`SELECT 1 FROM shifts WHERE id = $1 AND (opened_by = $2 OR closed_by = $2)`, [id, user.id]);
    if (!own.rowCount) throw new HttpError(403, 'Недостаточно прав', 'FORBIDDEN');
  }
  return (await shiftSummary(pool, id));
}
