import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { type NormItem, referenceService } from '../api/referenceApi';
import type { CarClass } from '../lib/valuation';
import { NORM_KIND_LABELS, type NormColumn, type NormKind } from '../lib/works';

const MAX_RESULTS = 40;

const KIND_FILTERS: { value: NormKind | 'all'; label: string }[] = [
  { value: 'all', label: 'Все' },
  { value: 'removal', label: 'Снятие / замена' },
  { value: 'repair', label: 'Ремонт' },
  { value: 'geometry', label: 'Геометрия' },
  { value: 'paint', label: 'Окраска' },
  { value: 'polish', label: 'Полировка' },
];

const KIND_STYLES: Record<NormKind, string> = {
  removal: 'bg-sky-100 text-sky-800',
  repair: 'bg-amber-100 text-amber-800',
  geometry: 'bg-orange-100 text-orange-800',
  paint: 'bg-violet-100 text-violet-800',
  polish: 'bg-fuchsia-100 text-fuchsia-800',
};

/** Название работы из сборника: «Капот — ремонт №2». */
export const normTitle = (item: Pick<NormItem, 'part' | 'operation'>) =>
  item.operation
    ? `${item.part.replace(/\.$/, '')} — ${item.operation}`
    : item.part.replace(/\.$/, '');

/** Все слова запроса встречаются в названии (без учёта регистра). */
function matches(item: NormItem, words: string[]): boolean {
  const text =
    `${item.n} ${item.part} ${item.operation} ${item.group} ${item.title_uz ?? ''}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

export function useNorms(params: {
  model?: string;
  carClass?: CarClass;
  column?: NormColumn | null;
}) {
  return useQuery({
    queryKey: [
      'reference',
      'norms',
      params.model ?? '',
      params.carClass ?? '',
      params.column ?? '',
    ],
    queryFn: () => referenceService.getNorms(params),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * Поиск по сборнику норм «Узавтотеххизмат» 2013: эксперт вводит деталь
 * («капот», «дверь задняя»), видит операции с нормо-часами для колонки
 * модели и добавляет нужные в заключение.
 */
export function NormPicker({
  items,
  isLoading,
  onAdd,
}: {
  items: NormItem[];
  isLoading: boolean;
  onAdd: (item: NormItem) => void;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<NormKind | 'all'>('all');

  const hasQuery = query.trim().length > 0;
  const found = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    return items.filter((i) => (kind === 'all' || i.kind === kind) && matches(i, words));
  }, [items, kind, query]);

  return (
    <div className="border border-border bg-muted/40/40 rounded-lg p-4 space-y-3">
      <Input
        type="search"
        placeholder="Найти в сборнике норм: капот, дверь задняя, бампер…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Поиск по сборнику норм"
      />
      <div className="flex flex-wrap gap-2">
        {KIND_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setKind(f.value)}
            className={cn(
              'px-3 py-1 rounded-full text-xs border',
              kind === f.value
                ? 'bg-primary text-white border-primary'
                : 'bg-white text-foreground border-border',
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {isLoading && <p className="text-sm text-muted-foreground">Загрузка сборника норм…</p>}
      {!isLoading && hasQuery && found.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Ничего не найдено. Можно добавить работу вручную.
        </p>
      )}
      {found.length > 0 && (
        <ul className="divide-y divide-gray-200 bg-white rounded border border-border max-h-80 overflow-y-auto">
          {found.slice(0, MAX_RESULTS).map((item) => (
            <li key={item.n} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="text-muted-foreground w-10 shrink-0">п.{item.n}</span>
              <span className="flex-1">
                {normTitle(item)}
                {item.title_uz && (
                  <span className="block text-xs text-muted-foreground">{item.title_uz}</span>
                )}
              </span>
              <span className={cn('px-2 py-0.5 rounded text-xs shrink-0', KIND_STYLES[item.kind])}>
                {NORM_KIND_LABELS[item.kind]}
              </span>
              <span className="w-16 text-right font-medium shrink-0">{item.hours} н/ч</span>
              <Button type="button" size="sm" variant="outline" onClick={() => onAdd(item)}>
                Добавить
              </Button>
            </li>
          ))}
        </ul>
      )}
      {found.length > MAX_RESULTS && (
        <p className="text-xs text-muted-foreground">
          Показаны первые {MAX_RESULTS} из {found.length}. Уточните запрос.
        </p>
      )}
    </div>
  );
}
