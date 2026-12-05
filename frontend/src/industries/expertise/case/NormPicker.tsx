import { useMemo, useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { Chips, ErrorState, SearchBox, Sheet, SheetActions, Skeleton } from '../../../shared/ui';
import { Badge } from '../../../shared/ui';
import * as expertiseApi from '../expertise.api';
import type { NormItem, NormKind } from '../expertise.types';
import type { Draft } from './useCaseDraft';

const KINDS: Array<{ value: NormKind | 'all'; label: string }> = [
  { value: 'all', label: 'Все' },
  { value: 'removal', label: 'Снятие, замена' },
  { value: 'repair', label: 'Ремонт' },
  { value: 'geometry', label: 'Геометрия' },
  { value: 'paint', label: 'Окраска' },
  { value: 'polish', label: 'Полировка' },
];
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.value, k.label])) as Record<string, string>;
const PAGE = 60;

/**
 * Сборник норм времени «Узавтотеххизмат» (2013) для модели дела: колонка подбирается по модели и классу (аналог — для моделей, которых
 * в сборнике нет) или выбрана вручную. Выбранная норма добавляется строкой работы или окраски с нормо-часами из сборника.
 */
export default function NormPicker({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const { details: d, basics, setD } = draft;
  const q = usePolling(() => expertiseApi.norms({ model: basics.carModel, carClass: d.carClass, column: d.normColumn }), 0, [basics.carModel, d.carClass, d.normColumn]);
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState<NormKind | 'all'>('all');
  const [limit, setLimit] = useState(PAGE);
  const data = q.data;
  const found = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (data?.items ?? []).filter((i) => (kind === 'all' || i.kind === kind) && (!needle || `${i.part} ${i.operation} ${i.titleUz}`.toLowerCase().includes(needle)));
  }, [data, search, kind]);
  const [added, setAdded] = useState<number[]>([]);

  const add = (it: NormItem) => {
    const title = it.operation ? `${it.part} — ${it.operation}` : it.part;
    if (it.kind === 'paint' || it.kind === 'polish') {
      const field = it.kind === 'paint' ? 'paintHours' : 'polishHours';
      const at = d.paint.findIndex((p) => p.name === it.part && p[field] === null);
      setD('paint', at >= 0 ? d.paint.map((p, i) => (i === at ? { ...p, [field]: it.hours } : p)) : [...d.paint, { name: it.part, paintHours: null, polishHours: null, paintPrice: 0, polishPrice: 0, [field]: it.hours }]);
    } else {
      setD('works', [...d.works, { name: title, kind: it.kind, hours: it.hours, qty: 1, normN: it.n, price: 0 }]);
    }
    setAdded((a) => [...a, it.n]);
  };

  return (
    <Sheet title="Нормы времени" onClose={onClose} footer={<SheetActions onCancel={onClose} cancelText="Готово" />}>
      {q.error ? (
        <ErrorState message={q.error} onRetry={q.refresh} />
      ) : !data ? (
        <Skeleton lines={6} />
      ) : !data.column ? (
        <div className="text-[14px] text-muted-foreground">Модель не найдена в сборнике. Укажите класс автомобиля на вкладке «Оценка» или выберите колонку сборника вручную на вкладке «Работы».</div>
      ) : (
        <>
          <div className="text-[13px] text-muted-foreground">
            Колонка: <b className="text-foreground">{data.label}</b>
            {data.manual ? ' (выбрана вручную)' : data.byAnalog ? ' — аналог по классу автомобиля' : ' — по модели'}. {data.source}
          </div>
          <SearchBox value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} placeholder="Деталь или операция: капот, крыло, окраска…" />
          <Chips scroll value={kind} onChange={(k) => { setKind(k); setLimit(PAGE); }} options={KINDS} />
          <div className="flex flex-col gap-1.5">
            {found.slice(0, limit).map((it) => (
              <button key={it.n} type="button" className="flex min-h-12 items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-left hover:border-border-strong" onClick={() => add(it)}>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{it.part}</span>
                  <small className="block text-muted-foreground">
                    {it.operation || '—'} · § {it.n}
                  </small>
                </span>
                <Badge tone="neutral">{KIND_LABEL[it.kind]}</Badge>
                <b className="shrink-0 tabular-nums">{String(it.hours).replace('.', ',')} ч</b>
                {added.includes(it.n) && <Badge tone="success">добавлено</Badge>}
              </button>
            ))}
            {found.length === 0 && <div className="py-4 text-center text-muted-foreground">Ничего не найдено</div>}
            {found.length > limit && (
              <button type="button" className="min-h-11 text-primary" onClick={() => setLimit(limit + PAGE)}>
                Показать ещё ({found.length - limit})
              </button>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}
