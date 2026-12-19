import { z } from 'zod';
import { pool, query } from '../../../db/pool.js';
import { HttpError } from '../../../middleware/errors.js';
import { can, type AuthUser } from '../../../middleware/auth.js';
import { withTx, num, type Db } from '../../../core/lib/db.js';
import { audit } from '../../../core/lib/audit.js';
import { getOpenShift, requireOpenShift } from '../../../core/lib/shift.js';
import { resolveCustomer } from '../../../core/lib/customers.js';
import { settle } from '../../../core/lib/settlement.js';
import { releaseTournamentHoldsForTournament } from '../bookings/index.js';
import type { cancelSchema, feeSchema, prizeSchema, teamSchema, tournamentSchema, withdrawSchema } from './tournaments.schema.js';
import type { MatchView, PrizeView, TeamView, TournamentDetail, TournamentView } from './tournaments.types.js';
import { changed } from '../../../core/live/index.js';

const T_SELECT = `
  SELECT t.*, w.name AS winner_name,
    (SELECT COUNT(*)::int FROM tournament_teams tt WHERE tt.tournament_id = t.id AND tt.status = 'active') AS teams_count,
    (SELECT COALESCE(SUM(p.amount), 0)::bigint FROM payments p WHERE p.ref_type = 'tournament' AND p.ref_id = t.id AND p.voided_at IS NULL) AS fees,
    (SELECT COALESCE(SUM(e.amount), 0)::bigint FROM expenses e WHERE e.tournament_id = t.id AND e.deleted_at IS NULL) AS prizes_paid
  FROM tournaments t LEFT JOIN tournament_teams w ON w.id = t.winner_team_id`;

function tournamentView(r: Record<string, unknown>): TournamentView {
  return {
    id: r.id as number,
    name: r.name as string,
    game: r.game as string,
    teamSize: r.team_size as number,
    maxTeams: (r.max_teams as number | null) ?? null,
    entryFee: num(r.entry_fee),
    prizeFund: num(r.prize_fund),
    prizes: r.prizes as string,
    rules: r.rules as string,
    startsAt: r.starts_at as Date,
    status: r.status as TournamentView['status'],
    winnerTeamId: (r.winner_team_id as number | null) ?? null,
    winnerName: (r.winner_name as string | null) ?? null,
    cancelReason: r.cancel_reason as string,
    teamsCount: r.teams_count as number,
    feesCollected: num(r.fees),
    prizesPaid: num(r.prizes_paid),
    createdAt: r.created_at as Date,
    startedAt: (r.started_at as Date | null) ?? null,
    finishedAt: (r.finished_at as Date | null) ?? null,
  };
}

/** Турниры: идущие и набор участников сверху, потом прошедшие */
export async function listTournaments() {
  const { rows } = await query(
    `${T_SELECT}
     ORDER BY (t.status IN ('registration', 'running')) DESC,
              CASE WHEN t.status IN ('registration', 'running') THEN t.starts_at END ASC,
              t.starts_at DESC
     LIMIT 100`,
  );
  return rows.map(tournamentView);
}

export async function getTournament(db: Db, id: number): Promise<TournamentDetail> {
  const t = await db.query(`${T_SELECT} WHERE t.id = $1`, [id]);
  if (!t.rows[0]) throw new HttpError(404, 'Турнир не найден');
  const [teams, matches, prizes] = await Promise.all([
    db.query(
      `SELECT tt.*, c.name AS customer_name, c.phone AS customer_phone
       FROM tournament_teams tt LEFT JOIN customers c ON c.id = tt.customer_id
       WHERE tt.tournament_id = $1 ORDER BY tt.status, COALESCE(tt.seed, 9999), tt.created_at, tt.id`,
      [id],
    ),
    db.query(
      `SELECT m.*, ARRAY(SELECT s.name FROM stations s WHERE s.id = ANY(m.station_ids) ORDER BY s.name) AS station_names
       FROM tournament_matches m WHERE m.tournament_id = $1 ORDER BY m.round, m.slot`,
      [id],
    ),
    db.query(
      `SELECT e.id, e.amount, e.payment_method, e.comment, e.created_at, e.tournament_team_id, tt.name AS team_name
       FROM expenses e LEFT JOIN tournament_teams tt ON tt.id = e.tournament_team_id
       WHERE e.tournament_id = $1 AND e.deleted_at IS NULL ORDER BY e.created_at`,
      [id],
    ),
  ]);
  const view = tournamentView(t.rows[0]);
  const rounds = matches.rows.length ? Math.max(...matches.rows.map((m) => m.round as number)) : 0;
  return {
    ...view,
    rounds,
    teams: teams.rows.map(
      (r): TeamView => ({
        id: r.id,
        name: r.name,
        customerId: r.customer_id ?? null,
        customerName: r.customer_name ?? null,
        customerPhone: r.customer_phone ?? null,
        players: r.players ?? [],
        feePaid: num(r.fee_paid),
        status: r.status,
        place: r.place ?? null,
        createdAt: r.created_at,
      }),
    ),
    matches: matches.rows.map(
      (r): MatchView => ({
        id: r.id,
        round: r.round,
        slot: r.slot,
        team1Id: r.team1_id ?? null,
        team2Id: r.team2_id ?? null,
        score1: r.score1 ?? null,
        score2: r.score2 ?? null,
        winnerId: r.winner_id ?? null,
        bye: r.bye,
        scheduledAt: r.scheduled_at ?? null,
        durationMin: r.duration_min ?? 60,
        stationIds: r.station_ids ?? [],
        stations: r.station_names ?? [],
        mvp: r.mvp,
        note: r.note,
        finishedAt: r.finished_at ?? null,
      }),
    ),
    prizesList: prizes.rows.map(
      (r): PrizeView => ({
        id: r.id,
        teamId: r.tournament_team_id ?? null,
        teamName: r.team_name ?? '',
        amount: num(r.amount),
        method: r.payment_method,
        note: r.comment,
        createdAt: r.created_at,
      }),
    ),
  };
}

export interface TournamentRow {
  id: number;
  name: string;
  status: string;
  team_size: number;
  max_teams: number | null;
  entry_fee: string;
  winner_team_id: number | null;
}

/** Турнир под замком: все изменения одного турнира идут по очереди */
export async function lockTournament(db: Db, id: number): Promise<TournamentRow> {
  const { rows } = await db.query<TournamentRow>(
    'SELECT id, name, status, team_size, max_teams, entry_fee, winner_team_id FROM tournaments WHERE id = $1 FOR UPDATE',
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Турнир не найден');
  return rows[0];
}

function assertNotClosed(t: TournamentRow) {
  if (t.status === 'finished') throw new HttpError(409, 'Турнир уже завершён', 'TOURNAMENT_CLOSED');
  if (t.status === 'cancelled') throw new HttpError(409, 'Турнир отменён', 'TOURNAMENT_CLOSED');
}

/** Деньги (взносы, возвраты, призы) — у сотрудника смены, который принимает оплату. Владелец в кассу не вмешивается */
function assertCashier(user: AuthUser, what: string) {
  if (!can(user, 'session.close')) throw new HttpError(403, `${what} — это делает кассир или администратор смены`, 'FORBIDDEN');
}

export async function createTournament(d: z.infer<typeof tournamentSchema>, user: AuthUser) {
  const { rows } = await query<{ id: number }>(
    `INSERT INTO tournaments (name, game, team_size, max_teams, entry_fee, prize_fund, prizes, rules, starts_at, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [d.name, d.game, d.teamSize, d.maxTeams, d.entryFee, d.prizeFund, d.prizes, d.rules, d.startsAt, user.id],
  );
  await audit(pool, user.id, 'tournament.create', 'tournament', rows[0].id, null, d);
  return getTournament(pool, rows[0].id);
}

export async function updateTournament(id: number, d: z.infer<typeof tournamentSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    assertNotClosed(t);
    const formatChanged = d.teamSize !== t.team_size || d.maxTeams !== t.max_teams || d.entryFee !== num(t.entry_fee);
    if (formatChanged && t.status !== 'registration') {
      throw new HttpError(409, 'Сетка уже построена — формат и взнос не меняются', 'TOURNAMENT_STARTED', 'entryFee');
    }
    if (d.entryFee !== num(t.entry_fee)) {
      const paid = await client.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM tournament_teams WHERE tournament_id = $1 AND fee_paid > 0`, [id]);
      if (paid.rows[0].n > 0) throw new HttpError(409, 'Взносы уже приняты — сумму взноса не поменять', 'FEES_PAID', 'entryFee');
    }
    if (d.maxTeams !== null) {
      const n = await client.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM tournament_teams WHERE tournament_id = $1 AND status = 'active'`, [id]);
      if (n.rows[0].n > d.maxTeams) throw new HttpError(400, `Уже записано ${n.rows[0].n} — лимит не может быть меньше`, 'VALIDATION', 'maxTeams');
    }
    await client.query(
      `UPDATE tournaments SET name = $1, game = $2, team_size = $3, max_teams = $4, entry_fee = $5, prize_fund = $6, prizes = $7, rules = $8, starts_at = $9
       WHERE id = $10`,
      [d.name, d.game, d.teamSize, d.maxTeams, d.entryFee, d.prizeFund, d.prizes, d.rules, d.startsAt, id],
    );
    await audit(client, user.id, 'tournament.update', 'tournament', id, null, d);
  });
  return getTournament(pool, id);
}

/** Принять взнос участника (весь остаток взноса, без долга) */
async function takeFee(db: Db, t: TournamentRow, teamId: number, d: z.infer<typeof feeSchema>, user: AuthUser) {
  assertCashier(user, 'Принять взнос');
  if (d.settlement.debt) throw new HttpError(400, 'Взнос в долг не принимается — только деньгами', 'VALIDATION', 'debt');
  const team = await db.query<{ fee_paid: string; name: string }>('SELECT fee_paid, name FROM tournament_teams WHERE id = $1 FOR UPDATE', [teamId]);
  const due = num(t.entry_fee) - num(team.rows[0].fee_paid);
  if (due <= 0) throw new HttpError(409, 'Взнос уже оплачен', 'FEE_PAID');
  let settlement = d.settlement;
  const parts = settlement.payments.reduce((s, x) => s + x.amount, 0);
  if (d.payRest && due - parts > 0) settlement = { ...settlement, payments: [...settlement.payments, { method: d.payRest, amount: due - parts }] };
  const paid = settlement.payments.reduce((s, x) => s + x.amount, 0);
  if (paid !== due) throw new HttpError(400, `Взнос ${due.toLocaleString('ru-RU')} сум — внесено ${paid.toLocaleString('ru-RU')}`, 'VALIDATION', 'payments');
  const shift = await requireOpenShift(db);
  await settle(db, { due, settlement, source: 'tournament', ref: { type: 'tournament', id: t.id }, user, shiftId: shift.id, debtReason: 'Турнир' });
  await db.query('UPDATE tournament_teams SET fee_paid = fee_paid + $1 WHERE id = $2', [paid, teamId]);
  await audit(db, user.id, 'tournament.fee', 'tournament', t.id, null, { teamId, team: team.rows[0].name, amount: paid });
}

/** Вернуть внесённый взнос из кассы (снятие команды или отмена турнира) */
async function refundFee(db: Db, tournamentId: number, team: { id: number; fee_paid: string }, method: 'cash' | 'card', user: AuthUser, shiftId: number | null) {
  const amount = num(team.fee_paid);
  if (amount <= 0) return 0;
  await db.query(
    `INSERT INTO payments (created_by, shift_id, method, amount, source, kind, ref_type, ref_id, note)
     VALUES ($1, $2, $3, $4, 'tournament', 'refund', 'tournament', $5, 'Возврат взноса за турнир')`,
    [user.id, shiftId, method, -amount, tournamentId],
  );
  await db.query('UPDATE tournament_teams SET fee_paid = 0 WHERE id = $1', [team.id]);
  return amount;
}

function duplicateName(err: unknown): never {
  if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'Участник с таким названием уже записан', 'DUPLICATE', 'name');
  throw err;
}

export async function addTeam(id: number, d: z.infer<typeof teamSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    assertNotClosed(t);
    if (t.status !== 'registration') throw new HttpError(409, 'Запись закрыта — сетка уже построена', 'TOURNAMENT_STARTED');
    if (t.max_teams !== null) {
      const n = await client.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM tournament_teams WHERE tournament_id = $1 AND status = 'active'`, [id]);
      if (n.rows[0].n >= t.max_teams) throw new HttpError(409, `Мест больше нет: записано ${t.max_teams} из ${t.max_teams}`, 'TOURNAMENT_FULL');
    }
    if (d.players.length > t.team_size + 2) throw new HttpError(400, `В команде — до ${t.team_size} игроков и 2 запасных`, 'VALIDATION', 'players');
    const customerId = d.customer ? await resolveCustomer(client, d.customer, false) : null;
    let teamId: number;
    try {
      const { rows } = await client.query<{ id: number }>(
        `INSERT INTO tournament_teams (tournament_id, name, customer_id, players, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [id, d.name, customerId, d.players, user.id],
      );
      teamId = rows[0].id;
    } catch (err) {
      duplicateName(err);
    }
    await audit(client, user.id, 'tournament.team_add', 'tournament', id, null, { teamId, name: d.name, players: d.players });
    if (d.fee && num(t.entry_fee) > 0) await takeFee(client, t, teamId, d.fee, user);
  });
  return getTournament(pool, id);
}

export async function updateTeam(id: number, teamId: number, d: z.infer<typeof teamSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    if (t.status === 'cancelled') throw new HttpError(409, 'Турнир отменён', 'TOURNAMENT_CLOSED');
    const cur = await client.query('SELECT id FROM tournament_teams WHERE id = $1 AND tournament_id = $2', [teamId, id]);
    if (!cur.rows[0]) throw new HttpError(404, 'Участник не найден');
    if (d.players.length > t.team_size + 2) throw new HttpError(400, `В команде — до ${t.team_size} игроков и 2 запасных`, 'VALIDATION', 'players');
    const customerId = d.customer ? await resolveCustomer(client, d.customer, false) : null;
    try {
      await client.query('UPDATE tournament_teams SET name = $1, customer_id = $2, players = $3 WHERE id = $4', [d.name, customerId, d.players, teamId]);
    } catch (err) {
      duplicateName(err);
    }
    await audit(client, user.id, 'tournament.team_update', 'tournament', id, null, { teamId, name: d.name, players: d.players });
  });
  return getTournament(pool, id);
}

export async function payFee(id: number, teamId: number, d: z.infer<typeof feeSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    assertNotClosed(t);
    const cur = await client.query<{ status: string }>('SELECT status FROM tournament_teams WHERE id = $1 AND tournament_id = $2', [teamId, id]);
    if (!cur.rows[0]) throw new HttpError(404, 'Участник не найден');
    if (cur.rows[0].status !== 'active') throw new HttpError(409, 'Участник снят с турнира', 'TEAM_WITHDRAWN');
    if (num(t.entry_fee) <= 0) throw new HttpError(400, 'Турнир без взноса', 'VALIDATION');
    await takeFee(client, t, teamId, d, user);
  });
  return getTournament(pool, id);
}

/** Снять участника до старта; взнос — вернуть или оставить клубу */
export async function withdrawTeam(id: number, teamId: number, d: z.infer<typeof withdrawSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    assertNotClosed(t);
    if (t.status !== 'registration') throw new HttpError(409, 'Сетка уже построена — проигрыш отмечается результатом матча', 'TOURNAMENT_STARTED');
    const cur = await client.query<{ id: number; status: string; fee_paid: string; name: string }>(
      'SELECT id, status, fee_paid, name FROM tournament_teams WHERE id = $1 AND tournament_id = $2 FOR UPDATE',
      [teamId, id],
    );
    const team = cur.rows[0];
    if (!team) throw new HttpError(404, 'Участник не найден');
    if (team.status !== 'active') throw new HttpError(409, 'Участник уже снят', 'TEAM_WITHDRAWN');
    let refunded = 0;
    if (d.refund && num(team.fee_paid) > 0) {
      assertCashier(user, 'Вернуть взнос');
      const shift = await requireOpenShift(client);
      refunded = await refundFee(client, id, team, d.refundMethod, user, shift.id);
    }
    await client.query(`UPDATE tournament_teams SET status = 'withdrawn' WHERE id = $1`, [teamId]);
    await audit(client, user.id, 'tournament.team_withdraw', 'tournament', id, null, { teamId, name: team.name, refunded }, d.reason);
  });
  return getTournament(pool, id);
}

/** Отменить турнир: все внесённые взносы возвращаются */
export async function cancelTournament(id: number, d: z.infer<typeof cancelSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    assertNotClosed(t);
    const paid = await client.query<{ id: number; fee_paid: string }>(`SELECT id, fee_paid FROM tournament_teams WHERE tournament_id = $1 AND fee_paid > 0 FOR UPDATE`, [id]);
    let refunded = 0;
    if (paid.rows.length) {
      assertCashier(user, 'Вернуть взносы');
      const shift = await requireOpenShift(client);
      for (const team of paid.rows) refunded += await refundFee(client, id, team, d.refundMethod, user, shift.id);
    }
    await client.query(`UPDATE tournaments SET status = 'cancelled', cancel_reason = $1, finished_at = now() WHERE id = $2`, [d.reason, id]);
    await releaseTournamentHoldsForTournament(client, id, user.id, 'Турнир отменён');
    await audit(client, user.id, 'tournament.cancel', 'tournament', id, null, { refunded }, d.reason);
  });
  return getTournament(pool, id);
}

/** Приз деньгами — расход «Призы» (наличные — из кассы открытой смены) */
export async function payPrize(id: number, d: z.infer<typeof prizeSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    if (t.status === 'cancelled') throw new HttpError(409, 'Турнир отменён', 'TOURNAMENT_CLOSED');
    if (t.status === 'registration') throw new HttpError(409, 'Турнир ещё не начался', 'TOURNAMENT_NOT_STARTED');
    assertCashier(user, 'Выдать приз');
    const team = await client.query<{ name: string }>('SELECT name FROM tournament_teams WHERE id = $1 AND tournament_id = $2', [d.teamId, id]);
    if (!team.rows[0]) throw new HttpError(404, 'Участник не найден');
    const shiftId = d.method === 'cash' ? (await requireOpenShift(client)).id : ((await getOpenShift(client))?.id ?? null);
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO expenses (amount, category, payment_method, comment, shift_id, created_by, tournament_id, tournament_team_id)
       VALUES ($1, 'prize', $2, $3, $4, $5, $6, $7) RETURNING id`,
      [d.amount, d.method, `Приз: ${team.rows[0].name}, турнир «${t.name}»${d.note ? ` — ${d.note}` : ''}`.slice(0, 200), shiftId, user.id, id, d.teamId],
    );
    // Расходы видят экраны раздела «Расходы» (живые данные)
    changed('expenses');
    await audit(client, user.id, 'tournament.prize', 'tournament', id, null, { expenseId: rows[0].id, teamId: d.teamId, amount: d.amount, method: d.method });
  });
  return getTournament(pool, id);
}
