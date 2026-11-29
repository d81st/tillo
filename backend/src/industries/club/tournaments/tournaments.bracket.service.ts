import { z } from 'zod';
import { pool } from '../../../db/pool.js';
import { HttpError } from '../../../middleware/errors.js';
import type { AuthUser } from '../../../middleware/auth.js';
import { withTx, num, type Db } from '../../../core/lib/db.js';
import { audit } from '../../../core/lib/audit.js';
import { nextSlot, planBracket, roundName, shuffled } from './tournaments.bracket.model.js';
import { releaseTournamentHolds, releaseTournamentHoldsForTournament, replaceTournamentHolds } from '../bookings/index.js';
import { getTournament, lockTournament } from './tournaments.service.js';
import type { resultSchema, scheduleSchema, startSchema } from './tournaments.schema.js';

interface MatchRow {
  id: number;
  round: number;
  slot: number;
  team1_id: number | null;
  team2_id: number | null;
  winner_id: number | null;
  bye: boolean;
}

async function lockMatch(db: Db, tournamentId: number, matchId: number): Promise<MatchRow> {
  const { rows } = await db.query<MatchRow>(
    'SELECT id, round, slot, team1_id, team2_id, winner_id, bye FROM tournament_matches WHERE id = $1 AND tournament_id = $2 FOR UPDATE',
    [matchId, tournamentId],
  );
  if (!rows[0]) throw new HttpError(404, 'Матч не найден');
  return rows[0];
}

async function maxRound(db: Db, tournamentId: number): Promise<number> {
  const { rows } = await db.query<{ r: number }>('SELECT COALESCE(MAX(round), 0)::int AS r FROM tournament_matches WHERE tournament_id = $1', [tournamentId]);
  return rows[0].r;
}

/** Поставить победителя в следующий матч (или убрать его оттуда — teamId = null) */
async function placeInNext(db: Db, tournamentId: number, m: { round: number; slot: number }, teamId: number | null) {
  const n = nextSlot(m.round, m.slot);
  await db.query(`UPDATE tournament_matches SET ${n.side === 1 ? 'team1_id' : 'team2_id'} = $1 WHERE tournament_id = $2 AND round = $3 AND slot = $4`, [
    teamId,
    tournamentId,
    n.round,
    n.slot,
  ]);
}

async function nextMatch(db: Db, tournamentId: number, m: { round: number; slot: number }) {
  const n = nextSlot(m.round, m.slot);
  const { rows } = await db.query<MatchRow>(
    'SELECT id, round, slot, team1_id, team2_id, winner_id, bye FROM tournament_matches WHERE tournament_id = $1 AND round = $2 AND slot = $3 FOR UPDATE',
    [tournamentId, n.round, n.slot],
  );
  return rows[0] ?? null;
}

/** Места по итогам финала: 1 — победитель, 2 — финалист, 3 — проигравшие в полуфиналах */
async function setPlaces(db: Db, tournamentId: number, rounds: number) {
  await db.query('UPDATE tournament_teams SET place = NULL WHERE tournament_id = $1', [tournamentId]);
  const { rows } = await db.query<MatchRow>(
    'SELECT id, round, slot, team1_id, team2_id, winner_id, bye FROM tournament_matches WHERE tournament_id = $1 AND round >= $2 AND winner_id IS NOT NULL AND NOT bye',
    [tournamentId, rounds - 1],
  );
  for (const m of rows) {
    const loser = m.winner_id === m.team1_id ? m.team2_id : m.team1_id;
    if (m.round === rounds) {
      await db.query('UPDATE tournament_teams SET place = 1 WHERE id = $1', [m.winner_id]);
      if (loser) await db.query('UPDATE tournament_teams SET place = 2 WHERE id = $1', [loser]);
    } else if (loser) {
      await db.query('UPDATE tournament_teams SET place = 3 WHERE id = $1', [loser]);
    }
  }
}

/** Закрыть запись и построить сетку: жеребьёвка, проходы без соперника, первый раунд */
export async function startTournament(id: number, d: z.infer<typeof startSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    if (t.status !== 'registration') throw new HttpError(409, t.status === 'running' ? 'Сетка уже построена' : 'Турнир закрыт', 'TOURNAMENT_STARTED');
    const teams = await client.query<{ id: number; name: string; fee_paid: string }>(
      `SELECT id, name, fee_paid FROM tournament_teams WHERE tournament_id = $1 AND status = 'active' ORDER BY created_at, id`,
      [id],
    );
    if (teams.rows.length < 2) throw new HttpError(400, 'Нужно хотя бы два участника', 'VALIDATION');
    const unpaid = teams.rows.filter((x) => num(x.fee_paid) < num(t.entry_fee));
    if (unpaid.length) {
      const names = unpaid.slice(0, 5).map((x) => x.name).join(', ');
      throw new HttpError(400, `Не оплатили взнос: ${names}${unpaid.length > 5 ? ` и ещё ${unpaid.length - 5}` : ''} — примите взнос или снимите участника`, 'FEES_UNPAID');
    }
    const ids = d.shuffle ? shuffled(teams.rows.map((x) => x.id)) : teams.rows.map((x) => x.id);
    for (let i = 0; i < ids.length; i++) await client.query('UPDATE tournament_teams SET seed = $1 WHERE id = $2', [i + 1, ids[i]]);
    const plan = planBracket(ids);
    for (const m of plan) {
      const bye = m.round === 1 && (m.team1 === null) !== (m.team2 === null);
      const winner = bye ? (m.team1 ?? m.team2) : null;
      await client.query(
        `INSERT INTO tournament_matches (tournament_id, round, slot, team1_id, team2_id, winner_id, bye, finished_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, CASE WHEN $7 THEN now() END)`,
        [id, m.round, m.slot, m.team1, m.team2, winner, bye],
      );
    }
    // Проход без соперника — сразу во второй раунд
    for (const m of plan) {
      const bye = m.round === 1 && (m.team1 === null) !== (m.team2 === null);
      if (bye && plan.length > 1) await placeInNext(client, id, m, m.team1 ?? m.team2);
    }
    await client.query(`UPDATE tournaments SET status = 'running', started_at = now() WHERE id = $1`, [id]);
    await audit(client, user.id, 'tournament.start', 'tournament', id, null, { teams: ids.length, shuffle: d.shuffle });
  });
  return getTournament(pool, id);
}

/** Результат матча: счёт, кто прошёл, MVP. Победитель уходит в следующий матч, финал завершает турнир */
export async function saveResult(id: number, matchId: number, d: z.infer<typeof resultSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    if (t.status !== 'running' && t.status !== 'finished') throw new HttpError(409, t.status === 'registration' ? 'Сетка ещё не построена' : 'Турнир отменён', 'TOURNAMENT_CLOSED');
    const m = await lockMatch(client, id, matchId);
    if (m.bye) throw new HttpError(400, 'Это проход без соперника — результат не нужен', 'VALIDATION');
    if (!m.team1_id || !m.team2_id) throw new HttpError(400, 'Соперники ещё не определились', 'VALIDATION');
    let winner: number;
    if (d.score1 === d.score2) {
      if (d.winnerId !== m.team1_id && d.winnerId !== m.team2_id) throw new HttpError(400, 'Ничья — выберите, кто проходит дальше', 'VALIDATION', 'winnerId');
      winner = d.winnerId;
    } else {
      winner = d.score1 > d.score2 ? m.team1_id : m.team2_id;
      if (d.winnerId && d.winnerId !== winner) throw new HttpError(400, 'Победитель не совпадает со счётом', 'VALIDATION', 'winnerId');
    }
    const rounds = await maxRound(client, id);
    if (m.round < rounds) {
      const next = await nextMatch(client, id, m);
      if (next?.winner_id && m.winner_id !== winner) {
        throw new HttpError(409, 'Следующий матч уже сыгран — сначала сбросьте его результат', 'NEXT_PLAYED');
      }
      await placeInNext(client, id, m, winner);
    }
    await client.query(
      `UPDATE tournament_matches SET score1 = $1, score2 = $2, winner_id = $3, mvp = $4, note = $5, finished_at = COALESCE(finished_at, now()), updated_by = $6
       WHERE id = $7`,
      [d.score1, d.score2, winner, d.mvp, d.note, user.id, matchId],
    );
    await releaseTournamentHolds(client, matchId, user.id, 'Матч сыгран');
    if (m.round === rounds) {
      await client.query(`UPDATE tournaments SET status = 'finished', winner_team_id = $1, finished_at = COALESCE(finished_at, now()) WHERE id = $2`, [winner, id]);
      await setPlaces(client, id, rounds);
    }
    await audit(client, user.id, 'tournament.result', 'tournament', id, m.winner_id ? { winnerId: m.winner_id } : null, { matchId, round: m.round, score: `${d.score1}:${d.score2}`, winnerId: winner, mvp: d.mvp });
  });
  return getTournament(pool, id);
}

/** Сбросить результат (ошиблись со счётом): победитель уходит из следующего матча, если тот ещё не сыгран */
export async function resetResult(id: number, matchId: number, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    if (t.status !== 'running' && t.status !== 'finished') throw new HttpError(409, 'Турнир закрыт', 'TOURNAMENT_CLOSED');
    const m = await lockMatch(client, id, matchId);
    if (m.bye) throw new HttpError(400, 'Проход без соперника не сбрасывается', 'VALIDATION');
    if (!m.winner_id) throw new HttpError(409, 'У матча ещё нет результата', 'NO_RESULT');
    const rounds = await maxRound(client, id);
    if (m.round < rounds) {
      const next = await nextMatch(client, id, m);
      if (next?.winner_id) throw new HttpError(409, 'Следующий матч уже сыгран — сначала сбросьте его результат', 'NEXT_PLAYED');
      await placeInNext(client, id, m, null);
    } else {
      await client.query(`UPDATE tournaments SET status = 'running', winner_team_id = NULL, finished_at = NULL WHERE id = $1`, [id]);
      await client.query('UPDATE tournament_teams SET place = NULL WHERE tournament_id = $1', [id]);
    }
    await client.query('UPDATE tournament_matches SET score1 = NULL, score2 = NULL, winner_id = NULL, finished_at = NULL, updated_by = $1 WHERE id = $2', [user.id, matchId]);
    const slot = await client.query<{ scheduled_at: Date | null; station_ids: number[]; duration_min: number }>(
      'SELECT scheduled_at, station_ids, duration_min FROM tournament_matches WHERE id = $1',
      [matchId],
    );
    const held = slot.rows[0];
    if (held?.scheduled_at && held.station_ids?.length) {
      const rounds = await maxRound(client, id);
      await replaceTournamentHolds(client, {
        matchId,
        title: `Турнир «${t.name}», ${roundName(m.round, rounds)}`,
        startsAt: new Date(held.scheduled_at),
        stationIds: held.station_ids,
        minutes: held.duration_min,
        userId: user.id,
      });
    }
    await audit(client, user.id, 'tournament.result_reset', 'tournament', id, { matchId, winnerId: m.winner_id }, null);
  });
  return getTournament(pool, id);
}

/** Время матча и точки (компьютеры, приставки), на которых его играют */
export async function scheduleMatch(id: number, matchId: number, d: z.infer<typeof scheduleSchema>, user: AuthUser) {
  await withTx(async (client) => {
    const t = await lockTournament(client, id);
    if (t.status !== 'running') throw new HttpError(409, 'Расписание — для идущего турнира', 'TOURNAMENT_CLOSED');
    const m = await lockMatch(client, id, matchId);
    if (m.bye) throw new HttpError(400, 'Проход без соперника не ставят в расписание', 'VALIDATION');
    if (m.winner_id) throw new HttpError(409, 'Матч уже сыгран', 'MATCH_FINISHED');
    const ids = [...new Set(d.stationIds)];
    if (ids.length) {
      const st = await client.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM stations WHERE id = ANY($1::int[])', [ids]);
      if (st.rows[0].n !== ids.length) throw new HttpError(400, 'Точка не найдена', 'VALIDATION', 'stationIds');
    }
    await client.query(
      'UPDATE tournament_matches SET scheduled_at = $1, station_ids = $2, duration_min = $3, updated_by = $4 WHERE id = $5',
      [d.scheduledAt, ids, d.minutes, user.id, matchId],
    );
    const rounds = await maxRound(client, id);
    await replaceTournamentHolds(client, {
      matchId,
      title: `Турнир «${t.name}», ${roundName(m.round, rounds)}`,
      startsAt: d.scheduledAt ? new Date(d.scheduledAt) : null,
      stationIds: ids,
      minutes: d.minutes,
      userId: user.id,
    });
    await audit(client, user.id, 'tournament.schedule', 'tournament', id, null, { matchId, scheduledAt: d.scheduledAt, stationIds: ids, minutes: d.minutes });
  });
  return getTournament(pool, id);
}
