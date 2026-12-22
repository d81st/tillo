import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { superadminOnly } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { createDemo, listDemos, listScenarios, removeDemo } from './demo.service.js';

const sa = fn.meta({ guard: superadminOnly, live: ['platform'] });
const read = sa.route({ method: 'GET' });

/** Демо-бизнесы для переговоров (rpc.platform.demo.*) — только администратору системы */
export const demoFns = {
  /** Какие демо можно создать (сценарии отраслей) */
  scenarios: read.input(z.object({}).optional()).handler(() => listScenarios()),
  /** Созданные демо и ход наполнения */
  list: read.input(z.object({}).optional()).handler(async () => isoDates(await listDemos())),
  /** Создать: логин и пароль владельца показываются один раз, данные наполняются в фоне */
  create: sa
    // days — для проверок: на показ всегда месяц
    .input(z.object({ kind: z.string().max(40), days: z.number().int().min(1).max(30).optional() }))
    .handler(({ input, context }) => createDemo(input.kind, context.user.id, input.days)),
  /** Удалить демо целиком (настоящий бизнес так не удалить) */
  remove: sa.input(z.object({ id: z.number().int().positive() })).handler(async ({ input, context }) => {
    await removeDemo(input.id, context.user.id);
    return { ok: true };
  }),
};
