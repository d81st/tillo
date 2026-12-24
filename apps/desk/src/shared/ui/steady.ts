/**
 * Когда показывать «подождите» (учебник, глава 73): без мигания. Быстрый ответ не показываем вовсе — знак, мелькнувший на десятую долю секунды,
 * только пугает; а раз показали — держим столько, чтобы его успели заметить. Второе ожидание, начавшееся при видимом знаке, — то же самое.
 */
export interface SteadyTimes {
  /** Ждать дольше этого — показать, мс */
  after: number;
  /** Показали — не убирать раньше, мс */
  min: number;
}
const STEADY: SteadyTimes = { after: 150, min: 400 };

/** set() — занято ли сейчас на самом деле; show(true) — показать, show(false) — убрать */
export function steady(show: (on: boolean) => void, times: SteadyTimes = STEADY): { set: (busy: boolean) => void; stop: () => void } {
  let busy = false;
  let shown = false;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const turn = (on: boolean) => () => {
    shown = on;
    if (on) since = Date.now();
    show(on);
  };
  return {
    set(v) {
      if (v === busy) return;
      busy = v;
      clearTimeout(timer);
      if (busy && !shown) timer = setTimeout(turn(true), times.after);
      if (!busy && shown) timer = setTimeout(turn(false), Math.max(0, since + times.min - Date.now()));
    },
    stop: () => clearTimeout(timer),
  };
}
