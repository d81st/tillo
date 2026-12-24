import { createEffect, createSignal, on, onCleanup, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { spinner } from '../../../shared/ui/classes';
import { steady, type SteadyTimes } from '../../../shared/ui/steady';

/**
 * Язык ожидания (учебник, глава 73): один знак — один смысл.
 *   кнопка          — линия по нижнему краю (button.solid.tsx)
 *   своё место      — прежнее бледнее и «Обновляю…» (Busy)
 *   данных ещё нет  — бледные строки (Skeleton)
 *   страница, запись — полоса у верхнего края (SiteLine); сервер молчит дольше 5 секунд — словами
 *   весь сайт       — вуаль со словами (SiteVeil, changeSite)
 */

/** Занято ли на самом деле → показывать ли сейчас */
export function createSteady(busy: () => boolean, times?: SteadyTimes): () => boolean {
  const [shown, setShown] = createSignal(false);
  const s = steady(setShown, times);
  createEffect(() => s.set(busy()));
  onCleanup(s.stop);
  return shown;
}

/* ---------- Нажатие ---------- */

const [asking, setAsking] = createSignal(0);
/** Пока человек отвечает в окне подтверждения, ждёт не он, а мы — кнопка под окном хода не показывает */
export async function whileAsking<T>(answer: Promise<T>): Promise<T> {
  setAsking((n) => n + 1);
  try {
    return await answer;
  } finally {
    setAsking((n) => n - 1);
  }
}

/**
 * Нажатие, которое показывает свой ход: обработчик вернул обещание — занято, пока оно не выполнится, и второй раз не нажать.
 * Поэтому `onClick={() => save()}`, а не `onClick={() => save()}`.
 */
export function createPress(handler: () => unknown): { working: () => boolean; click: (e: MouseEvent) => void } {
  const [working, setWorking] = createSignal(false);
  return {
    working: () => working() && !asking(),
    click: (e) => {
      if (working()) return;
      const r = (handler() as ((e: MouseEvent) => unknown) | undefined)?.(e);
      if (!(r instanceof Promise)) return;
      setWorking(true);
      void r.finally(() => setWorking(false));
    },
  };
}

/* ---------- Своё место ---------- */

const note = 'inline-flex items-center gap-2 rounded-full border border-border bg-popover px-4 py-2 text-[13px] font-semibold text-foreground shadow-[var(--shadow)]';

/** Сменили период, фильтр или день, а ответа ещё нет: прежнее на экране, но бледнее — чужие числа за новые не принять */
export function Busy(props: { on: boolean; text?: string; class?: string; children: JSX.Element }) {
  const shown = createSteady(() => props.on);
  return (
    <div class="relative min-w-0" data-slot="busy" aria-busy={shown() ? 'true' : undefined}>
      <Show when={shown()}>
        <p class="pointer-events-none absolute inset-0 z-10 m-0! flex animate-fade items-start justify-center pt-3" role="status">
          <span class={cn(note, 'sticky top-20')}>
            <i class={cn(spinner, 'size-3.5')} aria-hidden="true" />
            {props.text ?? 'Обновляю…'}
          </span>
        </p>
      </Show>
      <div class={cn('[transition:opacity_0.2s]', props.class, shown() && 'pointer-events-none opacity-45')}>{props.children}</div>
    </div>
  );
}

/* ---------- Страница и запись ---------- */

const [writing, setWriting] = createSignal(0);
/** Сервер записывает: полоса сверху видна, даже если кнопка уже ушла с экрана */
export async function whileWriting<T>(work: () => Promise<T>): Promise<T> {
  setWriting((n) => n + 1);
  try {
    return await work();
  } finally {
    setWriting((n) => n - 1);
  }
}

/** Полоса у верхнего края: открывается страница или сервер записывает. Растёт всё медленнее, в конце добегает */
export function SiteLine(props: { opening: boolean }) {
  const busy = () => props.opening || writing() > 0;
  const shown = createSteady(busy);
  const slow = createSteady(busy, { after: 5000, min: 1500 });
  const [phase, setPhase] = createSignal<'' | 'run' | 'end'>('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  createEffect(
    on(shown, (v) => {
      clearTimeout(timer);
      if (v) setPhase('run');
      else if (phase() === 'run') {
        setPhase('end');
        timer = setTimeout(() => setPhase(''), 320);
      }
    }),
  );
  onCleanup(() => clearTimeout(timer));
  return (
    <>
      <Show when={phase()}>
        <div class={cn('site-line', phase() === 'end' && 'end')} aria-hidden="true" />
      </Show>
      <Show when={slow()}>
        <p class="pointer-events-none fixed inset-x-0 top-3 z-[150] m-0! flex animate-fade justify-center px-4" role="status">
          <span class={note}>
            <i class={cn(spinner, 'size-3.5')} aria-hidden="true" />
            Сервер отвечает дольше обычного — ждём, нажимать ещё раз не нужно
          </span>
        </p>
      </Show>
    </>
  );
}

/* ---------- Весь сайт ---------- */

const [veil, setVeil] = createSignal<string | null>(null);
/** «Назад» достаёт страницу из памяти браузера вместе с вуалью — снять */
if (typeof window !== 'undefined') window.addEventListener('pageshow', (e) => e.persisted && setVeil(null));

/**
 * Поменять что-то на всём сайте под вуалью: выход, другой бизнес. Видна всегда, не меньше min мс, — иначе страница просто дёрнется.
 * reload — дальше страница откроется заново: вуаль остаётся до самого перехода.
 */
export async function changeSite<T>(text: string, work: () => Promise<T>, { min = 600, reload = false } = {}): Promise<T> {
  const since = performance.now();
  setVeil(text);
  let ok = false;
  try {
    const r = await work();
    ok = true;
    return r;
  } finally {
    if (!ok) setVeil(null);
    else if (!reload) {
      await new Promise((r) => setTimeout(r, Math.max(0, min - (performance.now() - since))));
      setVeil(null);
    }
  }
}

export function SiteVeil() {
  return (
    <Show when={veil()}>
      <div class="fixed inset-0 z-[200] flex animate-fade flex-col items-center justify-center gap-4 bg-[color-mix(in_srgb,var(--bg)_92%,transparent)] p-4 text-center" role="status">
        <StartSign />
        <p class="m-0! text-[18px] font-bold">{veil()}</p>
      </div>
    </Show>
  );
}

/** Тот же знак, что в index.html, пока едет код сайта: картинка не меняется, когда код приехал */
export const StartSign = () => <i class="start-sign" aria-hidden="true" />;
