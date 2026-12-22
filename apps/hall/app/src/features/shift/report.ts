import { clock, dayClock, duration, num, signed } from '../../shared/format';
import type { ShiftReport } from '../../shared/types';

/** Строки X- и Z-отчёта — одни на экран и на бумагу, для обоих экранов кассы */
export interface ReportRow {
  /** title — заголовок по центру; head — раздел; strong — итог; sub — подробность мельче; rule — черта; text — строка во всю ширину */
  kind: 'title' | 'center' | 'head' | 'line' | 'sub' | 'strong' | 'rule' | 'text';
  left: string;
  right?: string;
}

type ByMethod = ShiftReport['sales']['time'];

const METHODS: Array<[keyof ByMethod, string]> = [
  ['cash', 'наличными'],
  ['card', 'картой'],
  ['other', 'онлайн'],
];
const total = (m: ByMethod) => m.cash + m.card + m.other;

export const reportTitle = (r: ShiftReport): string => (r.kind === 'X' ? 'X-отчёт' : `Z-отчёт № ${r.shift.id}`);

export function reportRows(r: ShiftReport): ReportRow[] {
  const s = r.shift;
  const rows: ReportRow[] = [];
  const add = (kind: ReportRow['kind'], left = '', right?: string) => rows.push({ kind, left, right });
  const line = (left: string, n: number) => add('line', left, num(n));
  /** Сумма и под ней — по способам оплаты */
  const split = (left: string, m: ByMethod, minus = false) => {
    if (!total(m)) return;
    line(left, minus ? -total(m) : total(m));
    for (const [k, name] of METHODS) if (m[k]) add('sub', name, num(minus ? -m[k] : m[k]));
  };

  add('title', r.club);
  add('title', reportTitle(r));
  add('center', r.kind === 'X' ? `Промежуточный, смена № ${s.id} открыта` : 'Итог сданной смены');
  add('rule');
  add('line', 'Открыта', dayClock(s.openedAt));
  add('sub', s.openedBy);
  if (s.closedAt !== null) {
    add('line', 'Сдана', dayClock(s.closedAt));
    add('sub', s.closedBy ?? '');
  }

  add('rule');
  add('head', 'Продажи');
  split('Время', r.sales.time);
  split('Бар', r.sales.bar);
  split('Пополнения баланса', r.sales.balance);
  if (r.refundCount > 0) {
    add('head', `Возвраты (${r.refundCount})`);
    split('За несыгранное время', r.refunds.time, true);
    split('Бар', r.refunds.bar, true);
    split('Остаток баланса', r.refunds.balance, true);
  }
  add('strong', 'ВЫРУЧКА', num(s.cash.net + s.card.net + s.other.net));
  for (const [k, name] of METHODS) if (s[k].sales || s[k].refunds) add('sub', name, num(s[k].net));

  add('rule');
  add('head', 'Наличные в кассе');
  line('На начало', s.cashStart);
  line('Продажи минус возвраты', s.cash.net);
  for (const c of s.collections) add('line', `Забрали ${clock(c.at)}, ${c.operator}`, num(-c.amount));
  add('strong', 'ДОЛЖНО БЫТЬ', num(s.cashExpected));
  if (s.cashCounted !== null) {
    line('Пересчитано', s.cashCounted);
    add('strong', 'РАСХОЖДЕНИЕ', s.discrepancy ? signed(s.discrepancy) : 'нет');
  }

  if (r.operators.length > 1) {
    add('rule');
    add('head', 'Кто принял');
    for (const o of r.operators) line(o.name || 'без имени', o.net);
  }

  add('rule');
  add('head', 'Для справки');
  add('line', 'Сессий', String(s.sessionsStarted));
  if (s.bar?.count) add('line', 'Чеков бара', String(s.bar.count));
  if (r.topupCount) add('line', 'Пополнений', String(r.topupCount));
  if (s.fromBalance) line('Оплачено с баланса', s.fromBalance);
  if (s.bonuses) line('Начислено бонусов', s.bonuses);
  if (r.freeMinutes) add('line', 'Время бесплатно', duration(r.freeMinutes));
  if (r.fineMinutes) add('line', 'Штрафы временем', duration(r.fineMinutes));
  line('Выручка всех смен', r.grandTotal);
  if (s.note) add('text', `Заметка: ${s.note}`);

  add('rule');
  if (r.kind === 'Z') {
    add('text', 'Сдал ____________________');
    add('text', 'Принял __________________');
  }
  add('center', `Напечатан ${dayClock(r.at)}, ${r.by}`);
  add('center', 'Суммы в сумах. Не фискальный чек');
  return rows;
}
