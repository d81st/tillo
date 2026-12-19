/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, Show } from 'solid-js';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Badge, Chips, ErrorState, SearchBox, Sheet, SheetActions, Skeleton } from '@/solid/shared/ui';
import type { NormItem, NormKind } from '../expertise.types';
import type { Draft } from './caseDraft';
import { rpc } from '@/shared/rpc';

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
 * Сборник норм времени «Узавтотеххизмат» (2013) для модели дела: колонка подбирается по модели и классу (аналог — для моделей,
 * которых в сборнике нет) или выбрана вручную. Выбранная норма добавляется строкой работы или окраски с нормо-часами из сборника.
 */
export default function NormPicker(props: { draft: Draft; onClose: () => void }) {
  const d = () => props.draft.details();
  const { setD } = props.draft;
  // Справочник не меняется — без тем; запрос повторяется, только если сменились модель, класс или колонка
  const source = createMemo(() => ({ model: props.draft.basics().carModel, carClass: d().carClass, column: d().normColumn }), undefined, {
    equals: (a, b) => a.model === b.model && a.carClass === b.carClass && a.column === b.column,
  });
  const q = createLiveQuery({
    source,
    fetch: (s) => rpc.expertise.norms({ model: s.model || undefined, carClass: s.carClass ?? undefined, column: s.column ?? undefined }),
    key: 'n',
  });
  const [search, setSearch] = createSignal('');
  const [kind, setKind] = createSignal<NormKind | 'all'>('all');
  const [limit, setLimit] = createSignal(PAGE);
  const found = createMemo(() => {
    const needle = search().trim().toLowerCase();
    const k = kind();
    return (q.data()?.items ?? []).filter((i) => (k === 'all' || i.kind === k) && (!needle || `${i.part} ${i.operation} ${i.titleUz}`.toLowerCase().includes(needle)));
  });
  const [added, setAdded] = createSignal<number[]>([]);

  const add = (it: NormItem) => {
    const title = it.operation ? `${it.part} — ${it.operation}` : it.part;
    if (it.kind === 'paint' || it.kind === 'polish') {
      const field = it.kind === 'paint' ? 'paintHours' : 'polishHours';
      const paint = d().paint;
      const at = paint.findIndex((p) => p.name === it.part && p[field] === null);
      setD('paint', at >= 0 ? paint.map((p, i) => (i === at ? { ...p, [field]: it.hours } : p)) : [...paint, { name: it.part, paintHours: null, polishHours: null, paintPrice: 0, polishPrice: 0, [field]: it.hours }]);
    } else {
      setD('works', [...d().works, { name: title, kind: it.kind, hours: it.hours, qty: 1, normN: it.n, price: 0 }]);
    }
    setAdded((a) => [...a, it.n]);
  };

  return (
    <Sheet title="Нормы времени" onClose={props.onClose} footer={<SheetActions onCancel={props.onClose} cancelText="Готово" />}>
      <Show when={!q.error()} fallback={<ErrorState message={q.error()} onRetry={q.refresh} />}>
        <Show when={q.data()} fallback={<Skeleton lines={6} />}>
          {(data) => (
            <Show
              when={data().column}
              fallback={<div class="text-[14px] text-muted-foreground">Модель не найдена в сборнике. Укажите класс автомобиля на вкладке «Оценка» или выберите колонку сборника вручную на вкладке «Работы».</div>}
            >
              <div class="text-[13px] text-muted-foreground">
                Колонка: <b class="text-foreground">{data().label}</b>
                {data().manual ? ' (выбрана вручную)' : data().byAnalog ? ' — аналог по классу автомобиля' : ' — по модели'}. {data().source}
              </div>
              <SearchBox
                value={search()}
                onInput={(e) => {
                  setSearch(e.currentTarget.value);
                  setLimit(PAGE);
                }}
                placeholder="Деталь или операция: капот, крыло, окраска…"
              />
              <Chips
                scroll
                value={kind()}
                onChange={(k) => {
                  setKind(k);
                  setLimit(PAGE);
                }}
                options={KINDS}
              />
              <div class="flex flex-col gap-1.5">
                <For each={found().slice(0, limit())}>
                  {(it) => (
                    <button type="button" class="flex min-h-12 items-center gap-2 rounded-md border border-border bg-surface-2 px-3 py-2 text-left hover:border-border-strong" onClick={() => add(it)}>
                      <span class="min-w-0 flex-1">
                        <span class="block font-semibold">{it.part}</span>
                        <small class="block text-muted-foreground">
                          {it.operation || '—'} · § {it.n}
                        </small>
                      </span>
                      <Badge tone="neutral">{KIND_LABEL[it.kind]}</Badge>
                      <b class="shrink-0 tabular-nums">{String(it.hours).replace('.', ',')} ч</b>
                      <Show when={added().includes(it.n)}>
                        <Badge tone="success">добавлено</Badge>
                      </Show>
                    </button>
                  )}
                </For>
                <Show when={found().length === 0}>
                  <div class="py-4 text-center text-muted-foreground">Ничего не найдено</div>
                </Show>
                <Show when={found().length > limit()}>
                  <button type="button" class="min-h-11 text-primary" onClick={() => setLimit(limit() + PAGE)}>
                    Показать ещё ({found().length - limit()})
                  </button>
                </Show>
              </div>
            </Show>
          )}
        </Show>
      </Show>
    </Sheet>
  );
}
