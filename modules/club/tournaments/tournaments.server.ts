import { fn, pool } from '@hub/kit';
import {
  cancelTournamentSchema, matchIdSchema, payFeeSchema, payPrizeSchema, saveResultSchema, saveTeamSchema, saveTournamentSchema,
  scheduleMatchSchema, startTournamentSchema, tournamentIdSchema, withdrawTeamSchema,
} from './tournaments.schema.js';
import { addTeam, cancelTournament, createTournament, getTournament, listTournaments, payFee, payPrize, updateTeam, updateTournament, withdrawTeam } from './tournaments.service.js';
import { resetResult, saveResult, scheduleMatch, startTournament } from './tournaments.bracket.service.js';

/**
 * Серверные функции турниров (учебник, глава 14): запись участников и взносы, сетка на вылет, результаты, призы.
 * Ведёт турнир тот, у кого право «Турниры»; взнос принимает сотрудник смены. Изменения возвращают турнир целиком —
 * экран просто перерисовывается.
 */
const tournaments = fn.meta({ module: 'stations', live: ['tournaments'] });
const view = tournaments.meta({ perms: ['tournaments.manage', 'session.start', 'session.close', 'reports.view'] });
const manage = tournaments.meta({ perms: ['tournaments.manage'] });

export const tournamentsFns = {
  /** Идущие сверху, потом прошедшие */
  list: view.route({ method: 'GET' }).handler(() => listTournaments()),
  /** Турнир с участниками, сеткой и призами */
  get: view.route({ method: 'GET' }).input(tournamentIdSchema).handler(({ input }) => getTournament(pool, input.id)),
  /** Создать турнир (без id) или изменить */
  save: manage
    .input(saveTournamentSchema)
    .handler(({ input: { id, ...t }, context }) => (id ? updateTournament(id, t, context.user) : createTournament(t, context.user))),
  /** Отменить турнир */
  cancel: manage.input(cancelTournamentSchema).handler(({ input: { id, ...d }, context }) => cancelTournament(id, d, context.user)),
  /** Записать команду или изменить её */
  saveTeam: manage
    .input(saveTeamSchema)
    .handler(({ input: { id, teamId, ...d }, context }) => (teamId ? updateTeam(id, teamId, d, context.user) : addTeam(id, d, context.user))),
  /** Снять команду с турнира */
  withdraw: manage.input(withdrawTeamSchema).handler(({ input: { id, teamId, ...d }, context }) => withdrawTeam(id, teamId, d, context.user)),
  /** Взнос принимает сотрудник смены (деньги — в кассу) */
  payFee: tournaments.meta({ perms: ['session.close'] }).input(payFeeSchema).handler(({ input: { id, teamId, ...d }, context }) => payFee(id, teamId, d, context.user)),
  /** Закрыть запись и построить сетку */
  start: manage.input(startTournamentSchema).handler(({ input: { id, ...d }, context }) => startTournament(id, d, context.user)),
  /** Записать счёт матча */
  saveResult: manage.input(saveResultSchema).handler(({ input: { id, matchId, ...d }, context }) => saveResult(id, matchId, d, context.user)),
  /** Стереть счёт матча */
  resetResult: manage.input(matchIdSchema).handler(({ input, context }) => resetResult(input.id, input.matchId, context.user)),
  /** Назначить матчу время и точку */
  schedule: manage.input(scheduleMatchSchema).handler(({ input: { id, matchId, ...d }, context }) => scheduleMatch(id, matchId, d, context.user)),
  /** Выдать приз из кассы */
  payPrize: manage.input(payPrizeSchema).handler(({ input: { id, ...d }, context }) => payPrize(id, d, context.user)),
};
