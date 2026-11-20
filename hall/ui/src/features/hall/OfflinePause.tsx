import { useState } from 'react';
import { get, post } from '../../shared/api';
import { clock } from '../../shared/format';
import { useHall } from '../../shared/hall';
import { Button, Confirm, useAction, useToast } from '../../shared/ui';

/**
 * Отключение света: компьютеры погасли, а время в кассе идёт. Полоса появляется, когда есть компьютеры с идущим
 * временем без связи; кнопка ставит их на паузу с момента, когда они пропали. Сама касса паузу не ставит:
 * гость мог выдернуть кабель и играть дальше — поэтому решает кассир, глядя на зал.
 */

interface OfflineSession {
  sessionId: number;
  pcName: string;
  guestName: string;
  since: number | null;
}

export function OfflinePause() {
  const { data, refresh, serverNow } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [list, setList] = useState<OfflineSession[] | null>(null);
  const count = (data?.pcs ?? []).filter((p) => !p.online && p.session?.status === 'active').length;
  if (!count && !list) return null;

  const ago = (since: number) => Math.max(0, Math.round((serverNow() - since) / 60_000));
  const open = () => run(async () => setList(await get<OfflineSession[]>('/sessions/offline')));
  const pause = () =>
    run(async () => {
      if (!list?.length) return setList(null);
      const r = await post<{ paused: number }>('/sessions/pause-offline', { ids: list.map((x) => x.sessionId) });
      setList(null);
      toast.ok(r.paused ? `На паузе: ${r.paused}. Когда свет дадут — продолжите сессии на карте зала` : 'Ставить на паузу некого');
      await refresh();
    });

  return (
    <>
      {count > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-[12px] border border-warn/30 bg-warn-soft px-4 py-3">
          <div className="min-w-0 flex-1 text-sm text-warn">
            <b>Не на связи с идущим временем: {count}.</b> Если пропал свет — поставьте их на паузу, гости не потеряют минуты.
          </div>
          <Button variant="primary" size="sm" busy={busy && !list} onClick={() => void open()}>
            Пауза всем отключившимся
          </Button>
        </div>
      )}
      {list && (
        <Confirm
          title={list.length ? `Пауза: ${list.length}` : 'Все снова на связи'}
          text={
            list.length ? (
              <div className="space-y-2">
                <ul className="space-y-1">
                  {list.map((x) => (
                    <li key={x.sessionId} className="text-foreground">
                      <b>{x.pcName}</b>
                      {x.guestName && ` · ${x.guestName}`}
                      <span className="text-muted"> — {x.since ? `пропал в ${clock(x.since)} (${ago(x.since)} мин назад), пауза с этого момента` : 'пауза с этой минуты'}</span>
                    </li>
                  ))}
                </ul>
                <div>Только при отключении света. Если компьютер просто без сети, гость мог играть дальше — тогда паузу не ставьте.</div>
              </div>
            ) : (
              'Ставить на паузу некого.'
            )
          }
          confirmLabel={list.length ? 'Поставить на паузу' : 'Понятно'}
          busy={busy}
          onConfirm={() => void pause()}
          onCancel={() => setList(null)}
        />
      )}
    </>
  );
}
