/**
 * Сборка модулей (ядро + модули отраслей). Единственное место, где ядро встречается с отраслями:
 * модули отдают свои части через index.ts, здесь они подключаются к ядру. Новая отрасль — строка здесь,
 * ядро не меняется. Каталог модулей (права, связи) — catalog/directions.ts.
 */
import { registerReportPart } from './core/reports/index.js';
import { registerBotSection, registerTelegramTick } from './core/telegram/index.js';
import { registerSaleHolder, registerSaleKeeper } from './core/sales/index.js';
import { longSessionTick, sessionSaleHolder, sessionsReport } from './industries/club/sessions/index.js';
import { bookingsReport } from './industries/club/bookings/index.js';
import { membershipsReport } from './industries/club/memberships/index.js';
import { tournamentsReport } from './industries/club/tournaments/index.js';
import { salonBot, salonRemind, salonReport, visitSaleHolder } from './industries/salon/index.js';
import { hotelArrival, hotelBot, hotelReport } from './industries/hotel/index.js';
import { schoolBot, schoolRemindTick, schoolReport } from './industries/school/index.js';
import { shopBot } from './industries/shop/index.js';
import { cafeReport } from './industries/cafe/index.js';
import { pchallReport, pchallSaleKeeper } from './industries/pchall/index.js';

let done = false;

/** Подключить части модулей к ядру (один раз за процесс) */
export function registerModules() {
  if (done) return;
  done = true;
  // Отчёты: каждая отрасль приносит свои цифры, срезы, строки кассы и раскрытия
  for (const part of [sessionsReport, bookingsReport, membershipsReport, tournamentsReport, salonReport, hotelReport, schoolReport, cafeReport, pchallReport]) {
    registerReportPart(part);
  }
  // Касса бара: чеки отраслей, куда кладут товар (стол клуба, визит салона)
  registerSaleHolder(sessionSaleHolder);
  registerSaleHolder(visitSaleHolder);
  registerSaleKeeper(pchallSaleKeeper);
  // Telegram-бот: разделы клиента (порядок — порядок кнопок в меню) и рассылки раз в 5 минут
  for (const section of [schoolBot, salonBot, shopBot, hotelBot]) registerBotSection(section);
  registerTelegramTick('салон: напоминания о записи', salonRemind);
  registerTelegramTick('гостиница: напоминание о заезде', hotelArrival);
  registerTelegramTick('клуб: долгие сессии владельцам', longSessionTick);
  registerTelegramTick('учебный центр: напоминание об оплате', schoolRemindTick);
}
