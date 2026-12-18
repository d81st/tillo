import { useEffect, useMemo, useRef, useState } from 'react';
import { post } from '../../shared/api';
import type { Page } from '../../App';
import { countdown, duration, zoneName } from '../../shared/format';
import { remainingOf, useHall, useTick, zonesOf } from '../../shared/hall';
import { MANY_DROPS, type PcStatus, type PcView } from '../../shared/types';
import { Button, cn, Empty, useToast } from '../../shared/ui';
import { STATUS_LABEL, STATUS_PLURAL } from './hall.text';
import { OfflinePause } from './OfflinePause';
import { PcPanel } from './PcPanel';

/** Карта зала: все компьютеры по зонам, время идёт на глазах */

const ORDER: PcStatus[] = ['free', 'busy', 'paused', 'service', 'offline'];
const LOW_MS = 5 * 60_000;

const DOT: Record<PcStatus, string> = {
  free: 'bg-in',
  busy: 'bg-accent',
  paused: 'bg-pause',
  service: 'bg-warn',
  offline: 'bg-faint',
};

export function HallPage({ go }: { go: (p: Page) => void }) {
  const { data, me, mismatch } = useHall();
  const [openId, setOpenId] = useState<number | null>(null);
  const [filter, setFilter] = useState<PcStatus | null>(null);
  const pcs = data?.pcs ?? [];
  const open = pcs.find((p) => p.id === openId) ?? null;

  const counts = useMemo(() => {
    const c: Record<PcStatus, number> = { free: 0, busy: 0, paused: 0, service: 0, offline: 0 };
    for (const p of pcs) c[p.status]++;
    return c;
  }, [pcs]);
  const zones = useMemo(() => zonesOf(pcs), [pcs]);
  const calling = pcs.filter((p) => p.callAt !== null);

  // Новый вызов — короткий звуковой сигнал (браузер может не разрешить звук, пока на странице не было нажатий: тогда просто тихо)
  const known = useRef(new Set<number>());
  useEffect(() => {
    const fresh = calling.filter((p) => !known.current.has(p.id));
    known.current = new Set(calling.map((p) => p.id));
    if (fresh.length === 0) return;
    try {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.5);
      osc.onended = () => void ctx.close();
    } catch {
      // без звука
    }
  }, [calling]);

  if (pcs.length === 0) {
    return (
      <Empty
        title="В зале пока нет компьютеров"
        text={me.role === 'admin' ? 'Добавьте компьютеры и задайте цену часа — после этого здесь появится карта зала.' : 'Компьютеры добавляет администратор кассы.'}
        action={
          me.role === 'admin' ? (
            <Button variant="primary" onClick={() => go('settings')}>
              Открыть настройки
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <OfflinePause />
      <CallBanner calling={calling} onOpen={setOpenId} />
      <div className="flex flex-wrap gap-2">
        {ORDER.filter((s) => counts[s] > 0 || s === 'free' || s === 'busy').map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setFilter(filter === s ? null : s)}
            aria-pressed={filter === s}
            className={cn('flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold transition', filter === s ? 'border-accent bg-accent-soft text-foreground' : 'border-border bg-surface text-muted hover:text-foreground')}
          >
            <span className={cn('size-2 rounded-full', DOT[s])} />
            {STATUS_PLURAL[s]}
            <span className="num text-foreground">{counts[s]}</span>
          </button>
        ))}
        {mismatch.size > 0 && <div className="flex h-10 items-center rounded-[10px] border border-warn/30 bg-warn-soft px-3 text-[13px] font-semibold text-warn">Проверьте компьютеры: {mismatch.size}</div>}
      </div>

      {zones.map((zone) => {
        const list = pcs.filter((p) => p.zone === zone && (!filter || p.status === filter));
        if (list.length === 0) return null;
        const all = pcs.filter((p) => p.zone === zone);
        return (
          <section key={zone}>
            <div className="mb-2 flex items-baseline gap-2">
              <h2 className="text-[15px] font-extrabold">{zoneName(zone)}</h2>
              <span className="text-[13px] text-muted">
                свободно {all.filter((p) => p.status === 'free').length} из {all.length}
              </span>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(132px,1fr))] sm:gap-2.5">
              {list.map((pc) => (
                <PcTile key={pc.id} pc={pc} warn={mismatch.has(pc.id)} onClick={() => setOpenId(pc.id)} />
              ))}
            </div>
          </section>
        );
      })}

      {filter && pcs.every((p) => p.status !== filter) && <Empty title="Таких компьютеров сейчас нет" />}

      {open && <PcPanel key={open.id} pc={open} onClose={() => setOpenId(null)} goShift={() => go('shift')} />}
    </div>
  );
}

const TILE: Record<PcStatus, string> = {
  free: 'border-in/35 bg-in-soft hover:border-in/70',
  busy: 'border-accent/40 bg-accent-soft hover:border-accent/80',
  paused: 'border-pause/40 bg-pause-soft hover:border-pause/80',
  service: 'border-warn/35 bg-warn-soft hover:border-warn/70',
  offline: 'border-dashed border-border bg-surface hover:border-border-strong',
};

function PcTile({ pc, warn, onClick }: { pc: PcView; warn: boolean; onClick: () => void }) {
  useTick(pc.session ? 500 : 60_000);
  const { serverNow } = useHall();
  const s = pc.session;
  const left = s ? remainingOf(s, serverNow()) : null;
  const low = !!s && s.status === 'active' && left !== null && left <= LOW_MS;
  // Доля оставшегося времени — полоска внизу плитки
  const share = s && left !== null && s.plannedMinutes ? Math.max(0, Math.min(1, left / (s.plannedMinutes * 60_000))) : null;

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('relative flex h-[92px] flex-col justify-between overflow-hidden rounded-[12px] border px-3 py-2.5 text-left transition', low ? 'border-warn/60 bg-warn-soft hover:border-warn' : TILE[pc.status], pc.callAt !== null && 'animate-blink border-accent ring-2 ring-accent')}
      aria-label={`${pc.name}, ${STATUS_LABEL[pc.status]}`}
    >
      <div className="flex items-start justify-between gap-1">
        <span className={cn('truncate text-[15px] leading-tight font-extrabold', pc.status === 'offline' && 'text-muted')}>{pc.name}</span>
        {warn ? (
          <span className="animate-blink grid size-5 shrink-0 place-items-center rounded-full bg-warn text-[12px] font-extrabold text-black" title="Компьютер показывает не то, что в кассе">
            !
          </span>
        ) : s && !pc.online ? (
          <span className="mt-1 size-2 shrink-0 rounded-full bg-out" title="Не на связи" />
        ) : null}
      </div>

      {s ? (
        <div className="min-w-0">
          <div className={cn('num text-xl leading-none font-bold', s.status === 'paused' ? 'animate-blink text-pause' : low ? 'text-warn' : 'text-foreground')}>{left === null ? duration(s.playedMinutes) : countdown(left)}</div>
          <div className="mt-1 truncate text-[12px] leading-tight text-muted">{s.status === 'paused' ? 'пауза' : s.guestName || (left === null ? 'без лимита' : 'гость')}</div>
        </div>
      ) : (
        <div className={cn('text-[13px] font-semibold', pc.status === 'free' && 'text-in', pc.status === 'service' && 'text-warn', pc.status === 'offline' && (pc.wifiRefused ? 'text-warn' : 'text-faint'))}>
          {pc.status === 'offline' && !pc.paired ? 'не подключён' : pc.wifiRefused ? 'Wi-Fi — не принят' : STATUS_LABEL[pc.status]}
        </div>
      )}

      {/* Связь: по Wi-Fi или часто обрывается — видно сразу, чтобы проверить кабель до того, как гость пожалуется */}
      {(pc.net === 'wifi' || pc.drops >= MANY_DROPS || pc.muted) && (
        <span className="absolute right-2 bottom-2 flex gap-1">
          {pc.muted && (
            <span className="rounded-[6px] bg-black/30 px-1.5 py-0.5 text-[10px] font-bold text-muted" title="Звук выключен из кассы до конца сессии">
              без звука
            </span>
          )}
          {pc.net === 'wifi' && (
            <span className="rounded-[6px] bg-black/30 px-1.5 py-0.5 text-[10px] font-bold text-muted" title="Подключён по Wi-Fi — связь может обрываться, надёжнее кабель">
              Wi-Fi
            </span>
          )}
          {pc.drops >= MANY_DROPS && (
            <span className="rounded-[6px] bg-warn/20 px-1.5 py-0.5 text-[10px] font-bold text-warn" title={`Сегодня связь обрывалась ${pc.drops} раз — проверьте кабель и сеть`}>
              обрывов: {pc.drops}
            </span>
          )}
        </span>
      )}

      {share !== null && (
        <span className="absolute inset-x-0 bottom-0 h-1 bg-black/25">
          <span className={cn('block h-full', s?.status === 'paused' ? 'bg-pause' : low ? 'bg-warn' : 'bg-accent')} style={{ width: `${share * 100}%` }} />
        </span>
      )}
    </button>
  );
}

/** Гость позвал администратора: плашка над картой зала, «Иду» отвечает и гасит вызов (гость увидит «администратор идёт») */
function CallBanner({ calling, onOpen }: { calling: PcView[]; onOpen: (id: number) => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  if (calling.length === 0) return null;
  const ack = (pc: PcView) =>
    post(`/pcs/${pc.id}/call/ack`)
      .then(() => refresh())
      .catch(toast.error);
  return (
    <div className="space-y-2" role="alert">
      {calling.map((pc) => (
        <div key={pc.id} className="flex flex-wrap items-center gap-3 rounded-[12px] border border-accent bg-accent-soft px-4 py-2.5">
          <span className="text-sm font-bold">{pc.name} зовёт администратора</span>
          <span className="text-[13px] text-muted">{pc.session ? `играет ${pc.session.guestName || 'гость'}` : 'компьютер свободен'}</span>
          <span className="ml-auto flex gap-2">
            <Button size="sm" onClick={() => onOpen(pc.id)}>
              Открыть
            </Button>
            <Button size="sm" variant="primary" onClick={() => void ack(pc)}>
              Иду
            </Button>
          </span>
        </div>
      ))}
    </div>
  );
}
