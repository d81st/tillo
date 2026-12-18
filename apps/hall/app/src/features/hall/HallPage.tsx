import { createEffect, createMemo, createSignal, For, Show } from 'solid-js';
import type { Page } from '../../App';
import { post } from '../../shared/api';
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

export function HallPage(props: { go: (p: Page) => void }) {
  const { data, me, mismatch } = useHall();
  const [openId, setOpenId] = createSignal<number | null>(null);
  const [filter, setFilter] = createSignal<PcStatus | null>(null);
  const pcs = () => data()?.pcs ?? [];
  const open = createMemo(() => pcs().find((p) => p.id === openId()) ?? null);

  const counts = createMemo(() => {
    const c: Record<PcStatus, number> = { free: 0, busy: 0, paused: 0, service: 0, offline: 0 };
    for (const p of pcs()) c[p.status]++;
    return c;
  });
  const zones = createMemo(() => zonesOf(pcs()), undefined, { equals: (a, b) => a.length === b.length && a.every((z, i) => z === b[i]) });
  const calling = createMemo(() => pcs().filter((p) => p.callAt !== null));

  // Новый вызов — короткий звуковой сигнал (звук может быть закрыт, пока на экране не было нажатий: тогда просто тихо)
  let known = new Set<number>();
  createEffect(() => {
    const list = calling();
    const fresh = list.filter((p) => !known.has(p.id));
    known = new Set(list.map((p) => p.id));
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
  });

  return (
    <Show
      when={pcs().length > 0}
      fallback={
        <Empty
          title="В зале пока нет компьютеров"
          text={me.role === 'admin' ? 'Добавьте компьютеры и задайте цену часа — после этого здесь появится карта зала.' : 'Компьютеры добавляет администратор кассы.'}
          action={
            me.role === 'admin' ? (
              <Button variant="primary" onClick={() => props.go('settings')}>
                Открыть настройки
              </Button>
            ) : undefined
          }
        />
      }
    >
      <div class="space-y-5">
        <OfflinePause />
        <CallBanner calling={calling()} onOpen={setOpenId} />
        <div class="flex flex-wrap gap-2">
          <For each={ORDER.filter((s) => counts()[s] > 0 || s === 'free' || s === 'busy')}>
            {(s) => (
              <button
                type="button"
                onClick={() => setFilter(filter() === s ? null : s)}
                aria-pressed={filter() === s}
                class={cn('flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold transition', filter() === s ? 'border-accent bg-accent-soft text-foreground' : 'border-border bg-surface text-muted hover:text-foreground')}
              >
                <span class={cn('size-2 rounded-full', DOT[s])} />
                {STATUS_PLURAL[s]}
                <span class="num text-foreground">{counts()[s]}</span>
              </button>
            )}
          </For>
          <Show when={mismatch().size > 0}>
            <div class="flex h-10 items-center rounded-[10px] border border-warn/30 bg-warn-soft px-3 text-[13px] font-semibold text-warn">Проверьте компьютеры: {mismatch().size}</div>
          </Show>
        </div>

        <For each={zones()}>
          {(zone) => {
            const all = () => pcs().filter((p) => p.zone === zone);
            const list = () => all().filter((p) => !filter() || p.status === filter());
            return (
              <Show when={list().length > 0}>
                <section>
                  <div class="mb-2 flex items-baseline gap-2">
                    <h2 class="text-[15px] font-extrabold">{zoneName(zone)}</h2>
                    <span class="text-[13px] text-muted">
                      свободно {all().filter((p) => p.status === 'free').length} из {all().length}
                    </span>
                  </div>
                  <div class="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(132px,1fr))] sm:gap-2.5">
                    <For each={list()}>{(pc) => <PcTile pc={pc} warn={mismatch().has(pc.id)} onClick={() => setOpenId(pc.id)} />}</For>
                  </div>
                </section>
              </Show>
            );
          }}
        </For>

        <Show when={filter() && pcs().every((p) => p.status !== filter())}>
          <Empty title="Таких компьютеров сейчас нет" />
        </Show>

        {/* Другой компьютер — новая панель (как key в старом экране) */}
        <Show when={open()?.id} keyed>
          {(_id) => <PcPanel pc={open()!} onClose={() => setOpenId(null)} goShift={() => props.go('shift')} />}
        </Show>
      </div>
    </Show>
  );
}

const TILE: Record<PcStatus, string> = {
  free: 'border-in/35 bg-in-soft hover:border-in/70',
  busy: 'border-accent/40 bg-accent-soft hover:border-accent/80',
  paused: 'border-pause/40 bg-pause-soft hover:border-pause/80',
  service: 'border-warn/35 bg-warn-soft hover:border-warn/70',
  offline: 'border-dashed border-border bg-surface hover:border-border-strong',
};

function PcTile(props: { pc: PcView; warn: boolean; onClick: () => void }) {
  const tick = useTick(() => (props.pc.session ? 500 : 60_000));
  const { serverNow } = useHall();
  const s = () => props.pc.session;
  const left = () => {
    tick();
    const ses = s();
    return ses ? remainingOf(ses, serverNow()) : null;
  };
  const low = () => {
    const ses = s();
    const l = left();
    return !!ses && ses.status === 'active' && l !== null && l <= LOW_MS;
  };
  // Доля оставшегося времени — полоска внизу плитки
  const share = () => {
    const ses = s();
    const l = left();
    return ses && l !== null && ses.plannedMinutes ? Math.max(0, Math.min(1, l / (ses.plannedMinutes * 60_000))) : null;
  };

  return (
    <button
      type="button"
      onClick={() => props.onClick()}
      class={cn('relative flex h-[92px] flex-col justify-between overflow-hidden rounded-[12px] border px-3 py-2.5 text-left transition', low() ? 'border-warn/60 bg-warn-soft hover:border-warn' : TILE[props.pc.status], props.pc.callAt !== null && 'animate-blink border-accent ring-2 ring-accent')}
      aria-label={`${props.pc.name}, ${STATUS_LABEL[props.pc.status]}`}
    >
      <div class="flex items-start justify-between gap-1">
        <span class={cn('truncate text-[15px] leading-tight font-extrabold', props.pc.status === 'offline' && 'text-muted')}>{props.pc.name}</span>
        <Show when={props.warn} fallback={<Show when={s() && !props.pc.online}><span class="mt-1 size-2 shrink-0 rounded-full bg-out" title="Не на связи" /></Show>}>
          <span class="animate-blink grid size-5 shrink-0 place-items-center rounded-full bg-warn text-[12px] font-extrabold text-black" title="Компьютер показывает не то, что в кассе">
            !
          </span>
        </Show>
      </div>

      <Show
        when={s()}
        fallback={
          <div class={cn('text-[13px] font-semibold', props.pc.status === 'free' && 'text-in', props.pc.status === 'service' && 'text-warn', props.pc.status === 'offline' && (props.pc.wifiRefused ? 'text-warn' : 'text-faint'))}>
            {props.pc.status === 'offline' && !props.pc.paired ? 'не подключён' : props.pc.wifiRefused ? 'Wi-Fi — не принят' : STATUS_LABEL[props.pc.status]}
          </div>
        }
      >
        {(ses) => (
          <div class="min-w-0">
            <div class={cn('num text-xl leading-none font-bold', ses().status === 'paused' ? 'animate-blink text-pause' : low() ? 'text-warn' : 'text-foreground')}>{left() === null ? duration(ses().playedMinutes) : countdown(left()!)}</div>
            <div class="mt-1 truncate text-[12px] leading-tight text-muted">{ses().status === 'paused' ? 'пауза' : ses().guestName || (left() === null ? 'без лимита' : 'гость')}</div>
          </div>
        )}
      </Show>

      {/* Связь: по Wi-Fi или часто обрывается — видно сразу, чтобы проверить кабель до того, как гость пожалуется */}
      <Show when={props.pc.net === 'wifi' || props.pc.drops >= MANY_DROPS || props.pc.muted}>
        <span class="absolute right-2 bottom-2 flex gap-1">
          <Show when={props.pc.muted}>
            <span class="rounded-[6px] bg-black/30 px-1.5 py-0.5 text-[10px] font-bold text-muted" title="Звук выключен из кассы до конца сессии">
              без звука
            </span>
          </Show>
          <Show when={props.pc.net === 'wifi'}>
            <span class="rounded-[6px] bg-black/30 px-1.5 py-0.5 text-[10px] font-bold text-muted" title="Подключён по Wi-Fi — связь может обрываться, надёжнее кабель">
              Wi-Fi
            </span>
          </Show>
          <Show when={props.pc.drops >= MANY_DROPS}>
            <span class="rounded-[6px] bg-warn/20 px-1.5 py-0.5 text-[10px] font-bold text-warn" title={`Сегодня связь обрывалась ${props.pc.drops} раз — проверьте кабель и сеть`}>
              обрывов: {props.pc.drops}
            </span>
          </Show>
        </span>
      </Show>

      <Show when={share() !== null}>
        <span class="absolute inset-x-0 bottom-0 h-1 bg-black/25">
          <span class={cn('block h-full', s()?.status === 'paused' ? 'bg-pause' : low() ? 'bg-warn' : 'bg-accent')} style={{ width: `${share()! * 100}%` }} />
        </span>
      </Show>
    </button>
  );
}

/** Гость позвал администратора: плашка над картой зала, «Иду» отвечает и гасит вызов (гость увидит «администратор идёт») */
function CallBanner(props: { calling: PcView[]; onOpen: (id: number) => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const ack = (pc: PcView) =>
    post(`/pcs/${pc.id}/call/ack`)
      .then(() => refresh())
      .catch(toast.error);
  return (
    <Show when={props.calling.length > 0}>
      <div class="space-y-2" role="alert">
        <For each={props.calling}>
          {(pc) => (
            <div class="flex flex-wrap items-center gap-3 rounded-[12px] border border-accent bg-accent-soft px-4 py-2.5">
              <span class="text-sm font-bold">{pc.name} зовёт администратора</span>
              <span class="text-[13px] text-muted">{pc.session ? `играет ${pc.session.guestName || 'гость'}` : 'компьютер свободен'}</span>
              <span class="ml-auto flex gap-2">
                <Button size="sm" onClick={() => props.onOpen(pc.id)}>
                  Открыть
                </Button>
                <Button size="sm" variant="primary" onClick={() => void ack(pc)}>
                  Иду
                </Button>
              </span>
            </div>
          )}
        </For>
      </div>
    </Show>
  );
}
