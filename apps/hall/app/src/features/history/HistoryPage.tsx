import { createEffect, createSignal, For, Match, Show, Switch } from 'solid-js';
import { get } from '../../shared/api';
import { clock, dayClock, duration, signed, sum } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { JournalEvent, SessionView } from '../../shared/types';
import { Card, Empty, Segmented, useToast } from '../../shared/ui';
import { SessionList } from './SessionList';

/** История: завершённые сессии и журнал действий — кто, что и когда сделал в зале */

type Tab = 'sessions' | 'journal';

const MODE: Record<SessionView['mode'], string> = { time: 'время', amount: 'сумма', package: 'пакет', unlimited: 'без лимита' };

export function HistoryPage() {
  const toast = useToast();
  const { data } = useHall();
  const [tab, setTab] = createSignal<Tab>('sessions');
  const [sessions, setSessions] = createSignal<SessionView[] | null>(null);
  const [journal, setJournal] = createSignal<JournalEvent[] | null>(null);

  createEffect(() => {
    if (tab() === 'sessions') get<SessionView[]>('/sessions').then(setSessions).catch(toast.error);
    else get<JournalEvent[]>('/journal').then(setJournal).catch(toast.error);
  });

  const pcName = (id: number | null) => data()?.pcs.find((p) => p.id === id)?.name ?? (id ? `ПК №${id}` : '');
  const loading = <div class="p-6 text-sm text-muted">Загрузка…</div>;

  return (
    <div class="space-y-4">
      <Segmented
        class="max-w-sm"
        value={tab()}
        onChange={setTab}
        options={[
          { value: 'sessions' as Tab, label: 'Сессии' },
          { value: 'journal' as Tab, label: 'Журнал действий' },
        ]}
      />

      <Show when={tab() === 'sessions'}>
        <Card title="Последние завершённые сессии">
          <Switch>
            <Match when={!sessions()}>{loading}</Match>
            <Match when={sessions()?.length === 0}>
              <Empty title="Сессий ещё не было" />
            </Match>
            <Match when={sessions()}>
              {(list) => (
                <>
                  <div class="sm:hidden">
                    <SessionList sessions={list()} />
                  </div>
                  <div class="hidden overflow-x-auto sm:block">
                    <table class="w-full min-w-[640px] text-sm">
                      <thead>
                        <tr class="border-b border-border text-left text-[12px] text-muted">
                          <th class="px-4 py-2 font-semibold">Компьютер</th>
                          <th class="px-2 py-2 font-semibold">Гость</th>
                          <th class="px-2 py-2 font-semibold">Когда</th>
                          <th class="px-2 py-2 font-semibold">Сыграно</th>
                          <th class="px-2 py-2 text-right font-semibold">Возврат</th>
                          <th class="px-4 py-2 text-right font-semibold">Итог</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-border">
                        <For each={list()}>
                          {(s) => (
                            <tr>
                              <td class="px-4 py-2.5 font-bold whitespace-nowrap">{s.pcName}</td>
                              <td class="max-w-40 truncate px-2 py-2.5 text-muted">{s.guestName || '—'}</td>
                              <td class="num px-2 py-2.5 whitespace-nowrap text-muted">
                                {dayClock(s.startedAt)}–{s.endedAt ? clock(s.endedAt) : '…'}
                              </td>
                              <td class="px-2 py-2.5 whitespace-nowrap">
                                {duration(s.playedMinutes)} <span class="text-[12px] text-faint">· {MODE[s.mode]}</span>
                              </td>
                              <td class="num px-2 py-2.5 text-right whitespace-nowrap text-out">{s.refund > 0 ? sum(s.refund) : ''}</td>
                              <td class="num px-4 py-2.5 text-right font-bold whitespace-nowrap">
                                {sum(s.charge ?? 0)}
                                <Show when={s.card > 0}>
                                  <span class="ml-1.5 text-[12px] font-medium text-card">{s.cash > 0 ? 'нал+карта' : 'карта'}</span>
                                </Show>
                              </td>
                            </tr>
                          )}
                        </For>
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </Match>
          </Switch>
        </Card>
      </Show>

      <Show when={tab() === 'journal'}>
        <Card title="Журнал действий">
          <Switch>
            <Match when={!journal()}>{loading}</Match>
            <Match when={journal()?.length === 0}>
              <Empty title="Журнал пуст" />
            </Match>
            <Match when={journal()}>
              {(list) => (
                <ul class="divide-y divide-border">
                  <For each={list()}>
                    {(e) => (
                      <li class="flex items-baseline gap-3 px-4 py-2.5 text-sm">
                        <span class="num w-24 shrink-0 text-[12px] text-muted">{dayClock(e.at)}</span>
                        <span class="min-w-0 flex-1">
                          {describe(e, pcName(e.pcId))}
                          <Show when={e.operator}>
                            <span class="block text-[12px] text-muted sm:hidden">{e.operator}</span>
                          </Show>
                        </span>
                        <span class="hidden max-w-32 shrink-0 truncate text-[12px] text-muted sm:block">{e.operator}</span>
                      </li>
                    )}
                  </For>
                </ul>
              )}
            </Match>
          </Switch>
        </Card>
      </Show>
    </div>
  );
}

const n = (v: unknown): number => (typeof v === 'number' ? v : 0);

/** Запись журнала — словами */
function describe(e: JournalEvent, pc: string): string {
  const d = e.data;
  switch (e.kind) {
    case 'pc.add':
      return `Добавлен компьютер ${typeof d.name === 'string' ? d.name : pc}`;
    case 'pc.pair':
      return `${pc}: программа подключена к кассе`;
    case 'pc.service':
      return d.on ? `${pc}: на обслуживании` : `${pc}: снова в работе`;
    case 'pc.remove':
      return `Компьютер убран из зала${pc ? ` (${pc})` : ''}`;
    case 'session.start':
      return d.mode === 'unlimited' ? `${pc}: старт без лимита` : `${pc}: старт на ${duration(n(d.minutes))}, ${sum(n(d.amount))}`;
    case 'session.extend':
      return `${pc}: продление на ${duration(n(d.minutes))}, ${sum(n(d.amount))}`;
    case 'session.pause':
      return `${pc}: пауза`;
    case 'session.resume':
      return `${pc}: продолжение`;
    case 'session.move':
      return `Пересадка на ${pc}`;
    case 'session.stop':
      return `${pc}: завершено, ${sum(n(d.charge))}${n(d.refund) > 0 ? `, возврат ${sum(n(d.refund))}` : ''}`;
    case 'session.expire':
      return `${pc}: время вышло`;
    case 'guest.add':
      return `Новый гость с балансом: ${String(d.guest ?? '')}`;
    case 'guest.topup':
      return `${String(d.guest ?? 'Гость')}: баланс пополнен на ${sum(n(d.amount))}${n(d.bonus) > 0 ? `, бонус ${sum(n(d.bonus))}` : ''}`;
    case 'guest.online':
      return `${String(d.guest ?? 'Гость')}: онлайн-пополнение ${sum(n(d.amount))}${n(d.bonus) > 0 ? `, бонус ${sum(n(d.bonus))}` : ''}`;
    case 'guest.online.link':
      return `${String(d.guest ?? 'Гость')}: QR на онлайн-пополнение ${sum(n(d.amount))}`;
    case 'bonus.rules':
      return 'Изменены правила бонуса за пополнение';
    case 'guest.payout':
      return `${String(d.guest ?? 'Гость')}: выдан остаток ${sum(n(d.amount))}`;
    case 'guest.access':
      return `${String(d.guest ?? 'Гость')}: ${d.active === false ? 'аккаунт закрыт' : d.pin ? 'изменён ПИН' : 'изменён доступ'}`;
    case 'guest.login':
      return `${pc}: ${String(d.guest ?? 'гость')} сел сам, по логину`;
    case 'guest.logout':
      return `${pc}: ${String(d.guest ?? 'гость')} закончил сам`;
    case 'shift.open':
      return `Смена открыта, в кассе ${sum(n(d.cashStart))}`;
    case 'shift.close':
      return `Смена сдана: пересчитано ${sum(n(d.cashCounted))}${n(d.discrepancy) ? `, расхождение ${signed(n(d.discrepancy))} сум` : ', касса сошлась'}`;
    default:
      return e.kind;
  }
}
