import { useEffect, useState } from 'react';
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
  const [tab, setTab] = useState<Tab>('sessions');
  const [sessions, setSessions] = useState<SessionView[] | null>(null);
  const [journal, setJournal] = useState<JournalEvent[] | null>(null);

  useEffect(() => {
    if (tab === 'sessions') get<SessionView[]>('/sessions').then(setSessions).catch(toast.error);
    else if (tab === 'journal') get<JournalEvent[]>('/journal').then(setJournal).catch(toast.error);
  }, [tab, toast]);

  const pcName = (id: number | null) => data?.pcs.find((p) => p.id === id)?.name ?? (id ? `ПК №${id}` : '');

  return (
    <div className="space-y-4">
      <Segmented
        className="max-w-lg"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'sessions' as Tab, label: 'Сессии' },
          { value: 'journal' as Tab, label: 'Журнал' },
          { value: 'links' as Tab, label: 'Связь' },
        ]}
      />

      {tab === 'links' && <LinksTab />}

      {tab === 'sessions' && (
        <Card title="Последние завершённые сессии">
          {!sessions ? (
            <div className="p-6 text-sm text-muted">Загрузка…</div>
          ) : sessions.length === 0 ? (
            <Empty title="Сессий ещё не было" />
          ) : (
            <>
              <div className="sm:hidden">
                <SessionList sessions={sessions} />
              </div>
              <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-[12px] text-muted">
                    <th className="px-4 py-2 font-semibold">Компьютер</th>
                    <th className="px-2 py-2 font-semibold">Гость</th>
                    <th className="px-2 py-2 font-semibold">Когда</th>
                    <th className="px-2 py-2 font-semibold">Сыграно</th>
                    <th className="px-2 py-2 text-right font-semibold">Возврат</th>
                    <th className="px-4 py-2 text-right font-semibold">Итог</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-2.5 font-bold whitespace-nowrap">{s.pcName}</td>
                      <td className="max-w-40 truncate px-2 py-2.5 text-muted">{s.guestName || '—'}</td>
                      <td className="num px-2 py-2.5 whitespace-nowrap text-muted">
                        {dayClock(s.startedAt)}–{s.endedAt ? clock(s.endedAt) : '…'}
                      </td>
                      <td className="px-2 py-2.5 whitespace-nowrap">
                        {duration(s.playedMinutes)} <span className="text-[12px] text-faint">· {MODE[s.mode]}</span>
                      </td>
                      <td className="num px-2 py-2.5 text-right whitespace-nowrap text-out">{s.refund > 0 ? sum(s.refund) : ''}</td>
                      <td className="num px-4 py-2.5 text-right font-bold whitespace-nowrap">
                        {sum(s.charge ?? 0)}
                        {s.card > 0 && <span className="ml-1.5 text-[12px] font-medium text-card">{s.cash > 0 ? 'нал+карта' : 'карта'}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          )}
        </Card>
      )}

      {tab === 'journal' && (
        <Card title="Журнал действий">
          {!journal ? (
            <div className="p-6 text-sm text-muted">Загрузка…</div>
          ) : journal.length === 0 ? (
            <Empty title="Журнал пуст" />
          ) : (
            <ul className="divide-y divide-border">
              {journal.map((e, i) => (
                <li key={i} className="flex items-baseline gap-3 px-4 py-2.5 text-sm">
                  <span className="num w-24 shrink-0 text-[12px] text-muted">{dayClock(e.at)}</span>
                  <span className="min-w-0 flex-1">
                    {describe(e, pcName(e.pcId))}
                    {e.operator && <span className="block text-[12px] text-muted sm:hidden">{e.operator}</span>}
                  </span>
                  <span className="hidden max-w-32 shrink-0 truncate text-[12px] text-muted sm:block">{e.operator}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}
