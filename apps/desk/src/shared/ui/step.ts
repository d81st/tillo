/** Шаг к ближайшему кратному: 37 → «+5» → 40, «−5» → 35 (степперы React и Solid) */
export function stepTo(n: number, step: number, dir: 1 | -1): number {
  return dir > 0 ? Math.floor(n / step) * step + step : Math.ceil(n / step) * step - step;
}
