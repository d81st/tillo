/**
 * Сборка экрана из модулей (ядро + модули, шаг 6): единственное место на экране, где оболочка встречается с отраслями.
 * Модуль описывает свои страницы, меню, значки и сводку в лёгком `<модуль>.screen.ts` (код страниц грузится лениво).
 * Новая отрасль — строка здесь; оболочка не меняется. Порядок — для «куда отправить роль сразу» (учёба раньше салона).
 * Вызывается явно (App.tsx): импорт ради побочного эффекта сборщик выбросил бы — файлы проекта помечены «без побочных
 * эффектов» (vite.config.ts), чтобы оболочка не тянула лишнее.
 */
import { registerScreen } from '../shared/screens';
import { coreScreen } from '../core/core.screen';
import { shiftsScreen } from '@modules/shifts/shifts.screen';
import { stationsScreen } from '../industries/club/stations/stations.screen';
import { bookingsScreen } from '../industries/club/bookings/bookings.screen';
import { tournamentsScreen } from '../industries/club/tournaments/tournaments.screen';
import { schoolScreen } from '../industries/school/school.screen';
import { salonScreen } from '../industries/salon/salon.screen';
import { cafeScreen } from '../industries/cafe/cafe.screen';
import { shopScreen } from '../industries/shop/shop.screen';
import { deliveryScreen } from '../industries/delivery/delivery.screen';
import { hotelScreen } from '../industries/hotel/hotel.screen';
import { pchallScreen } from '../industries/pchall/pchall.screen';
import { expertiseScreen } from '../industries/expertise/expertise.screen';

export function registerScreens() {
  for (const s of [coreScreen, shiftsScreen, stationsScreen, bookingsScreen, tournamentsScreen, schoolScreen, salonScreen, cafeScreen, shopScreen, deliveryScreen, hotelScreen, pchallScreen, expertiseScreen]) {
    registerScreen(s);
  }
}
