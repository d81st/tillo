import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { addDays, formatDuration, formatTime, formatUZS, plural, todayISO } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh } from '../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, IconButton, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, kpi, kpiLabel, kpiSub, kpiValue, sectionTitle } from '../../shared/ui';
import type { MasterEarning, SalonMaster, SalonService, Visit } from './salon.types';
import NewVisitSheet from './components/NewVisitSheet';
import VisitSheet, { VISIT_STATUS } from './components/VisitSheet';
import ScheduleSheet from './components/ScheduleSheet';
import GiftSheet from './components/GiftSheet';
import PassesSheet from './components/PassesSheet';
import { cn } from '@/lib/utils';
import * as salonApi from './salon.api';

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
 */
export default function SalonPage() {
  const { user, can } = useAuth();
  const [date, setDate] = useState(todayISO());
  const manage = can('visits.manage');
  const day = usePolling(() => salonApi.listVisits<{ date: string; visits: Visit[] }>(date), 15000, [date]);
  // Мастера с рабочими часами на выбранный день (выходной — видно сразу)
  const masters = usePolling(() => salonApi.listMasters<SalonMaster[]>(date), 30000, [date]);
  const services = usePolling(() => salonApi.listServices<SalonService[]>(), 0);
  const isMaster = !!masters.data?.some((m) => m.id === user?.id);
  const earn = usePolling(() => (isMaster ? salonApi.listEarnings<MasterEarning[]>() : Promise.resolve([] as MasterEarning[])), 30000, [isMaster]);
  const [creating, setCreating] = useState<'booking' | 'queue' | null>(null);
  const [opened, setOpened] = useState<Visit | null>(null);
  const [schedule, setSchedule] = useState(false);
  const [passes, setPasses] = useState(false);
  const [gifts, setGifts] = useState(false);

  const reload = async () => {
    await Promise.all([day.refresh(), masters.refresh(), earn.refresh()]);
  };
  usePageRefresh(reload);

  const all = day.data?.visits ?? [];
  const inService = all.filter((v) => v.status === 'in_service');
  const toPay = all.filter((v) => v.status === 'finished');
  const queue = all.filter((v) => v.status === 'waiting');
  // Отменённые записи не мешают на доске — они остаются в истории визита
  const booked = all.filter((v) => ['booked', 'done', 'no_show'].includes(v.status) && v.startsAt);
  const walkInsDone = all.filter((v) => v.status === 'done' && !v.startsAt);
  const masterList = masters.data ?? [];
  // Записи по мастерам: у мастера-сотрудника — только он сам
  const byMaster = masterList
    .map((m) => ({ m, items: booked.filter((v) => v.masterId === m.id) }))
    .filter((g) => g.items.length > 0 || manage || can('reports.view'));
  const myEarn = earn.data?.find((e) => e.masterId === user?.id);
  const isToday = date === todayISO();
  const canCreate = manage || can('visits.own');

  const row = (v: Visit, extra?: React.ReactNode) => (
    <button key={v.id} type="button" {...cardItem({ button: true })} onClick={() => setOpened(v)}>
      <div className={itemMain}>
        <div className={itemTitle}>
          {v.startsAt && <span className="mr-1.5 font-mono tabular-nums">{formatTime(v.startsAt)}</span>}
          {v.customerName ?? 'Клиент'}
        </div>
        <div className={itemSub}>
          {servicesLine(v)}
          {manage && v.masterName ? ` · ${v.masterName}` : ''}
        </div>
      </div>
      <div className={itemSide}>
        {extra}
        <Badge tone={VISIT_STATUS[v.status].tone}>{VISIT_STATUS[v.status].label}</Badge>
        {v.status === 'booked' && v.source === 'telegram' && <Badge tone="info" icon="send">Telegram</Badge>}
        {v.status === 'booked' && v.clientConfirmed && <Badge tone="success" icon="check">придёт</Badge>}
      </div>
    </button>
  );

  return (
    <div className="flex flex-col gap-2.5">
      <Toolbar updatedAt={day.updatedAt} onRefresh={reload}>
        {(manage || can('services.manage') || can('visits.pay')) && (
          <Button tone="secondary" size="sm" icon="wallet" onClick={() => setPasses(true)}>
            Абонементы
          </Button>
        )}
        {(manage || can('visits.pay')) && (
          <Button tone="secondary" size="sm" icon="gift" onClick={() => setGifts(true)}>
            Сертификаты
          </Button>
        )}
        {manage && (
          <Button tone="secondary" size="sm" icon="calendar" onClick={() => setSchedule(true)}>
            График
          </Button>
        )}
        {canCreate && (
          <>
            <Button tone="secondary" size="sm" icon="users" onClick={() => setCreating('queue')}>
              В очередь
            </Button>
            <Button tone="primary" size="sm" icon="plus" onClick={() => setCreating('booking')}>
              Записать
            </Button>
          </>
        )}
      </Toolbar>

      <div className="flex items-center justify-between gap-2 lg:justify-start">
        <IconButton icon="chevronLeft" label="Предыдущий день" onClick={() => setDate(addDays(date, -1))} />
        <button type="button" className="min-h-10 font-heading text-[16px] font-bold lg:min-h-0 lg:min-w-[180px]" onClick={() => setDate(todayISO())}>
          {dayLabel(date)}
        </button>
        <IconButton icon="chevronRight" label="Следующий день" onClick={() => setDate(addDays(date, 1))} />
      </div>

      {isMaster && isToday && (
        <div className={kpi('in')}>
          <span className={kpiLabel}><Icon name="wallet" size={16} />Мой заработок сегодня</span>
          <span className={kpiValue}>{formatUZS(myEarn?.commission ?? 0)}</span>
          <span className={kpiSub}>{myEarn?.visits ?? 0} {plural(myEarn?.visits ?? 0, 'клиент', 'клиента', 'клиентов')} · услуги {formatUZS(myEarn?.services ?? 0)}</span>
        </div>
      )}

      {day.error && <ErrorState message={day.error} onRetry={day.refresh} />}
      {day.loading && !day.data ? (
        <Skeleton lines={6} />
      ) : (
        <>
          {isToday && (inService.length > 0 || toPay.length > 0) && (
            <>
              <div className={sectionTitle}><Icon name="scissors" size={20} /> Сейчас</div>
              <div className={cardList}>
                {toPay.map((v) => row(v, <b className="tabular-nums">{formatUZS(v.servicesAmount + v.productsAmount)}</b>))}
                {inService.map((v) => row(v, v.startedAt ? <span className="text-[13px] text-muted-foreground">с {formatTime(v.startedAt)}</span> : null))}
              </div>
            </>
          )}

          {isToday && (
            <>
              <div className={sectionTitle}>
                <Icon name="users" size={20} /> Живая очередь
                {queue.length > 0 && <span className="text-muted-foreground">{queue.length}</span>}
              </div>
              {queue.length === 0 ? (
                <div className="text-[14px] text-muted-foreground">Очереди нет. Пришёл клиент без записи — «В очередь».</div>
              ) : (
                <div className={cardList}>
                  {queue.map((v, i) => (
                    <button key={v.id} type="button" {...cardItem({ button: true })} onClick={() => setOpened(v)}>
                      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-2 font-mono font-bold">{i + 1}</span>
                      <div className={itemMain}>
                        <div className={itemTitle}>{v.customerName ?? 'Клиент'}</div>
                        <div className={itemSub}>
                          {v.masterName ? `к мастеру ${v.masterName}` : 'к любому мастеру'} · ждёт с {formatTime(v.queuedAt)}
                          {v.items.length ? ` · ${servicesLine(v)}` : ''}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          <div className={sectionTitle}><Icon name="calendar" size={20} /> Записи</div>
          {byMaster.length === 0 ? (
            <EmptyState
              icon="calendar"
              title={masterList.length ? 'Записей нет' : 'Мастеров пока нет'}
              text={masterList.length ? 'Запишите клиента к мастеру на время — «Записать».' : 'Отметьте сотрудников мастерами в «Сотрудниках», а услуги добавьте в «Настройки → Услуги».'}
            />
          ) : (
            <div className="grid gap-3 min-[900px]:grid-cols-[repeat(auto-fill,minmax(340px,1fr))]">
              {byMaster.map(({ m, items }) => (
                <section key={m.id} className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 flex-col">
                      <b className="truncate">{m.name}</b>
                      {/* Часы на этот день по графику; выходной — сразу видно */}
                      <span className={cn('text-[12.5px]', m.hours ? 'text-muted-foreground' : 'text-money-debt')}>
                        {m.hours ? `${m.hours.from}–${m.hours.to}` : 'выходной'}
                        {m.hoursNote ? ` · ${m.hoursNote}` : ''}
                      </span>
                    </span>
                    <span className={cn('shrink-0 text-[13px]', m.busyVisitId ? 'text-money-in' : 'text-muted-foreground')}>
                      {isToday ? (m.busyVisitId ? 'с клиентом' : m.hours ? 'свободен' : '') : ''}
                      {items.length ? `${isToday && (m.busyVisitId || m.hours) ? ' · ' : ''}${items.filter((v) => v.status === 'booked').length} впереди` : ''}
                    </span>
                  </div>
                  {items.length === 0 ? (
                    <div className="text-[14px] text-muted-foreground">Записей нет</div>
                  ) : (
                    <div className={cardList}>{items.map((v) => row(v, v.durationMin ? <span className="text-[13px] text-muted-foreground">{formatDuration(v.durationMin)}</span> : null))}</div>
                  )}
                </section>
              ))}
            </div>
          )}

          {walkInsDone.length > 0 && (
            <>
              <div className={sectionTitle}><Icon name="check" size={20} /> Обслужены без записи</div>
              <div className={cardList}>{walkInsDone.map((v) => row(v, <b className="tabular-nums">{formatUZS(v.totalDue ?? 0)}</b>))}</div>
            </>
          )}
        </>
      )}

      {creating && (
        <NewVisitSheet
          masters={masterList}
          services={services.data ?? []}
          defaultKind={creating}
          defaultDate={date}
          onClose={() => setCreating(null)}
          onDone={() => {
            setCreating(null);
            reload();
          }}
        />
      )}
      {schedule && <ScheduleSheet onClose={() => setSchedule(false)} onChanged={() => masters.refresh()} />}
      {passes && <PassesSheet services={services.data ?? []} onClose={() => setPasses(false)} />}
      {gifts && <GiftSheet onClose={() => setGifts(false)} />}
      {opened && (
        <VisitSheet
          key={opened.id}
          visit={opened}
          masters={masterList}
          services={services.data ?? []}
          onClose={() => setOpened(null)}
          onChanged={reload}
        />
      )}
    </div>
  );
}
