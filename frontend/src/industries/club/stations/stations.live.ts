import { liveQuery } from '../../../shared/live';
import type { Station } from './stations.types';
import * as stationsApi from './stations.api';

/** Точки зала для частей пульта (табло, плитка, «Требует внимания», игры за день): один опрос на всех, раз в 10 секунд */
export const useLiveStations = liveQuery(() => stationsApi.listStations<Station[]>(), 10000);
