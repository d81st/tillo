import { createEffect, createSignal, For, Match, Show, Switch } from 'solid-js';
import { get } from '../../shared/api';
import { clock, dayClock, duration, sum } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { JournalEvent, SessionView } from '../../shared/types';
import { Card, Empty, Segmented, useToast } from '../../shared/ui';
import { describe } from './journal';
import { LinksTab } from './LinksTab';
import { SessionList } from './SessionList';

/** История: завершённые сессии и журнал действий — кто, что и когда сделал в зале, связь компьютеров */

type Tab = 'sessions' | 'journal' | 'links';

const MODE: Record<SessionView['mode'], string> = { time: 'время', amount: 'сумма', package: 'пакет', unlimited: 'без лимита' };

export function HistoryPage() {
  const toast = useToast();
  const { data } = useHall();
  const [tab, setTab] = createSignal<Tab>('sessions');
  const [sessions, setSessions] = createSignal<SessionView[] | null>(null);
  const [journal, setJournal] = createSignal<JournalEvent[] | null>(null);

  createEffect(() => {
    if (tab() === 'sessions') get<SessionView[]>('/sessions').then(setSessions).catch(toast.error);
    else if (tab() === 'journal') get<JournalEvent[]>('/journal').then(setJournal).catch(toast.error);
  });

  const pcName = (id: number | null) => data()?.pcs.find((p) => p.id === id)?.name ?? (id ? `ПК №${id}` : '');
  const loading = <div class="p-6 text-sm text-muted">Загрузка…</div>;

  return (
    <div class="space-y-4">
      <Segmented
        class="max-w-lg"
        value={tab()}
        onChange={setTab}
        options={[
          { value: 'sessions' as Tab, label: 'Сессии' },
          { value: 'journal' as Tab, label: 'Журнал' },
          { value: 'links' as Tab, label: 'Связь' },
        ]}
      />

      <Show when={tab() === 'links'}>
        <LinksTab />
      </Show>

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
