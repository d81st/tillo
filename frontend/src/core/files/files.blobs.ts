import * as filesApi from './files.api';

/** Копии уже открытых картинок — в памяти вкладки (после перезагрузки и выхода пропадают); не больше 80 штук. Общие для React и Solid */
export const blobCache = new Map<number, Blob>();
export async function loadBlob(id: number): Promise<Blob> {
  const hit = blobCache.get(id);
  if (hit) return hit;
  const b = await filesApi.blob(id);
  blobCache.set(id, b);
  if (blobCache.size > 80) blobCache.delete(blobCache.keys().next().value!);
  return b;
}
