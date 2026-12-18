/** @jsxImportSource solid-js */
import { createEffect, createSignal, on, onCleanup, Show, type Accessor, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatNumber } from '../../../shared/format';
import { Icon, type IconName } from '../../../solid/shared/icons.solid';
import { Card } from '../../../solid/components/ui/parts.solid';
import { panelActions, panelHead, panelTitle, rise } from '../pult.classes';

const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Число плавно «досчитывается» до нового значения — видно, что деньги пришли (как useCountUp) */
export function createCountUp(value: Accessor<number | null>, ms = 800): Accessor<number | null> {
  const [shown, setShown] = createSignal<number | null>(value() === null ? null : 0);
  let cur = 0;
  let raf = 0;
  onCleanup(() => cancelAnimationFrame(raf));
  createEffect(
    on(value, (v) => {
      cancelAnimationFrame(raf);
      if (v === null) return;
      const from = cur;
      if (from === v || reduceMotion()) {
        cur = v;
        setShown(v);
        return;
      }
      const t0 = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / ms);
        const x = from + (v - from) * (1 - Math.pow(1 - k, 3));
        cur = x;
        setShown(x);
        if (k < 1) raf = requestAnimationFrame(step);
        else cur = v;
      };
      raf = requestAnimationFrame(step);
    }),
  );
  return shown;
}

export function CountUp(props: { value: number; suffix?: string }) {
  const v = createCountUp(() => props.value);
  return (
    <>
      {formatNumber(Math.round(v() ?? 0))}
      <Show when={props.suffix}>
        <small> {props.suffix}</small>
      </Show>
    </>
  );
}

/** «Всё спокойно»: серая плашка вместо пустого списка */
export const calm = 'rounded-md bg-surface-2 p-3.5 text-[13px] text-muted-foreground';
/** Подпись-легенда в шапке панели: цветной квадратик + слово */
export const legend =
  'inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-muted-foreground [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1.5';

const KPI_TONE = { in: 'text-money-in', out: 'text-money-out', debt: 'text-money-debt', accent: '' } as const;

const kpiTile = [
  'group/kpi @container/kpi relative flex min-w-0 flex-[1_1_165px] flex-col items-start gap-1 overflow-hidden rounded-lg border border-border bg-card px-4 pt-3.5 pb-3 text-left',
  '[transition:border-color_0.2s,transform_0.2s]',
  'hover:border-border-strong hover:[transform:translateY(-1px)] dark:hover:shadow-[0_10px_24px_-16px_rgba(0,0,0,0.9)] in-data-[theme=light]:hover:shadow-[0_10px_22px_-16px_rgba(22,34,56,0.45)] active:[transform:scale(0.99)]',
  'max-[1024px]:basis-[calc(50%-6px)] max-[601px]:p-3',
  rise,
].join(' ');
const kpiLabel = [
  'flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.05em] text-muted-foreground',
  'max-[601px]:block max-[601px]:max-w-full max-[601px]:truncate max-[601px]:text-[12.5px] max-[601px]:normal-case max-[601px]:tracking-normal',
  'max-[601px]:[&_.icon]:mr-1.5 max-[601px]:[&_.icon]:inline-block max-[601px]:[&_.icon]:align-[-3px]',
].join(' ');
const kpiValue =
  'whitespace-nowrap font-mono text-[24px] leading-[1.15] font-extrabold tracking-[-0.01em] tabular-nums max-[1024px]:text-[20px] max-[601px]:text-[19px] [&_small]:text-[14px] [&_small]:font-semibold [&_small]:text-muted-foreground';
const kpiSub =
  'text-[13px] text-muted-foreground group-has-[[data-spark]]/kpi:pr-[100px] @max-[300px]/kpi:pr-0! max-[1024px]:group-has-[[data-spark]]/kpi:pr-0 max-[601px]:line-clamp-2 max-[601px]:max-w-full max-[601px]:leading-[1.3]';

/** Плитка табло (как DashKpi): подпись, крупное число, пояснение; вся плитка — кнопка */
export function DashKpi(props: {
  label: string;
  icon: IconName;
  children: JSX.Element;
  sub?: JSX.Element;
  tone?: 'in' | 'out' | 'debt' | 'accent';
  onClick?: () => void;
  aside?: JSX.Element;
  i?: number;
}) {
  return (
    <button type="button" class={kpiTile} style={{ '--i': props.i ?? 0 }} onClick={() => props.onClick?.()}>
      <span class={kpiLabel}>
        <Icon name={props.icon} size={16} />
        {props.label}
      </span>
      <span class={cn(kpiValue, props.tone && KPI_TONE[props.tone])}>{props.children}</span>
      <Show when={props.sub}>
        <span class={kpiSub}>{props.sub}</span>
      </Show>
      {props.aside}
    </button>
  );
}

/** Панель дашборда (как Panel): заголовок с необязательными действиями справа */
export function Panel(props: { title: string; icon?: IconName; actions?: JSX.Element; children: JSX.Element; class?: string; i?: number }) {
  return (
    <Card as="section" class={cn('flex min-w-0 flex-col gap-3', rise, props.class)} style={{ '--i': props.i ?? 0 }}>
      <div class={panelHead}>
        <h2 class={panelTitle}>
          <Show when={props.icon}>
            <Icon name={props.icon!} size={16} />
          </Show>
          {props.title}
        </h2>
        <Show when={props.actions}>
          <div class={panelActions}>{props.actions}</div>
        </Show>
      </div>
      {props.children}
    </Card>
  );
}
