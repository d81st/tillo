import { z } from 'zod';
import { customerRefSchema, settlementSchema } from '@hub/kit';

/** Турнир: игра, формат, взнос и призы. Формат и взнос меняются только до старта сетки */
export const tournamentSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название').max(80, 'Название — до 80 символов'),
  game: z.string().trim().max(40, 'Игра — до 40 символов').optional().default(''),
  teamSize: z.number().int().min(1, 'Игроков в команде — от 1').max(10, 'Игроков в команде — до 10').optional().default(1),
  maxTeams: z.number().int().min(2, 'Участников — от 2').max(128, 'Участников — до 128').nullable().optional().default(null),
  entryFee: z.number().int().min(0, 'Взнос не может быть отрицательным').max(100_000_000).optional().default(0),
  prizeFund: z.number().int().min(0, 'Призовой фонд не может быть отрицательным').max(1_000_000_000).optional().default(0),
  prizes: z.string().trim().max(300, 'Призы — до 300 символов').optional().default(''),
  rules: z.string().trim().max(1000, 'Правила — до 1000 символов').optional().default(''),
  startsAt: z.string().datetime({ offset: true, message: 'Укажите дату и время начала' }),
});

/** Оплата взноса: сразу деньгами (без долга) — наличными, картой или частями */
export const feeSchema = z.object({
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
});

/** Участник: команда или игрок. Капитан — клиент из справочника (необязательно) */
export const teamSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название команды или имя игрока').max(60, 'Название — до 60 символов'),
  customer: customerRefSchema.optional(),
  players: z.array(z.string().trim().min(1).max(40, 'Ник — до 40 символов')).max(10, 'Игроков — до 10').optional().default([]),
  /** Принять взнос сразу при записи */
  fee: feeSchema.optional(),
});

export const withdrawSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
  /** Вернуть внесённый взнос из кассы */
  refund: z.boolean().optional().default(true),
  refundMethod: z.enum(['cash', 'card']).optional().default('cash'),
});

export const startSchema = z.object({
  /** Перемешать участников (жеребьёвка); иначе — в порядке записи */
  shuffle: z.boolean().optional().default(true),
});

export const resultSchema = z
  .object({
    score1: z.number().int().min(0).max(999),
    score2: z.number().int().min(0).max(999),
    /** Победитель при ничьей по счёту (например, решила дополнительная карта) */
    winnerId: z.number().int().positive().optional(),
    mvp: z.string().trim().max(60, 'MVP — до 60 символов').optional().default(''),
    note: z.string().trim().max(300, 'Заметка — до 300 символов').optional().default(''),
  });

export const scheduleSchema = z.object({
  scheduledAt: z.string().datetime({ offset: true, message: 'Укажите дату и время матча' }).nullable(),
  stationIds: z.array(z.number().int().positive()).max(20).optional().default([]),
  /** Сколько минут точки заняты бронью. Без времени не используется */
  minutes: z.number().int().min(15, 'Матч — от 15 минут').max(720, 'Матч — не дольше 12 часов').optional().default(60),
});

export const prizeSchema = z.object({
  teamId: z.number().int().positive(),
  amount: z.number().int().min(1, 'Сумма — больше нуля').max(1_000_000_000),
  method: z.enum(['cash', 'card']),
  note: z.string().trim().max(200).optional().default(''),
});

export const cancelSchema = z.object({
  reason: z.string().trim().min(2, 'Укажите причину').max(200),
  refundMethod: z.enum(['cash', 'card']).optional().default('cash'),
});

const id = z.number().int().positive();
export const tournamentIdSchema = z.object({ id });
/** Создать (без id) или изменить турнир */
export const saveTournamentSchema = tournamentSchema.extend({ id: id.optional() });
export const cancelTournamentSchema = cancelSchema.extend({ id });
/** Записать участника (без teamId; сразу со взносом, если передан fee) или изменить */
export const saveTeamSchema = teamSchema.extend({ id, teamId: id.optional() });
export const withdrawTeamSchema = withdrawSchema.extend({ id, teamId: id });
export const payFeeSchema = feeSchema.extend({ id, teamId: id });
export const startTournamentSchema = startSchema.extend({ id });
export const saveResultSchema = resultSchema.extend({ id, matchId: id });
export const matchIdSchema = z.object({ id, matchId: id });
export const scheduleMatchSchema = scheduleSchema.extend({ id, matchId: id });
export const payPrizeSchema = prizeSchema.extend({ id });
