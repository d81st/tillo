import { rpc } from '@/shared/rpc';
import { MONEY_TOPICS } from '@/shared/live.topics';
import { liveData } from '@/solid/shared/hooks';

/** Запросы «Смены» — для страницы и маршрута, который грузит их заранее (shifts.screen.ts, `prefetch`) */
export const currentShift = liveData({ queryKey: ['shifts.current'], fetch: () => rpc.shifts.current(), topics: MONEY_TOPICS, pollMs: 15000 });
/** Последние смены: владелец и администратор видят все, кассир — свои */
export const shiftHistory = liveData({ queryKey: ['shifts.list'], fetch: () => rpc.shifts.list({ limit: 20 }), topics: ['shifts'] });
