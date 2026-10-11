import { useEffect, useRef, useState, type ReactNode } from 'react';
import { formatNumber } from '../../shared/format';
import { Icon, type IconName } from '../../shared/icons';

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
    <button type="button" className={`dash-kpi rise ${tone ? `dash-kpi-${tone}` : ''}`} style={{ ['--i' as string]: i }} onClick={onClick}>
      <span className="dash-kpi-label">
        <Icon name={icon} size={16} />
        {label}
      </span>
      <span className="dash-kpi-value">{children}</span>
      {sub && <span className="dash-kpi-sub">{sub}</span>}
      {aside}
    </button>
  );
}

/** Панель дашборда: заголовок с необязательными действиями справа */
export function Panel({ title, icon, actions, children, className = '', i = 0 }: { title: string; icon?: IconName; actions?: ReactNode; children: ReactNode; className?: string; i?: number }) {
  return (
    <section className={`card dash-panel rise ${className}`} style={{ ['--i' as string]: i }}>
      <div className="dash-panel-head">
        <h2>
          {icon && <Icon name={icon} size={16} />}
          {title}
        </h2>
        {actions && <div className="dash-panel-actions">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Маленький график-линия накопленной выручки для плитки */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  let acc = 0;
  const pts = values.map((v) => (acc += v));
  const max = Math.max(1, ...pts);
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * 96, 34 - (v / max) * 30]);
  const line = xy.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const end = xy[xy.length - 1];
  return (
    <svg className="dash-spark" viewBox="0 0 96 36" aria-hidden="true">
      <path className="dash-spark-area" d={`${line} L96 36 L0 36 Z`} />
      <path className="dash-spark-line" d={line} />
      <circle className="dash-spark-dot" cx={end[0]} cy={end[1]} r={2.6} />
    </svg>
  );
}
