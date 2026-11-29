import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';
import type { Db } from './db.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Границы периода [from, to) по дням клуба (часовой пояс клуба), даты включительно */
export async function businessDayRange(db: Db, fromDate: string, toDate: string): Promise<{ from: Date; to: Date }> {
  if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate)) {
    throw new HttpError(400, 'Укажите from и to в формате YYYY-MM-DD');
  }
  if (toDate < fromDate) throw new HttpError(400, 'Дата «по» раньше даты «с»');
  const { rows } = await db.query<{ f: Date; t: Date; days: number }>(
    `SELECT ($1::date::timestamp AT TIME ZONE $3) AS f,
            (($2::date + 1)::timestamp AT TIME ZONE $3) AS t,
            ($2::date - $1::date) AS days`,
    [fromDate, toDate, config.businessTimezone],
  );
  if (rows[0].days > 366) throw new HttpError(400, 'Период — максимум год');
  return { from: new Date(rows[0].f), to: new Date(rows[0].t) };
}
