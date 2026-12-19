/**
 * Сборник норм времени «Узавтотеххизмат» (2013) и его узбекский перевод. Только сервер: файлы большие (полмегабайта),
 * читаются при первом обращении и дальше лежат в памяти. На экран не попадают (его `index.ts` этот файл не подключает) —
 * экран получает нужные нормы запросом.
 */
import type { Norm, NormsBook, NormsUz } from './valuation.types.js';

let book: Promise<NormsBook> | null = null;
let uz: Promise<NormsUz> | null = null;

export const normsBook = (): Promise<NormsBook> => (book ??= import('./data/norms-2013.json', { with: { type: 'json' } }).then((m) => m.default as unknown as NormsBook));
const normsUz = (): Promise<NormsUz> => (uz ??= import('./data/norms-uz.json', { with: { type: 'json' } }).then((m) => m.default as unknown as NormsUz));

const withoutDot = (s: string) => s.replace(/\.$/, '');

/**
 * Заголовок работы по-узбекски для документа: «Деталь — операция»; для норм с разорванным при распознавании текстом —
 * готовый заголовок по номеру. Без перевода — русский заголовок.
 */
export async function normTitleUz(norm: Pick<Norm, 'n' | 'part' | 'operation'>): Promise<string> {
  const t = await normsUz();
  const fixed = t.titles[String(norm.n)];
  if (fixed) return fixed;
  const part = withoutDot(t.parts[norm.part] ?? norm.part);
  if (!norm.operation) return part;
  return `${part} — ${t.operations[norm.operation] ?? norm.operation}`;
}
