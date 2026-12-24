import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatPhone, formatUZS, plural } from '../../shared/format';
import { TrustBadge } from '../debts/components/TrustBadge.solid';
import DataTable, { type Column } from '../../solid/shared/DataTable.solid';
import { useAuth } from '../../solid/shared/auth';
import { createDebounced, createLiveQuery, createMediaQuery } from '../../solid/shared/hooks';
import { useLocation, useNavigate } from '../../solid/shared/router';
import { usePageRefresh } from '../../solid/shared/summary';
import { Avatar, AvatarFallback } from '../../solid/components/ui/parts.solid';
import { Busy, Badge, Button, EmptyState, ErrorState, SearchBox, Skeleton, Toolbar, cardItem, cardList, cardListCols, hideNarrow, itemMain, itemSide, itemSub, itemTitle } from '../../solid/shared/ui';
import CustomerCard from './components/CustomerCard.solid';
import CustomerEditSheet from './components/CustomerEditSheet.solid';
import { createCustomerModules } from './customers.modules.solid';
import type { Customer } from './customers.types';
import { rpc } from '@/shared/rpc';
import { customersList } from './customers.data';

/**
 * Клиенты: поиск, список (на компьютере — таблица), карточка рядом со списком. Живые данные (темы customers и debts):
 * клиент, заведённый при оплате или записи, и долг с кассы появляются в списке сразу; раньше список не обновлялся сам.
 */
export default function CustomersPage() {
  const { canAny, hasModule } = useAuth();
  // Колонки и значки модулей: визиты клуба, скидка по умолчанию
  const mods = createCustomerModules();
  const withDiscount = () => mods().some((m) => m.discount);
  const withDebts = () => hasModule('debts');
  const [q, setQ] = createSignal('');
  const dq = createDebounced(q, 300);
  const data = createLiveQuery({ ...customersList, source: dq });
  const [creating, setCreating] = createSignal(false);
  const [card, setCard] = createSignal<number | null>(null);
  // Из быстрого поиска: /customers?open=ID — сразу открыть карточку
  const location = useLocation();
  const navigate = useNavigate();
  createEffect(
    on(
      () => location().search,
      (search) => {
        const id = Number(new URLSearchParams(search).get('open'));
        if (Number.isInteger(id) && id > 0) {
          setCard(id);
          navigate(location().pathname, { replace: true });
        }
      },
    ),
  );
  usePageRefresh(() => data.refresh());
  const canEdit = () => canAny('session.start', 'debts.manage', 'settings.manage');
  const desktop = createMediaQuery('(min-width: 1024px)');
  const rows = () => data.data() ?? [];
  const columns = createMemo((): Column<Customer>[] => [
    {
      key: 'name',
      title: 'Клиент',
      render: (c) => (
        <span class="inline-flex min-w-0 items-center gap-2.5">
          <Avatar class="size-8 text-[13px]">
            <AvatarFallback>{c.name.slice(0, 1).toUpperCase()}</AvatarFallback>
          </Avatar>
          <b>{c.name}</b>
        </span>
      ),
    },
    { key: 'phone', title: 'Телефон', width: '170px', render: (c) => (c.phone ? <span class="tabular-nums">{formatPhone(c.phone)}</span> : <span class="text-faint">—</span>) },
    ...mods().flatMap((m) =>
      (m.columns ?? []).map((col) => ({
        key: col.key,
        title: col.title,
        align: col.align,
        width: col.width,
        render: (c: Customer) => (
          <Show when={col.value(c) !== null} fallback={<span class="text-faint">—</span>}>
            <span class="tabular-nums">{col.value(c)}</span>
          </Show>
        ),
      })),
    ),
    ...(withDebts()
      ? [
          {
            key: 'debt',
            title: 'Долг',
            align: 'right' as const,
            width: '130px',
            render: (c: Customer) => (c.debt > 0 ? <b class="tabular-nums text-money-debt print:text-black">{formatUZS(c.debt)}</b> : <span class="text-faint">—</span>),
          },
        ]
      : []),
    {
      key: 'tags',
      title: '',
      render: (c) => (
        <span class="flex items-center gap-2 flex-wrap" style={{ gap: '4px' }}>
          <Show when={withDebts() && c.trustStatus !== 'normal'}>
            <TrustBadge status={c.trustStatus} />
          </Show>
          <Show when={withDiscount() && c.defaultDiscountPct > 0}>
            <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>
          </Show>
        </span>
      ),
    },
  ]);
  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={data.refresh}>
        <Show when={canEdit()}>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setCreating(true)}>
            Клиент
          </Button>
        </Show>
      </Toolbar>
      <div class="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-4">
        <SearchBox type="search" class="lg:max-w-[420px] lg:flex-1" value={q()} placeholder="Имя или телефон" onInput={(e) => setQ(e.currentTarget.value)} />
        <Show when={data.data()}>
          <span class="text-[14px] text-muted-foreground">
            {/* Список приходит не больше 200 строк — тогда честно говорим, что показаны первые */}
            {rows().length >= 200 ? 'Показаны первые 200 — уточните поиск' : `${dq() ? 'Нашли' : 'Всего'}: ${rows().length} ${plural(rows().length, 'клиент', 'клиента', 'клиентов')}`}
          </span>
        </Show>
      </div>
      <Show when={data.error()}>
        <div class="mt-3">
          <ErrorState message={data.error()} onRetry={data.refresh} />
        </div>
      </Show>
      <Busy on={data.changing()}>
        <div class={cn('mt-3', card() !== null && 'lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(280px,380px)] lg:items-start lg:gap-4')}>
          <div class={cn(card() !== null && 'max-lg:hidden', desktop() ? '' : cn(cardList, cardListCols))}>
            <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={5} />}>
              <Show
                when={rows().length > 0}
                fallback={
                  <EmptyState
                    icon="book"
                    title={dq() ? 'Никого не нашли' : 'Клиентов пока нет'}
                    text={withDebts() ? 'Добавьте клиента кнопкой «+ Клиент» или при записи долга — так история и долги привязываются к человеку.' : 'Добавьте клиента кнопкой «+ Клиент» — так визиты привязываются к человеку.'}
                  />
                }
              >
                <Show
                  when={desktop()}
                  fallback={
                    <For each={rows()}>
                      {(c) => (
                        <button
                          type="button"
                          {...cardItem({ button: true })}
                          onClick={async () => {
                            // Клиент другого бизнеса группы: заводим его карточку здесь и открываем
                            if (!c.fromGroup) return setCard(c.id);
                            const r = await rpc.customers.adopt({ id: c.id }).catch(() => null);
                            if (r) {
                              void data.refresh();
                              setCard(r.id);
                            }
                          }}
                        >
                          <Avatar class={hideNarrow}>
                            <AvatarFallback>{c.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                          </Avatar>
                          <div class={itemMain}>
                            <div class={itemTitle}>{c.name}</div>
                            <div class={itemSub}>
                              {c.phone ? formatPhone(c.phone) : 'без телефона'}
                              {mods()
                                .map((m) => m.listSub?.(c) ?? '')
                                .join('')}
                              {c.fromGroup ? ` · из «${c.fromGroup}» — нажмите, чтобы завести карточку` : ''}
                            </div>
                          </div>
                          <div class={itemSide}>
                            <Show when={withDebts() && c.trustStatus !== 'normal'}>
                              <TrustBadge status={c.trustStatus} />
                            </Show>
                            <Show when={withDebts() && c.debt > 0}>
                              <Badge tone="warning">долг {formatUZS(c.debt)}</Badge>
                            </Show>
                            <Show when={withDiscount() && c.defaultDiscountPct > 0}>
                              <Badge tone="accent">−{c.defaultDiscountPct}%</Badge>
                            </Show>
                          </div>
                        </button>
                      )}
                    </For>
                  }
                >
                  <DataTable caption="Клиенты" rows={rows()} rowKey={(c) => c.id} onOpen={(c) => setCard(c.id)} rowClass={(c) => (c.id === card() ? 'bg-[var(--accent-soft)]' : '')} columns={columns()} />
                </Show>
              </Show>
            </Show>
          </div>
          <Show when={card()} keyed>
            {(id) => <CustomerCard inline customerId={id} onClose={() => setCard(null)} onChanged={() => void data.refresh()} />}
          </Show>
        </div>
      </Busy>
      <Show when={creating()}>
        <CustomerEditSheet
          customer={null}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false);
            void data.refresh();
          }}
        />
      </Show>
    </div>
  );
}
