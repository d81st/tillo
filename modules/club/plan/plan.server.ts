import { fn } from '@hub/kit';
import { planSchema } from './plan.schema.js';
import { getPlan, savePlan } from './plan.service.js';

/**
 * Серверные функции плана зала (учебник, глава 14): этажи, комнаты, предметы и место каждой точки.
 * Видят все, у кого включены «Точки»; меняет тот, кто управляет точками. План сохраняется целиком одним вызовом —
 * редактор не оставит полусохранённый этаж.
 */
const plan = fn.meta({ module: 'stations', live: ['plan'] });

export const planFns = {
  /** План зала: этажи и где стоит каждая точка */
  get: plan.route({ method: 'GET' }).handler(() => getPlan()),
  /** Сохранить план зала целиком */
  save: plan
    .meta({ perms: ['stations.manage'], invalid: 'Неверный план' })
    .input(planSchema)
    .handler(({ input, context }) => savePlan(input, context.user.id)),
};
