import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../../http/native.js';
import { parseBody, parseId } from '../../../middleware/errors.js';
import { cancelSchema, feeSchema, prizeSchema, resultSchema, scheduleSchema, startSchema, teamSchema, tournamentSchema, withdrawSchema } from './tournaments.schema.js';
import { addTeam, cancelTournament, createTournament, getTournament, listTournaments, payFee, payPrize, updateTeam, updateTournament, withdrawTeam } from './tournaments.service.js';
import { resetResult, saveResult, scheduleMatch, startTournament } from './tournaments.bracket.service.js';
import { pool } from '../../../db/pool.js';

const p = (req: FastifyRequest, name: string) => parseId((req.params as Record<string, string>)[name]);

/**
 * Турниры клуба: запись участников и взносы, сетка на вылет, результаты, призы.
 * Ведёт турнир тот, у кого право «Турниры»; деньги (взнос, возврат, приз) — сотрудник смены. Родные маршруты Fastify.
 */
export const tournamentsRoutes: NativeRoutes = (r) => {
  const st = { module: 'stations' } as const;
  const view = { ...st, perms: ['tournaments.manage' as const, 'session.start' as const, 'session.close' as const, 'reports.view' as const] };
  const manage = { ...st, perms: ['tournaments.manage' as const] };
  const created = <T>(reply: { code: (n: number) => unknown }, v: Promise<T>) => (reply.code(201), v);

  r.get('/', view, async () => listTournaments());
  r.get('/:id(^\\d+$)', view, async (req) => getTournament(pool, p(req, 'id')));
  r.post('/', manage, async (req, reply) => created(reply, createTournament(parseBody(tournamentSchema, req.body), req.user!)));
  r.put('/:id(^\\d+$)', manage, async (req) => updateTournament(p(req, 'id'), parseBody(tournamentSchema, req.body), req.user!));
  r.post('/:id(^\\d+$)/cancel', manage, async (req) => cancelTournament(p(req, 'id'), parseBody(cancelSchema, req.body), req.user!));
  r.post('/:id(^\\d+$)/teams', manage, async (req, reply) => created(reply, addTeam(p(req, 'id'), parseBody(teamSchema, req.body), req.user!)));
  r.put('/:id(^\\d+$)/teams/:teamId(^\\d+$)', manage, async (req) => updateTeam(p(req, 'id'), p(req, 'teamId'), parseBody(teamSchema, req.body), req.user!));
  r.post('/:id(^\\d+$)/teams/:teamId(^\\d+$)/withdraw', manage, async (req) =>
    withdrawTeam(p(req, 'id'), p(req, 'teamId'), parseBody(withdrawSchema, req.body), req.user!),
  );
  r.post('/:id(^\\d+$)/teams/:teamId(^\\d+$)/fee', { ...st, perms: ['session.close'] }, async (req) =>
    payFee(p(req, 'id'), p(req, 'teamId'), parseBody(feeSchema, req.body), req.user!),
  );
  r.post('/:id(^\\d+$)/start', manage, async (req) => startTournament(p(req, 'id'), parseBody(startSchema, req.body), req.user!));
  r.put('/:id(^\\d+$)/matches/:matchId(^\\d+$)', manage, async (req) => saveResult(p(req, 'id'), p(req, 'matchId'), parseBody(resultSchema, req.body), req.user!));
  r.post('/:id(^\\d+$)/matches/:matchId(^\\d+$)/reset', manage, async (req) => resetResult(p(req, 'id'), p(req, 'matchId'), req.user!));
  r.put('/:id(^\\d+$)/matches/:matchId(^\\d+$)/schedule', manage, async (req) =>
    scheduleMatch(p(req, 'id'), p(req, 'matchId'), parseBody(scheduleSchema, req.body), req.user!),
  );
  r.post('/:id(^\\d+$)/prizes', manage, async (req, reply) => created(reply, payPrize(p(req, 'id'), parseBody(prizeSchema, req.body), req.user!)));
};
