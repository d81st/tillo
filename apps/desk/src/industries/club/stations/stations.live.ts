import { sharedLiveQuery } from '../../../solid/shared/hooks';
import { SESSION_TOPICS } from './components/SessionSheet.solid';
import type { Station } from './stations.types';
import * as stationsApi from './stations.api';

/**
 * Точки зала для частей пульта (доска, плитка, «Требует внимания», игры за день): один живой запрос на всех.
 * Старт, пауза, оплата на другой кассе — сразу; опрос раз в 10 секунд — только пока канал живых данных оборван.
 */
export const useLiveStations = sharedLiveQuery({ fetch: () => stationsApi.listStations<Station[]>(), topics: SESSION_TOPICS, pollMs: 10000 });
