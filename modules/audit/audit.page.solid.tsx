import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDateTime, formatTime, isoDate } from '@/shared/format';
import { screens } from '@/shared/screens';
import type { ModuleKey } from '@/shared/types';
import { useAuth } from '@/solid/shared/auth';
import DataTable from '@/solid/shared/DataTable.solid';
import { createDebounced, createLiveQuery, createMediaQuery } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { usePageRefresh } from '@/solid/shared/summary';
import { Busy, Button, Chips, EmptyState, ErrorState, SearchBox, Sheet, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSub, itemTitle, kvGrid } from '@/solid/shared/ui';
import { rpc } from '@/shared/rpc';
import { actionLabel, dayLabel, json, kindOf, PAGE, TONE } from './audit.labels.solid';
import type { AuditEntry as AuditRow } from './audit.types';

/** Было → стало: значения рядом, чтобы видно было, что изменилось */
function Changes(props: { r: AuditRow }) {
  return (
    <Show when={props.r.oldValue != null || props.r.newValue != null} fallback={<div class="text-muted-foreground">Без подробностей.</div>}>
      <div class="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3">
        <Show when={props.r.oldValue != null}>
          <div>
            <b class="mb-1 block text-[13px] text-muted-foreground">Было</b>
            <pre class={`${json} m-0 max-h-[280px] overflow-auto`}>{JSON.stringify(props.r.oldValue, null, 2)}</pre>
          </div>
        </Show>
        <Show when={props.r.newValue != null}>
          <div>
            <b class="mb-1 block text-[13px] text-muted-foreground">Стало</b>
            <pre class={`${json} m-0 max-h-[280px] overflow-auto`}>{JSON.stringify(props.r.newValue, null, 2)}</pre>
          </div>
        </Show>
      </div>
    </Show>
  );
}

/** Журнал аудита: кто, что и когда изменил; на компьютере — таблица по дням, на телефоне — карточки и окно записи */
export default function AuditPage() {
  const { hasModule } = useAuth();
  const [entity, setEntity] = createSignal('');
  const [q, setQ] = createSignal('');
  const [limit, setLimit] = createSignal(PAGE);
  const [open, setOpen] = createSignal<AuditRow | null>(null);
  const dq = createDebounced(q, 300);
  // Новые записи журнала появляются сами: сервер сообщает о них (тема audit), строки на экране не пересоздаются
  const data = createLiveQuery({
    source: () => [entity(), dq(), limit()] as const,
    fetch: ([e, search, l]) => rpc.audit.list({ limit: l, entity: e || undefined, q: search.trim() || undefined }),
    topics: ['audit'],
  });
  usePageRefresh(data.refresh);
  const rows = () => data.data()?.rows ?? [];
  const desktop = createMediaQuery('(min-width: 1024px)');
  const days = createMemo(() => [...new Set(rows().map((r) => isoDate(new Date(r.createdAt))))]);
  // Записи ядра и модулей (сессии, точки, брони) — по порядку
  const filters = createMemo(() => [
    { value: '', label: 'Всё' },
    ...[
      { value: 'sale', label: 'Продажи', order: 20 },
      { value: 'shift', label: 'Смены', order: 30 },
      { value: 'user', label: 'Сотрудники', order: 40 },
      { value: 'customer', label: 'Долги', order: 50 },
      { value: 'expense', label: 'Расходы', order: 60 },
      { value: 'product', label: 'Товары', order: 90 },
      ...screens().flatMap((x) => (hasModule(x.module as ModuleKey) ? (x.audit?.filters ?? []) : [])),
    ]
      .sort((a, b) => a.order - b.order)
      .map(({ value, label }) => ({ value, label })),
  ]);

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={data.refresh} />
      <div class="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <Chips
          scroll
          class="lg:m-0 lg:min-w-0 lg:flex-1 lg:flex-nowrap lg:overflow-x-auto lg:py-0.5 lg:[scrollbar-width:none] lg:[mask-image:linear-gradient(90deg,#000_calc(100%-32px),transparent)] lg:[&>*]:flex-none"
          options={filters()}
          value={entity()}
          onChange={(v) => {
            setEntity(v);
            setLimit(PAGE);
          }}
        />
        <SearchBox class="lg:m-0 lg:flex-[0_0_300px]" type="search" value={q()} placeholder="Поиск по действию или причине" onInput={(e) => setQ(e.currentTarget.value)} />
      </div>
      <Show when={data.error()}>
        <div class="mt-3">
          <ErrorState message={data.error()} onRetry={data.refresh} />
        </div>
      </Show>
      <Busy on={data.changing()}>
        <div class={cn(cardList, 'mt-3')}>
          <Show
            when={!(data.loading() && !data.data())}
            fallback={<Skeleton lines={6} />}
          >
            <Show when={rows().length > 0} fallback={<EmptyState icon="shield" title="Записей нет" />}>
              <Show
                when={desktop()}
                fallback={
                  <For each={rows()}>
                    {(r) => (
                      <button type="button" {...cardItem({ button: true })} onClick={() => setOpen(r)}>
                        <div class={itemMain}>
                          <div class={itemTitle}>{actionLabel(r.action)}</div>
                          <div class={itemSub}>
                            {formatDateTime(r.createdAt)} · {r.user ?? 'система'}
                            {r.entityId ? ` · ${kindOf(r.entity).label.toLowerCase()} №${r.entityId}` : ''}
                          </div>
                          <Show when={r.note}>
                            <div class={itemSub}>«{r.note}»</div>
                          </Show>
                        </div>
                        <Icon name="chevronRight" size={20} />
                      </button>
                    )}
                  </For>
                }
              >
                <For each={days()}>
                  {(day) => (
                    <section class="mb-[14px] flex flex-col gap-2">
                      <div class="text-[12.5px] font-extrabold uppercase tracking-[0.05em] text-muted-foreground">{dayLabel(day)}</div>
                      <DataTable
                        rows={rows().filter((r) => isoDate(new Date(r.createdAt)) === day)}
                        rowKey={(r) => r.id}
                        caption={`Журнал за ${dayLabel(day)}`}
                        expand={(r) => <Changes r={r} />}
                        columns={[
                          { key: 't', title: 'Время', width: '76px', render: (r) => <span class="text-muted-foreground tabular-nums">{formatTime(r.createdAt)}</span> },
                          {
                            key: 'a',
                            title: 'Действие',
                            render: (r) => {
                              const k = kindOf(r.entity);
                              return (
                                <span class="inline-flex min-w-0 items-center gap-2.5 [&_b]:font-bold">
                                  <span class={`grid size-7 flex-none place-items-center rounded-[8px] ${TONE[k.tone] ?? TONE.muted}`} aria-hidden="true">
                                    <Icon name={k.icon} size={16} />
                                  </span>
                                  <b>{actionLabel(r.action)}</b>
                                </span>
                              );
                            },
                          },
                          { key: 'u', title: 'Кто', width: '18%', render: (r) => r.user ?? <span class="text-faint">система</span> },
                          {
                            key: 'o',
                            title: 'Объект',
                            width: '15%',
                            render: (r) => (
                              <span class="text-muted-foreground">
                                {kindOf(r.entity).label}
                                {r.entityId ? ` #${r.entityId}` : ''}
                              </span>
                            ),
                          },
                          {
                            key: 'n',
                            title: 'Причина',
                            width: '26%',
                            render: (r) => (r.note ? <span class="line-clamp-2 text-[13px] text-muted-foreground">«{r.note}»</span> : <span class="text-faint">—</span>),
                          },
                        ]}
                      />
                    </section>
                  )}
                </For>
              </Show>
            </Show>
          </Show>
          <Show when={data.data() && rows().length < data.data()!.total}>
            <Button tone="secondary" block onClick={() => setLimit(limit() + PAGE)}>
              Показать ещё
            </Button>
          </Show>
        </div>
      </Busy>
      <Show when={open()}>
        {(r) => (
          <Sheet title={actionLabel(r().action)} onClose={() => setOpen(null)}>
            <dl class={kvGrid}>
              <dt>Когда</dt>
              <dd>{formatDateTime(r().createdAt)}</dd>
              <dt>Кто</dt>
              <dd>{r().user ?? 'система'}</dd>
              <dt>Объект</dt>
              <dd>
                {kindOf(r().entity).label}
                {r().entityId ? ` №${r().entityId}` : ''}
              </dd>
              <Show when={r().note}>
                <dt>Причина</dt>
                <dd>{r().note}</dd>
              </Show>
            </dl>
            <Show when={r().oldValue != null}>
              <b>Было</b>
              <pre class={json}>{JSON.stringify(r().oldValue, null, 2)}</pre>
            </Show>
            <Show when={r().newValue != null}>
              <b>Стало</b>
              <pre class={json}>{JSON.stringify(r().newValue, null, 2)}</pre>
            </Show>
          </Sheet>
        )}
      </Show>
    </div>
  );
}
