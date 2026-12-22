import { useEffect, useState } from 'react';
import { get } from '../../shared/api';
import { clock, dayClock } from '../../shared/format';
import type { LinkHistory } from '../../shared/types';
import { Card, Chip, cn, Empty, useToast } from '../../shared/ui';
import { describeBreak, downTime, times } from './links';

const TONE = { out: 'text-out', warn: 'text-warn', muted: 'text-muted' };

/** История связи: у каких компьютеров она рвётся чаще и что происходило в зале */
export function LinksTab() {
  const toast = useToast();
  const [days, setDays] = useState(7);
  const [data, setData] = useState<LinkHistory | null>(null);
  const now = Date.now();

  useEffect(() => {
    get<LinkHistory>(`/links?days=${days}`).then(setData).catch(toast.error);
  }, [days, toast]);

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {([[1, 'Сутки'], [7, 'Неделя'], [30, 'Месяц']] as const).map(([d, label]) => (
          <Chip key={d} active={days === d} onClick={() => setDays(d)}>
            {label}
          </Chip>
        ))}
      </div>
      {!data ? (
        <div className="p-6 text-sm text-muted">Загрузка…</div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Card title="Где рвётся чаще" className="self-start">
            {data.worst.length === 0 ? (
              <Empty title="Обрывов не было" text="Компьютеры за это время связь не теряли." />
            ) : (
              <ul className="divide-y divide-border">
                {data.worst.map((w) => (
                  <li key={w.pc} className="flex items-baseline justify-between gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-0 truncate font-bold">{w.pc}</span>
                    <span className="shrink-0 text-right">
                      <span className={cn('font-semibold', w.drops >= 3 && 'text-warn')}>{times(w.drops)}</span>
                      <span className="block text-[12px] text-muted">
                        без связи {downTime(w.downMs)}
                        {w.withGuest > 0 && ` · при госте ${w.withGuest}`}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {data.worst.some((w) => w.drops >= 3) && <p className="border-t border-border px-4 py-3 text-[13px] text-muted">Рвётся у одного компьютера — поменяйте кабель, потом порт коммутатора.</p>}
            {data.together > 0 && <p className="border-t border-border px-4 py-3 text-[13px] text-muted">Общих обрывов: {data.together}. Они в счёт компьютеров не входят — дело в коммутаторе, роутере или питании.</p>}
          </Card>
          <Card title="Что происходило">
            {data.items.length === 0 ? (
              <Empty title="Записей нет" text="Здесь появится, когда компьютер пропал и когда вернулся." />
            ) : (
              <ul className="divide-y divide-border">
                {data.items.map((b, i) => {
                  const d = describeBreak(b);
                  return (
                    <li key={i} className="flex items-baseline gap-3 px-4 py-2.5 text-sm">
                      <span className="num w-24 shrink-0 text-[12px] text-muted">{dayClock(b.from)}</span>
                      <span className="min-w-0 flex-1">
                        <span className={cn(d.tone === 'muted' && 'text-muted')}>{d.title}</span>
                        {d.hint && <span className="block text-[12px] text-muted">{d.hint}</span>}
                      </span>
                      <span className="shrink-0 text-right">
                        <span className={cn('num text-[13px] font-semibold', TONE[d.tone])}>{downTime((b.to ?? now) - b.from)}</span>
                        <span className="block text-[12px] text-muted">{b.to === null ? 'не вернулся' : `до ${clock(b.to)}`}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
