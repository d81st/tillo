import { sharedLiveQuery } from '@/solid/shared/hooks';
import { stationsList } from './stations.data';

/**
 * Точки зала для частей пульта (доска, плитка, «Требует внимания», игры за день): один живой запрос на всех,
 * то же описание, что у страницы «Столы».
 */
export const useLiveStations = sharedLiveQuery(stationsList);
