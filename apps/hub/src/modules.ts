/**
 * Сборка модулей (ядро + модули отраслей). Единственное место, где ядро встречается с отраслями:
 * модули отдают свои части через index.ts, здесь они подключаются к ядру. Новая отрасль — строка здесь,
 * ядро не меняется. Каталог модулей (права, связи) — catalog/directions.ts.
 */
import { registerReportPart } from './core/reports/index.js';
import { registerTrustSource } from './core/trust/index.js';
import { registerFileOwner } from './core/files/index.js';
import { registerStart } from './core/start/index.js';
import { registerNumberSeries } from './core/numbering/index.js';
import { registerDocumentKind } from './core/documents/index.js';
import { registerBotSection, registerTelegramTick } from './core/telegram/index.js';
import { registerSaleHolder, registerSaleKeeper, registerSaleOrigin } from './core/sales/index.js';
import { longSessionTick, sessionSaleHolder, sessionsReport, sessionsTrust } from '@modules/club/sessions/index.js';
import { bookingsReport, bookingsTrust } from '@modules/club/bookings/index.js';
import { membershipsReport, membershipsTrust } from '@modules/club/memberships/index.js';
import { tournamentsReport, tournamentsTrust } from '@modules/club/tournaments/index.js';
import { stationsStart } from '@modules/club/stations/index.js';
import { salonBot, salonRemind, salonReport, salonStart, visitSaleHolder } from '@modules/salon/index.js';
import { hotelArrival, hotelBot, hotelReport, hotelSaleOrigin, hotelStart } from '@modules/hotel/index.js';
import { schoolBot, schoolRemindTick, schoolReport, schoolStart } from '@modules/school/index.js';
import { shopBot, shopSaleOrigin, shopStart } from '@modules/shop/index.js';
import { cafeReport, cafeSaleOrigin, cafeStart } from '@modules/cafe/index.js';
import { pchallBillingUnit, pchallDemo, pchallReport, pchallSaleKeeper, pchallStart, pchallTrust } from '@modules/pchall/index.js';
import { registerBillingUnit } from './core/billing/billing.units.js';
import { conclusionKind, expertiseFiles, expertiseNumbers, expertiseReport } from '@modules/expertise/index.js';
import { registerDemoScenario } from './core/demo/index.js';
import { clubDemo } from '@modules/club/demo/index.js';

let done = false;

/** Подключить части модулей к ядру (один раз за процесс) */
export function registerModules() {
  if (done) return;
  done = true;
  // Отчёты: каждая отрасль приносит свои цифры, срезы, строки кассы и раскрытия
  for (const part of [sessionsReport, bookingsReport, membershipsReport, tournamentsReport, salonReport, hotelReport, schoolReport, cafeReport, pchallReport, expertiseReport]) {
    registerReportPart(part);
  }
  // Новый бизнес: с чего начать в каждой отрасли
  for (const p of [stationsStart, salonStart, cafeStart, shopStart, hotelStart, schoolStart, pchallStart]) registerStart(p);
  // Баллы доверия: условия отраслей (сессии, брони, абонементы, турниры, ПК-зал)
  for (const src of [sessionsTrust, bookingsTrust, membershipsTrust, tournamentsTrust, pchallTrust]) registerTrustSource(src);
  // Вложения: к чему отрасли разрешают прикладывать фото и документы
  registerFileOwner(expertiseFiles);
  // Нумерация: ряды номеров документов
  registerNumberSeries(expertiseNumbers);
  // Документы по шаблону: виды документов отраслей
  registerDocumentKind(conclusionKind);
  // Касса бара: чеки отраслей, куда кладут товар (стол клуба, визит салона)
  registerSaleHolder(sessionSaleHolder);
  registerSaleHolder(visitSaleHolder);
  registerSaleKeeper(pchallSaleKeeper);
  // Чеки, которые пробило дело отрасли: удалили чек — дело узнает (или не даст удалить)
  for (const o of [shopSaleOrigin, cafeSaleOrigin, hotelSaleOrigin]) registerSaleOrigin(o);
  // Подписка по модулям: за что платят сверх цены модуля (ПК-зал — за компьютеры)
  registerBillingUnit(pchallBillingUnit);
  // Telegram-бот: разделы клиента (порядок — порядок кнопок в меню) и рассылки раз в 5 минут
  for (const section of [schoolBot, salonBot, shopBot, hotelBot]) registerBotSection(section);
  registerTelegramTick('салон: напоминания о записи', salonRemind);
  registerTelegramTick('гостиница: напоминание о заезде', hotelArrival);
  registerTelegramTick('клуб: долгие сессии владельцам', longSessionTick);
  registerTelegramTick('учебный центр: напоминание об оплате', schoolRemindTick);
  // Демо-бизнесы для переговоров: каждая отрасль показывает себя своими функциями
  registerDemoScenario(clubDemo);
  registerDemoScenario(pchallDemo);
}
