import type { AuthUser } from '../../middleware/auth.js';
import { query } from '../../db/pool.js';
import type { StartStep } from './start.types.js';

/**
 * «С чего начать»: что сделать новому бизнесу, чтобы принять первые деньги. Что именно заводить — столы, услуги или товары, —
 * знает отрасль: она приносит свои шаги (src/modules.ts). Сделан ли шаг, видно по данным, отметок никто не ставит.
 */
interface StartRule extends Omit<StartStep, 'done'> {
  /** Условие в базе. Пишем его сами, снаружи в него ничего не попадает */
  done: string;
}
export interface StartPart {
  module: string;
  steps: StartRule[];
  /** Первые деньги приходят не через кассу сайта (ПК-клуб) — свой последний шаг */
  first?: StartRule;
}

const parts: StartPart[] = [];
export function registerStart(p: StartPart): void {
  if (parts.some((x) => x.module === p.module)) throw new Error(`Первые шаги модуля «${p.module}» уже подключены`);
  parts.push(p);
}

const CASHIER: StartRule = {
  key: 'cashier',
  title: 'Добавьте того, кто принимает деньги',
  hint: 'Владелец смотрит и управляет, а продаёт и ведёт кассу кассир или администратор — так видно, кто что сделал. Работаете одни? Заведите себе второй вход с ролью «Администратор».',
  to: '/staff',
  action: 'Добавить сотрудника',
  done: `EXISTS (SELECT 1 FROM users WHERE business_id = app_business_id() AND is_active AND role IN ('admin', 'operator'))`,
};
const FIRST: StartRule = {
  key: 'first',
  title: 'Примите первую оплату',
  hint: 'Выйдите и войдите под логином кассира: на пульте кнопка «Открыть смену», дальше — продажа. Деньги сразу появятся здесь.',
  done: 'EXISTS (SELECT 1 FROM payments)',
};

/** Шаги до первых денег. Деньги уже были — бизнес работает, и подсказки ему ни к чему: пусто */
export async function startSteps(user: AuthUser): Promise<StartStep[]> {
  const mine = parts.filter((p) => (user.modules as readonly string[]).includes(p.module));
  const rules = [...mine.flatMap((p) => p.steps), CASHIER, mine.find((p) => p.first)?.first ?? FIRST];
  const { rows } = await query<{ done: boolean[] }>(`SELECT ARRAY[${rules.map((r) => r.done).join(', ')}] AS done`);
  const { done } = rows[0];
  return done.at(-1) ? [] : rules.map((r, i) => ({ ...r, done: done[i] }));
}
