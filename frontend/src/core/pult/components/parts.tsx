import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatNumber } from '../../../shared/format';
import { Icon, type IconName } from '../../../shared/icons';

import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { sparkDot, sparkFill, sparkGeometry, sparkLine, sparkSvg } from '../pult.spark';

const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Число плавно «досчитывается» до нового значения — видно, что деньги пришли */
export function useCountUp(value: number | null, ms = 800): number | null {
  const [shown, setShown] = useState<number | null>(value === null ? null : 0);
  const cur = useRef(0);
  useEffect(() => {
    if (value === null) return;
    const from = cur.current;
    if (from === value || reduceMotion()) {
      cur.current = value;
      setShown(value);
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      const v = from + (value - from) * (1 - Math.pow(1 - k, 3));
      cur.current = v;
      setShown(v);
      if (k < 1) raf = requestAnimationFrame(step);
      else cur.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return shown;
}

export function CountUp({ value, suffix }: { value: number; suffix?: string }) {
  const v = useCountUp(value);
  return (
    <>
      {formatNumber(Math.round(v ?? 0))}
      {suffix && <small> {suffix}</small>}
    </>
  );
}

/** Появление блока пульта: подъём снизу, по очереди (--i — номер блока) */
export const rise = 'animate-rise [animation-delay:calc(var(--i,0)*50ms)] motion-reduce:animate-none';
/** «Всё спокойно»: серая плашка вместо пустого списка */
export const calm = 'rounded-md bg-surface-2 p-3.5 text-[13px] text-muted-foreground';
/** Шапка панели: заголовок слева, действия справа */
export const panelHead = 'flex flex-wrap items-center gap-2.5';
export const panelTitle =
  'mr-auto flex items-center gap-2 font-heading text-[13px] font-extrabold uppercase tracking-[0.06em] max-[601px]:font-sans';
export const panelActions = 'flex flex-wrap items-center gap-2';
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

/** Плитка табло: подпись, крупное число, пояснение; вся плитка — кнопка */
export function DashKpi({
  label,
  icon,
  children,
  sub,
  tone,
  onClick,
  aside,
  i = 0,
}: {
  label: string;
  icon: IconName;
  children: ReactNode;
  sub?: ReactNode;
  tone?: 'in' | 'out' | 'debt' | 'accent';
  onClick?: () => void;
  aside?: ReactNode;
  i?: number;
}) {
  return (
    <button type="button" className={kpiTile} style={{ ['--i' as string]: i }} onClick={onClick}>
      <span className={kpiLabel}>
        <Icon name={icon} size={16} />
        {label}
      </span>
      <span className={cn(kpiValue, tone && KPI_TONE[tone])}>{children}</span>
      {sub && <span className={kpiSub}>{sub}</span>}
      {aside}
    </button>
  );
}

/** Панель дашборда: заголовок с необязательными действиями справа */
export function Panel({ title, icon, actions, children, className = '', i = 0 }: { title: string; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string; i?: number }) {
  return (
    <Card asChild className={cn('flex min-w-0 flex-col gap-3', rise, className)}><section style={{ ['--i' as string]: i }}>
      <div className={panelHead}>
        <h2 className={panelTitle}>
          {icon && <Icon name={icon} size={16} />}
          {title}
        </h2>
        {actions && <div className={panelActions}>{actions}</div>}
      </div>
      {children}
    </section></Card>
  );
}

/** Маленький график-линия накопленной выручки для плитки: справа от текста, в узкой плитке — под ним; на планшете и телефоне скрыт */
export function Sparkline({ values }: { values: number[] }) {
  const g = sparkGeometry(values);
  if (!g) return null;
  return (
    <svg data-spark className={sparkSvg} viewBox="0 0 96 36" aria-hidden="true">
      <path className={sparkFill} d={`${g.line} L96 36 L0 36 Z`} />
      <path className={sparkLine} d={g.line} />
      <circle className={sparkDot} cx={g.end[0]} cy={g.end[1]} r={2.6} />
    </svg>
  );
}
