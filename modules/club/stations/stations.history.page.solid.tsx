import { createMemo, createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { addDays, formatDateTime, formatDuration, formatTime, formatUZS, methodLabel, plural, todayISO } from '@/shared/format';
import { period } from '@/shared/validate';
import { useAuth } from '@/solid/shared/auth';
import DataTable, { type Column } from '@/solid/shared/DataTable.solid';
import DatePicker from '@/solid/shared/DatePicker.solid';
import { createDebounced, createLiveQuery, createMediaQuery } from '@/solid/shared/hooks';
import { useLocation, useNavigate } from '@/solid/shared/router';
import { refundText } from '@/core/payments/payments.choice';
import { usePageRefresh, useSummary } from '@/solid/shared/summary';
import { NativeSelect } from '@/solid/components/ui/parts.solid';
import { Busy, Badge, Button, EmptyState, ErrorState, Field, SearchBox, Segmented, Sheet, Skeleton, Switch, Toolbar, cardItem, cardList, formRow, itemMain, itemSide, itemSub, itemTitle, kvGrid, sheetActions, useAction, useConfirm, useToast } from '@/solid/shared/ui';
import type { SessionRow } from '../sessions/sessions.types';
import { rpc } from '@/shared/rpc';
import { stationsList } from './stations.data';

const PAGE = 30;
type Status = 'all' | 'closed' | 'cancelled';
/** Фильтры истории — те же, что принимает функция сервера */
type HistoryFilters = NonNullable<Parameters<typeof rpc.club.sessions.history>[0]>;

function toRange(from: string, to: string) {
  return { from: new Date(`${from}T00:00:00`).toISOString(), to: new Date(`${addDays(to, 1)}T00:00:00`).toISOString() };
}

const methodTone = (m: string | null) => (m === 'debt' ? 'warning' : m === 'card' || m === 'online' ? 'info' : m === 'mixed' ? 'accent' : 'success');

/** Подробности сессии: в окне на телефоне и в раскрытой строке таблицы на компьютере */
function SessionDetails(props: { r: SessionRow }) {
  const d = () => props.r;
  return (
    <dl class={kvGrid}>
      <dt>Начало</dt>
      <dd>{formatDateTime(d().startedAt)}</dd>
      <Show when={d().lateMinutes > 0}>
        <dt>Старт с опозданием</dt>
        <dd>
          {d().lateMinutes} мин{d().lateReason ? ` · ${d().lateReason}` : ''}
        </dd>
      </Show>
      <dt>Конец</dt>
      <dd>{formatDateTime(d().endedAt)}</dd>
      <dt>Оплачиваемое время</dt>
      <dd>{formatDuration(d().minutes ?? 0)}</dd>
      <Show when={d().pausedSeconds > 0}>
        <dt>Паузы</dt>
        <dd>{formatDuration(Math.round(d().pausedSeconds / 60))}</dd>
      </Show>
      <dt>Тариф</dt>
      <dd>
        {formatUZS(d().hourlyRate)}/час{d().rateKind === 'group' ? ' (групповой)' : ''}
      </dd>
      <Show when={d().plannedMinutes}>
        <dt>Лимит</dt>
        <dd>{formatDuration(d().plannedMinutes!)}</dd>
      </Show>
      <dt>Время</dt>
      <dd>{formatUZS(d().amountFinal)}</dd>
      <dt>Бар</dt>
      <dd>{formatUZS(d().barAmount)}</dd>
      <Show when={d().discountAmount > 0}>
        <dt>Скидка</dt>
        <dd class="text-money-out print:text-black">
          −{formatUZS(d().discountAmount)} · {d().discountReason}
        </dd>
      </Show>
      <dt>Итого</dt>
      <dd>
        <b>{formatUZS(d().totalDue)}</b>
      </dd>
      <dt>Оплата</dt>
      <dd>{methodLabel(d().paymentMethod)}</dd>
      <Show when={d().debtAmount > 0}>
        <dt>В долг</dt>
        <dd class="text-money-debt print:text-black">{formatUZS(d().debtAmount)}</dd>
      </Show>
      <dt>Клиент</dt>
      <dd>{d().customerName ?? '—'}</dd>
      <dt>Открыл</dt>
      <dd>{d().openedBy ?? '—'}</dd>
      <dt>Закрыл</dt>
      <dd>{d().closedBy ?? '—'}</dd>
      <Show when={d().note}>
        <dt>Заметка</dt>
        <dd>{d().note}</dd>
      </Show>
    </dl>
  );
}

/**
 * История сессий: поиск, период, фильтры, «показать ещё». Живые данные (тема sessions): закрытая или отменённая
 * на кассе сессия появляется сама. «Показать ещё» увеличивает число строк запроса — живое обновление перечитывает
 * все показанные строки, и они остаются теми же (раскрытая строка не сворачивается).
 */
export default function HistoryPage() {
  const { can, watches } = useAuth();
  const full = () => can('reports.view');
  const desktop = createMediaQuery('(min-width: 1024px)');
  const location = useLocation();
  const url = () => new URLSearchParams(location().search);
  const shiftId = () => url().get('shiftId');
  const [q, setQ] = createSignal(url().get('q') ?? '');
  const [from, setFrom] = createSignal(todayISO());
  const [to, setTo] = createSignal(todayISO());
  const [stationId, setStationId] = createSignal('');
  const [method, setMethod] = createSignal('');
  const [status, setStatus] = createSignal<Status>('all');
  const [filtersOpen, setFiltersOpen] = createSignal(false);
  const [detail, setDetail] = createSignal<SessionRow | null>(null);
  const dq = createDebounced(q, 350);
  const stations = createLiveQuery(stationsList);

  // Фильтры без числа строк: сменились — снова первая страница
  const filters = createMemo((): HistoryFilters => {
    const f: HistoryFilters = {};
    if (full() && !shiftId()) Object.assign(f, toRange(from(), to()));
    if (dq().trim()) f.q = dq().trim();
    // Из отчёта смены: «все сессии смены»
    if (shiftId()) f.shiftId = Number(shiftId());
    if (stationId()) f.stationId = Number(stationId());
    if (method()) f.method = method() as HistoryFilters['method'];
    if (status() !== 'all') f.status = status() as HistoryFilters['status'];
    return f;
  });
  const filtersKey = createMemo(() => JSON.stringify(filters()));
  // «Показать ещё» помнит, для каких фильтров нажато: фильтры сменились — снова первая страница
  const [more, setMore] = createSignal<{ filters: string; limit: number } | null>(null);
  const limit = () => (more()?.filters === filtersKey() ? more()!.limit : PAGE);
  const source = createMemo(() => ({ ...filters(), limit: limit(), offset: 0 }));
  const data = createLiveQuery({ source, fetch: (s) => rpc.club.sessions.history(s), topics: ['sessions'] });
  usePageRefresh(data.refresh);
  const rows = () => data.data()?.rows ?? [];
  // Ошиблись суммой, способом или столом: пока смена открыта, администратор возвращает сессию к оплате
  const summary = useSummary();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const toast = useToast();
  const { run, pending } = useAction();
  const canUnpay = (r: SessionRow) => r.status === 'closed' && can('session.void') && !watches() && r.shiftId !== null && r.shiftId === summary()?.shift?.id;
  const unpay = async (r: SessionRow) => {
    const c = await confirm({
      title: 'Отменить оплату сессии?',
      message: `«${r.stationName}», ${formatUZS(r.totalDue)}. Деньги вернутся клиенту, а сессия снова откроется на паузе — счёт останется тем же. Закройте её как надо, продолжите или отмените.`,
      confirmText: 'Отменить оплату',
      danger: true,
      reason: { label: 'Причина', required: true },
    });
    if (!c.ok) return;
    const x = await run(() => rpc.club.sessions.unpay({ id: r.id, reason: c.reason ?? '' }));
    if (!x) return;
    setDetail(null);
    toast.success(`Оплата отменена. ${refundText(x.refunded)} ${x.moved ? `За «${r.stationName}» уже играют — сессия на паузе на «${x.station}».` : `Сессия на паузе на «${x.station}».`}`.replace('  ', ' '));
    navigate('/stations');
  };
  const UnpayButton = (p: { r: SessionRow }) => (
    <Show when={canUnpay(p.r)}>
      <Button tone="danger" size="sm" icon="undo" disabled={pending()} onClick={() => unpay(p.r)}>
        Отменить оплату
      </Button>
    </Show>
  );
  const total = () => data.data()?.total ?? 0;
  const activeFilters = () => [stationId(), method(), status() !== 'all' ? status() : ''].filter(Boolean).length;

  const columns: Column<SessionRow>[] = [
    { key: 'id', title: '№', width: '64px', render: (r) => <span class="text-faint tabular-nums">#{r.id}</span> },
    { key: 'st', title: 'Стол', render: (r) => <b>{r.stationName}</b> },
    {
      key: 'time',
      title: 'Время',
      render: (r) => (
        <span class="tabular-nums">
          {formatDateTime(r.startedAt)}–{formatTime(r.endedAt)}
        </span>
      ),
    },
    { key: 'dur', title: 'Длительность', render: (r) => formatDuration(r.minutes ?? 0) },
    { key: 'who', title: 'Клиент', render: (r) => <Show when={r.customerName} fallback={<span class="text-faint">—</span>}>{r.customerName}</Show> },
    { key: 'by', title: 'Закрыл', render: (r) => r.closedBy ?? '—' },
    {
      key: 'sum',
      title: 'Сумма',
      align: 'right',
      render: (r) => (
        <Show when={r.status !== 'cancelled'} fallback={<Badge tone="danger">Отменена</Badge>}>
          <b class="tabular-nums">{formatUZS(r.totalDue)}</b>
        </Show>
      ),
    },
    {
      key: 'pay',
      title: 'Оплата',
      render: (r) => (
        <Show when={r.status !== 'cancelled'}>
          <Badge tone={methodTone(r.paymentMethod)}>{methodLabel(r.paymentMethod)}</Badge>
        </Show>
      ),
    },
  ];

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt()} onRefresh={data.refresh} loading={data.loading()}>
        <Button tone="secondary" size="sm" icon="filter" onClick={() => setFiltersOpen(true)}>
          Фильтры{activeFilters() ? ` · ${activeFilters()}` : ''}
        </Button>
      </Toolbar>
      <div class="flex flex-col gap-2.5">
        {/* На компьютере поиск и период — одной строкой, поля не растягиваются на весь экран */}
        <div class="flex flex-col gap-2.5 lg:flex-row lg:items-end">
          <SearchBox type="search" class="lg:max-w-[420px] lg:min-w-0 lg:flex-1" value={q()} placeholder="Стол, клиент, кассир, #номер" onInput={(e) => setQ(e.currentTarget.value)} />
          <Show when={full() && !shiftId()}>
            <div class={cn(formRow, 'lg:w-[420px] lg:shrink-0')}>
              <Field label="С">
                <DatePicker
                  value={from()}
                  max={to()}
                  ariaLabel="Период с"
                  onChange={(v) => {
                    setFrom(v);
                    if (v > to()) setTo(v);
                  }}
                />
              </Field>
              <Field label="По" error={period(from(), to()) || undefined}>
                <DatePicker
                  value={to()}
                  min={from()}
                  ariaLabel="Период по"
                  onChange={(v) => {
                    setTo(v);
                    if (v < from()) setFrom(v);
                  }}
                />
              </Field>
            </div>
          </Show>
        </div>
        <Show when={!full() || shiftId()}>
          <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
            {shiftId() ? `Сессии смены #${shiftId()}` : 'Показаны сессии за сегодня и вашей текущей смены'}
          </div>
        </Show>
        {/* Итог одной строкой с подписью; отменённые (0 минут) можно скрыть одним нажатием */}
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span class="text-muted-foreground">
            <Show when={!(data.loading() && !rows().length)} fallback="Загрузка…">
              Итого за период: {total()} {plural(total(), 'сессия', 'сессии', 'сессий')} · <b class="text-foreground tabular-nums">{formatUZS(data.data()?.sum ?? 0)}</b>
            </Show>
          </span>
          <span class="flex-1" />
          <Switch checked={status() === 'closed'} onChange={(v) => setStatus(v ? 'closed' : 'all')} label="Скрыть отменённые" />
        </div>
      </div>

      <Show when={data.error()}>
        <div class="mt-3">
          <ErrorState message={data.error()} onRetry={data.refresh} />
        </div>
      </Show>
      <Busy on={data.changing()}>
        <div class={cn(cardList, 'mt-3')}>
          <Show when={!(data.loading() && !rows().length)} fallback={<Skeleton lines={5} />}>
            <Show when={rows().length > 0} fallback={<EmptyState icon="history" title="Сессий не найдено" text="Измените период или фильтры." />}>
              <Show
                when={desktop()}
                fallback={
                  <For each={rows()}>
                    {(r) => (
                      <button type="button" {...cardItem({ button: true })} onClick={() => setDetail(r)}>
                        <div class={itemMain}>
                          <div class={itemTitle}>
                            {r.stationName} <span class="text-faint">#{r.id}</span>
                          </div>
                          <div class={itemSub}>
                            {formatDateTime(r.startedAt)}–{formatTime(r.endedAt)} · {formatDuration(r.minutes ?? 0)}
                            {r.customerName ? ` · ${r.customerName}` : ''}
                          </div>
                          <div class={itemSub}>
                            {r.closedBy ?? '—'}
                            <Show when={r.lateMinutes > 0}>
                              <Badge tone="warning" icon="clock">
                                с опозданием {r.lateMinutes} мин
                              </Badge>
                            </Show>
                          </div>
                        </div>
                        <div class={itemSide}>
                          <Show when={r.status !== 'cancelled'} fallback={<Badge tone="danger">Отменена</Badge>}>
                            <b class="tabular-nums">{formatUZS(r.totalDue)}</b>
                            <Badge tone={methodTone(r.paymentMethod)}>{methodLabel(r.paymentMethod)}</Badge>
                          </Show>
                        </div>
                      </button>
                    )}
                  </For>
                }
              >
                <DataTable
                  caption="Сессии"
                  rows={rows()}
                  rowKey={(r) => r.id}
                  rowClass={(r) => (r.status === 'cancelled' ? '[&>td]:opacity-60' : '')}
                  columns={columns}
                  expand={(r) => (
                    <div class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-[18px] [&_dl]:m-0 [&_dl]:grid-cols-[repeat(3,auto_minmax(0,1fr))] [&_dl]:gap-x-3.5 [&_dl]:gap-y-1.5 [&_dl]:text-[13.5px] [&_dl_dd]:m-0 [&_dl_dd]:text-left [&_dl_dt]:whitespace-nowrap">
                      <SessionDetails r={r} />
                      <div class="flex flex-col items-stretch gap-2">
                        <Button tone="secondary" size="sm" icon="filter" onClick={() => setStationId(String(r.stationId))}>
                          Только «{r.stationName}»
                        </Button>
                        <Show when={r.customerName}>
                          <Button tone="secondary" size="sm" icon="search" onClick={() => setQ(r.customerName ?? '')}>
                            Все сессии клиента
                          </Button>
                        </Show>
                        <UnpayButton r={r} />
                      </div>
                    </div>
                  )}
                />
              </Show>
            </Show>
          </Show>
          <Show when={rows().length < total()}>
            <Button tone="secondary" block loading={data.loading()} onClick={() => setMore({ filters: filtersKey(), limit: rows().length + PAGE })}>
              Показать ещё ({total() - rows().length})
            </Button>
          </Show>
        </div>
      </Busy>

      <Show when={filtersOpen()}>
        <Sheet
          title="Фильтры"
          onClose={() => setFiltersOpen(false)}
          footer={
            <div class={sheetActions}>
              <Button
                tone="secondary"
                onClick={() => {
                  setStationId('');
                  setMethod('');
                  setStatus('all');
                }}
              >
                Сбросить
              </Button>
              <Button tone="primary" onClick={() => setFiltersOpen(false)}>
                Готово
              </Button>
            </div>
          }
        >
          <Field label="Точка">
            <NativeSelect onChange={(e) => setStationId(e.currentTarget.value)}>
              <option value="" selected={stationId() === ''}>
                Все точки
              </option>
              <For each={stations.data() ?? []}>
                {(s) => (
                  <option value={s.id} selected={stationId() === String(s.id)}>
                    {s.name}
                  </option>
                )}
              </For>
            </NativeSelect>
          </Field>
          <Field label="Оплата">
            <NativeSelect onChange={(e) => setMethod(e.currentTarget.value)}>
              <For
                each={[
                  ['', 'Любая'],
                  ['cash', 'Наличные'],
                  ['card', 'Карта'],
                  ['debt', 'В долг'],
                  ['mixed', 'Смешанная'],
                ]}
              >
                {([v, label]) => (
                  <option value={v} selected={method() === v}>
                    {label}
                  </option>
                )}
              </For>
            </NativeSelect>
          </Field>
          <Field label="Статус">
            <Segmented
              block
              value={status()}
              onChange={setStatus}
              options={[
                { value: 'all', label: 'Все' },
                { value: 'closed', label: 'Закрытые' },
                { value: 'cancelled', label: 'Отменённые' },
              ]}
            />
          </Field>
        </Sheet>
      </Show>

      <Show when={detail()}>
        {(d) => (
          <Sheet title={`${d().stationName} · сессия #${d().id}`} onClose={() => setDetail(null)}>
            <SessionDetails r={d()} />
            <UnpayButton r={d()} />
          </Sheet>
        )}
      </Show>
    </div>
  );
}
