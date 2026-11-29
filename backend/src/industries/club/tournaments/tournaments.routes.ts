import { Router } from 'express';
import { requireModule } from '../../../core/lib/modules.js';
import { asyncHandler, parseBody, parseId } from '../../../middleware/errors.js';
import { authRequired, requirePerm } from '../../../middleware/auth.js';
import { cancelSchema, feeSchema, prizeSchema, resultSchema, scheduleSchema, startSchema, teamSchema, tournamentSchema, withdrawSchema } from './tournaments.schema.js';
import { addTeam, cancelTournament, createTournament, getTournament, listTournaments, payFee, payPrize, updateTeam, updateTournament, withdrawTeam } from './tournaments.service.js';
import { resetResult, saveResult, scheduleMatch, startTournament } from './tournaments.bracket.service.js';
import { pool } from '../../../db/pool.js';

/**
 * Турниры клуба: запись участников и взносы, сетка на вылет, результаты, призы.
 * Ведёт турнир тот, у кого право «Турниры»; деньги (взнос, возврат, приз) — сотрудник смены.
 */
export const tournamentsRouter = Router();
tournamentsRouter.use(authRequired, requireModule('stations'));

const view = requirePerm('tournaments.manage', 'session.start', 'session.close', 'reports.view');
const manage = requirePerm('tournaments.manage');

tournamentsRouter.get('/', view, asyncHandler(async (_req, res) => res.json(await listTournaments())));
tournamentsRouter.get('/:id(\\d+)', view, asyncHandler(async (req, res) => res.json(await getTournament(pool, parseId(req.params.id)))));

tournamentsRouter.post('/', manage, asyncHandler(async (req, res) => res.status(201).json(await createTournament(parseBody(tournamentSchema, req.body), req.user!))));
tournamentsRouter.put('/:id(\\d+)', manage, asyncHandler(async (req, res) => res.json(await updateTournament(parseId(req.params.id), parseBody(tournamentSchema, req.body), req.user!))));
tournamentsRouter.post('/:id(\\d+)/cancel', manage, asyncHandler(async (req, res) => res.json(await cancelTournament(parseId(req.params.id), parseBody(cancelSchema, req.body), req.user!))));

tournamentsRouter.post('/:id(\\d+)/teams', manage, asyncHandler(async (req, res) => res.status(201).json(await addTeam(parseId(req.params.id), parseBody(teamSchema, req.body), req.user!))));
tournamentsRouter.put(
  '/:id(\\d+)/teams/:teamId(\\d+)',
  manage,
  asyncHandler(async (req, res) => res.json(await updateTeam(parseId(req.params.id), parseId(req.params.teamId), parseBody(teamSchema, req.body), req.user!))),
);
tournamentsRouter.post(
  '/:id(\\d+)/teams/:teamId(\\d+)/withdraw',
  manage,
  asyncHandler(async (req, res) => res.json(await withdrawTeam(parseId(req.params.id), parseId(req.params.teamId), parseBody(withdrawSchema, req.body), req.user!))),
);
tournamentsRouter.post(
  '/:id(\\d+)/teams/:teamId(\\d+)/fee',
  requirePerm('session.close'),
  asyncHandler(async (req, res) => res.json(await payFee(parseId(req.params.id), parseId(req.params.teamId), parseBody(feeSchema, req.body), req.user!))),
);

tournamentsRouter.post('/:id(\\d+)/start', manage, asyncHandler(async (req, res) => res.json(await startTournament(parseId(req.params.id), parseBody(startSchema, req.body ?? {}), req.user!))));
tournamentsRouter.put(
  '/:id(\\d+)/matches/:matchId(\\d+)',
  manage,
  asyncHandler(async (req, res) => res.json(await saveResult(parseId(req.params.id), parseId(req.params.matchId), parseBody(resultSchema, req.body), req.user!))),
);
tournamentsRouter.post(
  '/:id(\\d+)/matches/:matchId(\\d+)/reset',
  manage,
  asyncHandler(async (req, res) => res.json(await resetResult(parseId(req.params.id), parseId(req.params.matchId), req.user!))),
);
tournamentsRouter.put(
  '/:id(\\d+)/matches/:matchId(\\d+)/schedule',
  manage,
  asyncHandler(async (req, res) => res.json(await scheduleMatch(parseId(req.params.id), parseId(req.params.matchId), parseBody(scheduleSchema, req.body), req.user!))),
);
tournamentsRouter.post('/:id(\\d+)/prizes', manage, asyncHandler(async (req, res) => res.status(201).json(await payPrize(parseId(req.params.id), parseBody(prizeSchema, req.body), req.user!))));
