import { rpc } from '@/shared/rpc';
import { liveData } from '@/solid/shared/hooks';

/**
 * Запросы «Столов» — одно описание на всех (учебник, глава 29): страница «Столы», части пульта (stations.live.ts)
 * и маршрут, который грузит данные заранее (`prefetch` в stations.screen.ts). Лёгкий файл: без экранного кода.
 */

/** Что меняет точки и сессии: старт, пауза, оплата, бар на столе */
export const SESSION_TOPICS = ['sessions', 'stations', 'sales'];

/** Точки зала с идущими сессиями; опрос раз в 10 секунд — только пока канал живых данных оборван */
export const stationsList = liveData({ queryKey: ['club.stations.list'], fetch: () => rpc.club.stations.list(), topics: SESSION_TOPICS, pollMs: 10000 });

/** План зала: этажи, комнаты и места точек */
export const hallPlan = liveData({ queryKey: ['club.plan.get'], fetch: () => rpc.club.plan.get(), topics: ['plan', 'stations'], pollMs: 60000 });
