import { rpc } from '@/shared/rpc';
import { liveData } from '@/solid/shared/hooks';

/**
 * ПК-зал: кассы, компьютеры, итоги дня, смены — один запрос на настройки и обе части пульта (учебник, главы 29 и 37).
 * О пропавшей кассе сервер сам не сообщит (запросов от неё просто нет), а занятость приходит в отметке «на связи» —
 * поэтому раз в 30 секунд перечитываем и при живом канале
 */
export const pcHall = liveData({ queryKey: ['pchall.overview'], fetch: () => rpc.pchall.overview(), topics: ['pc-hall'], pollMs: 30_000, refreshMs: 30_000 });
