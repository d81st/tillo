/** Мини-график накопленной выручки (плитка пульта, плитка отчёта): точки линии и классы */
export function sparkGeometry(values: number[]): { line: string; end: number[] } | null {
  if (values.length < 2) return null;
  let acc = 0;
  const pts = values.map((v) => (acc += v));
  const max = Math.max(1, ...pts);
  const xy = pts.map((v, i) => [(i / (pts.length - 1)) * 96, 34 - (v / max) * 30]);
  const line = xy.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  return { line, end: xy[xy.length - 1] };
}

export const sparkSvg = 'pointer-events-none absolute right-2.5 bottom-2.5 h-9 w-24 max-[1024px]:hidden @max-[300px]/kpi:static @max-[300px]/kpi:mt-1 @max-[300px]/kpi:self-end';
export const sparkFill = 'fill-[color-mix(in_srgb,var(--accent)_16%,transparent)]';
export const sparkLine = 'fill-none stroke-primary stroke-[1.6]';
export const sparkDot = 'fill-primary';
