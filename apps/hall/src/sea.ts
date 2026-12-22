import { getAsset, isSea } from 'node:sea';
import type { UiSource } from './api.js';

/**
 * Касса одним файлом (TilloKassa.exe, Node SEA): экран кассы лежит внутри самого файла как «ресурсы» под именами ui/<имя>.
 * Обычный запуск (node, разработка) — не SEA: экран берётся из каталога app/dist.
 */
export const runsAsSingleFile = (): boolean => {
  try {
    return isSea();
  } catch {
    return false;
  }
};

export function seaUi(): UiSource | null {
  if (!runsAsSingleFile()) return null;
  return (name) => {
    try {
      return Buffer.from(getAsset(`ui/${name}`));
    } catch {
      return null;
    }
  };
}
