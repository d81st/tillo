import { createEffect, untrack } from 'solid-js';
import { useHall } from '../../shared/hall';
import { cn, useToast } from '../../shared/ui';
import { alertsBetween, snapshotOf, type AlertKind, type Snapshot } from './alerts';
import { play, saveSoundPrefs, soundOn, soundPrefs } from './sound';

/** Компьютер с плохим кабелем пропадает снова и снова: о нём же — не чаще раза в минуту */
const REPEAT_MS = 60_000;

/** Кнопка звука в шапке: она же следит за залом и звонит — в любом разделе, не только на карте зала */
export function HallAlerts() {
  const { data, offline } = useHall();
  const toast = useToast();
  let prev: Snapshot | null = null;
  const heard = new Map<string, number>();

  createEffect(() => {
    // Новый ответ сервера — новое время; остальное читаем без подписки
    if (data()?.now === undefined) return;
    untrack(() => {
      const next = data()!;
      const fresh = alertsBetween(prev, next).filter((a) => a.kind !== 'lost' || next.now - (heard.get(a.text) ?? -REPEAT_MS) >= REPEAT_MS);
      prev = snapshotOf(next);
      const kinds = new Set<AlertKind>();
      for (const a of fresh) {
        heard.set(a.text, next.now);
        if (soundOn(a.kind)) kinds.add(a.kind);
        // О вызове и потере связи на карте зала есть свои плашки; остальное — короткой строкой
        if (a.kind === 'end' || a.kind === 'self') toast.ok(a.text);
      }
      for (const k of kinds) void play(k);
    });
  });

  // Молчит сам сервер зала — тоже потеря связи. Когда он вернётся, прошлое не сравниваем: за это время изменилось всё
  createEffect(() => {
    if (!offline()) return;
    prev = null;
    if (untrack(() => soundOn('lost'))) void play('lost');
  });

  const label = () => (soundPrefs().on ? 'Звук включён — выключить' : 'Звук выключен — включить');
  return (
    <button
      type="button"
      onClick={() => {
        const on = !soundPrefs().on;
        saveSoundPrefs({ ...soundPrefs(), on });
        if (on) void play('self');
      }}
      title={label()}
      aria-label={label()}
      aria-pressed={soundPrefs().on}
      class={cn('grid size-10 place-items-center rounded-[10px] transition hover:bg-surface-2', soundPrefs().on ? 'text-muted hover:text-foreground' : 'text-warn')}
    >
      <svg viewBox="0 0 20 20" class="size-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M3 8v4h3l4 3.5v-11L6 8H3Z" />
        <path d={soundPrefs().on ? 'M13 7.5a3.5 3.5 0 0 1 0 5M15.2 5a7 7 0 0 1 0 10' : 'm13.5 8 4 4m0-4-4 4'} />
      </svg>
    </button>
  );
}
