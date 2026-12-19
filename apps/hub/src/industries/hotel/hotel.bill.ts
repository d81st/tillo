/** Ночи проживания: дата заезда включается, дата выезда нет. Один день — одна ночь. */
export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function stayNights(arrives: string, departs: string): string[] {
  const end = departs > arrives ? departs : addDays(arrives, 1);
  const out: string[] = [];
  for (let d = arrives; d < end && out.length < 366; d = addDays(d, 1)) out.push(d);
  return out.length ? out : [arrives];
}

/** Пятница и суббота — ночи выходного. Дата уже в календаре клуба. */
export function isWeekendNight(ymd: string): boolean {
  const dow = new Date(`${ymd}T00:00:00Z`).getUTCDay();
  return dow === 5 || dow === 6;
}

/** Сезон перекрывает обычную цену номера. Если сезоны наезжают, берётся тот, что начался позже. */
export interface SeasonSpan {
  startsOn: string;
  endsOn: string;
  nightlyRate: number;
  weekendRate: number | null;
}

function seasonFor(ymd: string, seasons: SeasonSpan[]): SeasonSpan | undefined {
  return seasons
    .filter((s) => ymd >= s.startsOn && ymd <= s.endsOn)
    .sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0];
}

export function nightRate(ymd: string, weekday: number, weekend: number | null, seasons: SeasonSpan[] = []): number {
  const season = seasonFor(ymd, seasons);
  const base = season ? season.nightlyRate : weekday;
  const weekSource = season ? season.weekendRate : weekend;
  const week = weekSource != null && weekSource > 0 ? weekSource : null;
  if (week != null && isWeekendNight(ymd)) return week;
  return base;
}

export function quoteStay(
  arrives: string,
  departs: string,
  weekday: number,
  weekend: number | null,
  seasons: SeasonSpan[] = [],
): { nights: number; weekendNights: number; amount: number } {
  const dates = stayNights(arrives, departs);
  let weekendNights = 0;
  let amount = 0;
  for (const d of dates) {
    const season = seasonFor(d, seasons);
    const weekSource = season ? season.weekendRate : weekend;
    const week = weekSource != null && weekSource > 0 ? weekSource : null;
    if (week != null && isWeekendNight(d)) {
      weekendNights += 1;
      amount += week;
    } else amount += season ? season.nightlyRate : weekday;
  }
  return { nights: dates.length, weekendNights, amount };
}

/** Цена каждой ночи на момент брони: потом сезон можно поменять, счёт гостя не поедет. */
export function nightPrices(arrives: string, departs: string, weekday: number, weekend: number | null, seasons: SeasonSpan[]): Array<{ night: string; amount: number }> {
  return stayNights(arrives, departs).map((night) => ({ night, amount: nightRate(night, weekday, weekend, seasons) }));
}

/** Конец для счёта при выезде: утром дня выезда ночь уже прожита, в день заезда берём одну ночь. */
export function checkoutEnd(arrives: string, today: string): string {
  return today <= arrives ? addDays(arrives, 1) : today;
}
