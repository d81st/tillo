import { screens, type CashLine } from '../../shared/screens';
import type { Terms } from '../../shared/industry.terms';
import type { ModuleKey } from '../../shared/types';
import type { Channel } from './reports.types';

/**
 * Строки кассы (одни на отчёт, смену и сдачу смены) по порядку: строки модулей и строки ядра (продажи 30, предоплата 50). Строка с модулем видна при
 * включённом модуле, без него — только если сумма не ноль (старые данные). Общее для React (useCashLines) и Solid (createCashLines)
 */
export function cashLinesFor(hasModule: (m: ModuleKey) => boolean, t: Terms) {
  const core: CashLine[] = [
    { channel: 'bar', order: 30, module: 'bar', source: 'sale', label: t.salesLine, shiftLabel: t.sales },
    { channel: 'prepaid', order: 50, source: 'prepaid', label: 'Предоплата (номера, абонементы)' },
  ];
  const lines = [...screens().flatMap((s) => s.cashLines ?? []), ...core].sort((a, b) => a.order - b.order);
  const value = (ch: Channel, l: CashLine) => ch[l.channel] ?? 0;
  /** Строки, которые видны хотя бы в одном из каналов (наличные, карта) */
  const visible = (...chs: Channel[]) => lines.filter((l) => (l.module && hasModule(l.module)) || chs.some((ch) => value(ch, l) !== 0));
  return { lines, value, visible };
}

export type CashLinesApi = ReturnType<typeof cashLinesFor>;
