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

export function quoteStay(arrives: string, departs: string, weekday: number, weekend: number | null): { nights: number; weekendNights: number; amount: number } {
  const dates = stayNights(arrives, departs);
  let weekendNights = 0;
  let amount = 0;
  const weekRate = weekend != null && weekend > 0 ? weekend : null;
  for (const d of dates) {
    if (weekRate != null && isWeekendNight(d)) {
      weekendNights += 1;
      amount += weekRate;
    } else amount += weekday;
  }
  return { nights: dates.length, weekendNights, amount };
}

/** Конец для счёта при выезде: утром дня выезда ночь уже прожита, в день заезда берём одну ночь. */
export function checkoutEnd(arrives: string, today: string): string {
  return today <= arrives ? addDays(arrives, 1) : today;
}
