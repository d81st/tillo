import { cn } from '@/lib/utils';

/** Классы карточек и сетки столов — общие для экрана «Столы», пульта и настроек */

/** Сетка карточек точек: колонок столько, сколько влезает (с боковым меню на 1024–1279 — две) */
export const stationsGrid = 'grid grid-cols-[1fr] gap-2.5 min-[560px]:grid-cols-2 min-[900px]:grid-cols-3 lg:max-xl:grid-cols-2 min-[1500px]:grid-cols-4';
/** Пульт на телефоне: занятые точки — во всю ширину, свободные — плитками по две в ряд */
export const stationsGridCompact = 'grid grid-cols-2 gap-2.5 min-[900px]:grid-cols-3 lg:max-xl:grid-cols-2 min-[1500px]:grid-cols-4';
/** Значок точки в квадрате; цвет карточки задаёт состояние */
export const stIcon = 'grid size-10 flex-shrink-0 place-items-center rounded-[12px]';

export type State = 'free' | 'busy' | 'warn' | 'up' | 'paused';

/** Цвет состояния: полоска сверху (--st-c), рамка, значок — как на карте зала. У игры и паузы рамка не меняется при наведении */
const CARD: Record<State, string> = {
  free: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:rgba(52,194,111,0.55)] hover:border-border-strong',
  busy: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:var(--accent)] border-[color-mix(in_srgb,var(--accent)_45%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)]',
  warn: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:var(--debt)] border-money-debt hover:border-border-strong',
  up: 'bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] [--st-c:var(--out)] border-money-out hover:border-border-strong',
  paused:
    'bg-[repeating-linear-gradient(135deg,rgba(162,141,255,0.07)_0_10px,transparent_10px_20px)] [--st-c:var(--pause)] border-dashed border-pause hover:border-pause',
};
export const ICON: Record<State, string> = {
  free: 'bg-[var(--in-soft)] text-money-in',
  busy: 'bg-[var(--accent-soft)] text-primary',
  warn: 'bg-[var(--debt-soft)] text-money-debt',
  up: 'bg-[var(--out-soft)] text-money-out',
  paused: 'bg-[rgba(162,141,255,0.14)] text-pause',
};
export const card = (state: State) =>
  cn(
    '@container relative flex min-w-0 flex-col gap-2.5 overflow-hidden rounded-lg border border-border bg-card p-3',
    '[transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:transition-none',
    'animate-card-in nth-2:[animation-delay:30ms] nth-3:[animation-delay:60ms] nth-4:[animation-delay:90ms] nth-[n+5]:[animation-delay:120ms] motion-reduce:animate-none',
    "before:absolute before:inset-x-0 before:top-0 before:h-[3px] before:bg-[var(--st-c)] before:[transition:background_0.4s] before:content-['']",
    CARD[state],
  );
/** Шапка: значок, название, статус; в узкой карточке статус встаёт над названием */
export const head =
  "flex items-start gap-2.5 @max-[291px]:grid @max-[291px]:grid-cols-[40px_minmax(0,1fr)] @max-[291px]:items-start @max-[291px]:gap-x-2.5 @max-[291px]:gap-y-1 @max-[291px]:[grid-template-areas:'icon_badge'_'icon_main'] @max-[291px]:[&>[data-slot=badge]]:[grid-area:badge] @max-[291px]:[&>[data-slot=badge]]:justify-self-start";
export const stName = 'text-[16px] leading-[1.25] font-bold [overflow-wrap:break-word]';
export const meta = 'text-[13px] text-muted-foreground [overflow-wrap:anywhere]';
