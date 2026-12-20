import { rpc } from '@/shared/rpc';
import type { Report } from './reports.types';

type Period = Parameters<typeof rpc.reports.full>[0];
type Details = Parameters<typeof rpc.reports.details>[0];

/**
 * Период отчёта экран держит строкой (`from=…&to=…`, `shift=current` — она же ключ запроса и адрес выгрузки), а «адрес
 * строки» для раскрытия (`kind=payments&method=cash`) присылает сам сервер в строках отчёта. Во вход функции — полями.
 */
export function periodInput(query: string): Period {
  return Object.fromEntries(new URLSearchParams(query)) as Period;
}
export function detailsInput(query: string, details: string): Details {
  return Object.fromEntries(new URLSearchParams(`${query}&${details}`)) as Details;
}

/**
 * Отчёт за период. Поля частей отраслей (срезы по точкам, брони, скидки по причинам) сервер собирает по реестру модулей —
 * в его типе это «что угодно»; описывает их экран (`PartFields` в reports.types.ts и типы модулей), поэтому тип — отсюда.
 */
export const loadReport = <T = Report>(input: Period) => rpc.reports.full(input) as Promise<T>;
