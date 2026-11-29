/**
 * Сборка модулей (ядро + модули отраслей). Единственное место, где ядро встречается с отраслями:
 * модули отдают свои части через index.ts, здесь они подключаются к ядру. Новая отрасль — строка здесь,
 * ядро не меняется. Каталог модулей (права, связи) — catalog/directions.ts.
 */
import { registerReportPart } from './core/reports/index.js';
import { sessionsReport } from './industries/club/sessions/index.js';
import { bookingsReport } from './industries/club/bookings/index.js';
import { membershipsReport } from './industries/club/memberships/index.js';
import { tournamentsReport } from './industries/club/tournaments/index.js';
import { salonReport } from './industries/salon/index.js';
import { hotelReport } from './industries/hotel/index.js';
import { schoolReport } from './industries/school/index.js';
import { cafeReport } from './industries/cafe/index.js';
import { pchallReport } from './industries/pchall/index.js';

let done = false;

/** Подключить части модулей к ядру (один раз за процесс) */
export function registerModules() {
  if (done) return;
  done = true;
  // Отчёты: каждая отрасль приносит свои цифры, срезы, строки кассы и раскрытия
  for (const part of [sessionsReport, bookingsReport, membershipsReport, tournamentsReport, salonReport, hotelReport, schoolReport, cafeReport, pchallReport]) {
    registerReportPart(part);
  }
}
