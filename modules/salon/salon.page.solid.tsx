import { createMemo, createSignal, For, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { addDays, formatDuration, formatTime, formatUZS, plural, todayISO } from '@/shared/format';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { usePageRefresh } from '@/solid/shared/summary';
import { Busy, Badge, Button, EmptyState, ErrorState, PeriodNav, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, kpi, kpiLabel, kpiSub, kpiValue, sectionTitle } from '@/solid/shared/ui';
import { VISIT_STATUS } from './salon.status';
import type { MasterEarning, Visit } from './salon.types';
import GiftSheet from './components/GiftSheet.solid';
import NewVisitSheet from './components/NewVisitSheet.solid';
import PassesSheet from './components/PassesSheet.solid';
import ScheduleSheet from './components/ScheduleSheet.solid';
import VisitSheet from './components/VisitSheet.solid';
import { rpc } from '@/shared/rpc';

function dayLabel(date: string) {
  const t = todayISO();
  if (date === t) return 'Сегодня';
  if (date === addDays(t, 1)) return 'Завтра';
  if (date === addDays(t, -1)) return 'Вчера';
  return new Date(`${date}T12:00:00`).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' });
}

const servicesLine = (v: Visit) => (v.items.length ? v.items.map((i) => (i.qty > 1 ? `${i.name} × ${i.qty}` : i.name)).join(', ') : 'услуги не выбраны');

/**
 * Салон: день по мастерам. Сверху — кто сейчас у мастеров и кто ждёт оплаты, ниже — живая очередь,
 * затем записи на день. Мастер со своего телефона видит только своих клиентов и общую очередь.
 * Живые данные (тема salon): запись из Telegram, «начал / закончил» мастера с телефона, оплата на кассе — сразу,
 * а не через 15–30 секунд, как раньше; опрос остался только на случай, когда канал оборван.
 */
export default function SalonPage() {
  const { user, can } = useAuth();
  const [date, setDate] = createSignal(todayISO());
  const manage = () => can('visits.manage');
  const day = createLiveQuery({ source: date, fetch: (d) => rpc.salon.visits.day({ date: d }), topics: ['salon'], pollMs: 15000 });
  // Мастера с рабочими часами на выбранный день (выходной — видно сразу)
  const masters = createLiveQuery({ source: date, fetch: (d) => rpc.salon.masters.day({ date: d }), topics: ['salon', 'users'], pollMs: 30000 });
  const services = createLiveQuery({ queryKey: ['salon.services.list'], fetch: () => rpc.salon.services.list(), topics: ['salon'] });
  const isMaster = createMemo(() => !!masters.data()?.some((m) => m.id === user()?.id));
  const earn = createLiveQuery({ source: isMaster, fetch: (m) => (m ? rpc.salon.earnings({}) : Promise.resolve([] as MasterEarning[])), topics: ['salon'], pollMs: 30000, key: 'masterId' });
  const [creating, setCreating] = createSignal<'booking' | 'queue' | null>(null);
  // Открытый визит — копия на момент нажатия; дальше окно само держит его живым (VisitSheet)
  const [opened, setOpened] = createSignal<Visit | null>(null);
  const open = (v: Visit) => setOpened(JSON.parse(JSON.stringify(v)) as Visit);
  const [schedule, setSchedule] = createSignal(false);
  const [passes, setPasses] = createSignal(false);
  const [gifts, setGifts] = createSignal(false);

  const reload = async () => {
    await Promise.all([day.refresh(), masters.refresh(), earn.refresh()]);
  };
  usePageRefresh(reload);

  const all = () => day.data()?.visits ?? [];
  const inService = () => all().filter((v) => v.status === 'in_service');
  const toPay = () => all().filter((v) => v.status === 'finished');
  const queue = () => all().filter((v) => v.status === 'waiting');
  // Отменённые записи не мешают на доске — они остаются в истории визита
  const booked = () => all().filter((v) => ['booked', 'done', 'no_show'].includes(v.status) && v.startsAt);
  const walkInsDone = () => all().filter((v) => v.status === 'done' && !v.startsAt);
  const masterList = () => masters.data() ?? [];
  // Записи по мастерам: у мастера-сотрудника — только он сам. Список — мастера (те же объекты), записи — по мастеру
  const shownMasters = () => masterList().filter((m) => manage() || can('reports.view') || booked().some((v) => v.masterId === m.id));
  const myEarn = () => earn.data()?.find((e) => e.masterId === user()?.id);
  const isToday = () => date() === todayISO();
  const canCreate = () => manage() || can('visits.own');

  const row = (v: Visit, extra?: () => JSX.Element) => (
    <button type="button" {...cardItem({ button: true })} onClick={() => open(v)}>
      <div class={itemMain}>
        <div class={itemTitle}>
          <Show when={v.startsAt}>
            <span class="mr-1.5 font-mono tabular-nums">{formatTime(v.startsAt!)}</span>
          </Show>
          {v.customerName ?? 'Клиент'}
        </div>
        <div class={itemSub}>
          {servicesLine(v)}
          {manage() && v.masterName ? ` · ${v.masterName}` : ''}
        </div>
      </div>
      <div class={itemSide}>
        {extra?.()}
        <Badge tone={VISIT_STATUS[v.status].tone}>{VISIT_STATUS[v.status].label}</Badge>
        <Show when={v.status === 'booked' && v.source === 'telegram'}>
          <Badge tone="info" icon="send">
            Telegram
          </Badge>
        </Show>
        <Show when={v.status === 'booked' && v.clientConfirmed}>
          <Badge tone="success" icon="check">
            придёт
          </Badge>
        </Show>
      </div>
    </button>
  );

  return (
    <div class="flex flex-col gap-2.5">
      <Toolbar updatedAt={day.updatedAt()} onRefresh={reload}>
        <Show when={manage() || can('services.manage') || can('visits.pay')}>
          <Button tone="secondary" size="sm" icon="wallet" onClick={() => setPasses(true)}>
            Абонементы
          </Button>
        </Show>
        <Show when={manage() || can('visits.pay')}>
          <Button tone="secondary" size="sm" icon="gift" onClick={() => setGifts(true)}>
            Сертификаты
          </Button>
        </Show>
        <Show when={manage()}>
          <Button tone="secondary" size="sm" icon="calendar" onClick={() => setSchedule(true)}>
            График
          </Button>
        </Show>
        <Show when={canCreate()}>
          <Button tone="secondary" size="sm" icon="users" onClick={() => setCreating('queue')}>
            В очередь
          </Button>
          <Button tone="primary" size="sm" icon="plus" onClick={() => setCreating('booking')}>
            Записать
          </Button>
        </Show>
      </Toolbar>

      <PeriodNav label={dayLabel(date())} onPrev={() => setDate(addDays(date(), -1))} onNext={() => setDate(addDays(date(), 1))} onReset={() => setDate(todayISO())} isCurrent={isToday()} class="self-center lg:self-start" />

      <Show when={isMaster() && isToday()}>
        <div class={kpi('in')}>
          <span class={kpiLabel}>
            <Icon name="wallet" size={16} />
            Мой заработок сегодня
          </span>
          <span class={kpiValue}>{formatUZS(myEarn()?.commission ?? 0)}</span>
          <span class={kpiSub}>
            {myEarn()?.visits ?? 0} {plural(myEarn()?.visits ?? 0, 'клиент', 'клиента', 'клиентов')} · услуги {formatUZS(myEarn()?.services ?? 0)}
          </span>
        </div>
      </Show>

      <Show when={day.error()}>
        <ErrorState message={day.error()} onRetry={day.refresh} />
      </Show>
      <Busy on={day.changing()} class="flex flex-col gap-2.5">
        <Show when={!(day.loading() && !day.data())} fallback={<Skeleton lines={6} />}>
          <Show when={isToday() && (inService().length > 0 || toPay().length > 0)}>
            <div class={sectionTitle}>
              <Icon name="scissors" size={20} /> Сейчас
            </div>
            <div class={cardList}>
              <For each={toPay()}>{(v) => row(v, () => <b class="tabular-nums">{formatUZS(v.servicesAmount + v.productsAmount)}</b>)}</For>
              <For each={inService()}>{(v) => row(v, () => (v.startedAt ? <span class="text-[13px] text-muted-foreground">с {formatTime(v.startedAt)}</span> : null))}</For>
            </div>
          </Show>

          <Show when={isToday()}>
            <div class={sectionTitle}>
              <Icon name="users" size={20} /> Живая очередь
              <Show when={queue().length > 0}>
                <span class="text-muted-foreground">{queue().length}</span>
              </Show>
            </div>
            <Show when={queue().length > 0} fallback={<div class="text-[14px] text-muted-foreground">Очереди нет. Пришёл клиент без записи — «В очередь».</div>}>
              <div class={cardList}>
                <For each={queue()}>
                  {(v, i) => (
                    <button type="button" {...cardItem({ button: true })} onClick={() => open(v)}>
                      <span class="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 font-mono font-bold">{i() + 1}</span>
                      <div class={itemMain}>
                        <div class={itemTitle}>{v.customerName ?? 'Клиент'}</div>
                        <div class={itemSub}>
                          {v.masterName ? `к мастеру ${v.masterName}` : 'к любому мастеру'} · ждёт с {formatTime(v.queuedAt)}
                          {v.items.length ? ` · ${servicesLine(v)}` : ''}
                        </div>
                      </div>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </Show>

          <div class={sectionTitle}>
            <Icon name="calendar" size={20} /> Записи
          </div>
          <Show
            when={shownMasters().length > 0}
            fallback={
              <EmptyState
                icon="calendar"
                title={masterList().length ? 'Записей нет' : 'Мастеров пока нет'}
                text={masterList().length ? 'Запишите клиента к мастеру на время — «Записать».' : 'Отметьте сотрудников мастерами в «Сотрудниках», а услуги добавьте в «Настройки → Услуги».'}
              />
            }
          >
            <div class="grid gap-3 min-[900px]:grid-cols-[repeat(auto-fill,minmax(340px,1fr))]">
              <For each={shownMasters()}>
                {(m) => {
                  const items = () => booked().filter((v) => v.masterId === m.id);
                  return (
                    <section class="flex flex-col gap-2">
                      <div class="flex items-center justify-between gap-2">
                        <span class="flex min-w-0 flex-col">
                          <b class="truncate">{m.name}</b>
                          {/* Часы на этот день по графику; выходной — сразу видно */}
                          <span class={cn('text-[12.5px]', m.hours ? 'text-muted-foreground' : 'text-money-debt')}>
                            {m.hours ? `${m.hours.from}–${m.hours.to}` : 'выходной'}
                            {m.hoursNote ? ` · ${m.hoursNote}` : ''}
                          </span>
                        </span>
                        <span class={cn('shrink-0 text-[13px]', m.busyVisitId ? 'text-money-in' : 'text-muted-foreground')}>
                          {isToday() ? (m.busyVisitId ? 'с клиентом' : m.hours ? 'свободен' : '') : ''}
                          {items().length ? `${isToday() && (m.busyVisitId || m.hours) ? ' · ' : ''}${items().filter((v) => v.status === 'booked').length} впереди` : ''}
                        </span>
                      </div>
                      <Show when={items().length > 0} fallback={<div class="text-[14px] text-muted-foreground">Записей нет</div>}>
                        <div class={cardList}>
                          <For each={items()}>{(v) => row(v, () => (v.durationMin ? <span class="text-[13px] text-muted-foreground">{formatDuration(v.durationMin)}</span> : null))}</For>
                        </div>
                      </Show>
                    </section>
                  );
                }}
              </For>
            </div>
          </Show>

          <Show when={walkInsDone().length > 0}>
            <div class={sectionTitle}>
              <Icon name="check" size={20} /> Обслужены без записи
            </div>
            <div class={cardList}>
              <For each={walkInsDone()}>{(v) => row(v, () => <b class="tabular-nums">{formatUZS(v.totalDue ?? 0)}</b>)}</For>
            </div>
          </Show>
        </Show>
      </Busy>

      <Show when={creating()}>
        {(kind) => (
          <NewVisitSheet
            masters={masterList()}
            services={services.data() ?? []}
            defaultKind={kind()}
            defaultDate={date()}
            onClose={() => setCreating(null)}
            onDone={() => {
              setCreating(null);
              void reload();
            }}
          />
        )}
      </Show>
      <Show when={schedule()}>
        <ScheduleSheet onClose={() => setSchedule(false)} onChanged={() => void masters.refresh()} />
      </Show>
      <Show when={passes()}>
        <PassesSheet services={services.data() ?? []} onClose={() => setPasses(false)} />
      </Show>
      <Show when={gifts()}>
        <GiftSheet onClose={() => setGifts(false)} />
      </Show>
      <Show when={opened()} keyed>
        {(v) => <VisitSheet visit={v} masters={masterList()} services={services.data() ?? []} onClose={() => setOpened(null)} onChanged={() => void reload()} />}
      </Show>
    </div>
  );
}
