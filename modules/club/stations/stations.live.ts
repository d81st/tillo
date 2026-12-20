import { sharedLiveQuery } from '@/solid/shared/hooks';
import { SESSION_TOPICS } from './components/SessionSheet.solid';
import { rpc } from '@/shared/rpc';

/**
 * Точки зала для частей пульта (доска, плитка, «Требует внимания», игры за день): один живой запрос на всех.
 * Старт, пауза, оплата на другой кассе — сразу; опрос раз в 10 секунд — только пока канал живых данных оборван.
 */
export const useLiveStations = sharedLiveQuery({ queryKey: ['club.stations.list'], fetch: () => rpc.club.stations.list(), topics: SESSION_TOPICS, pollMs: 10000 });
