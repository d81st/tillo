/**
 * Фото с телефона — 3–8 МБ, документам столько не нужно: уменьшаем до JPEG (длинная сторона до 1920 точек) и
 * ужимаем качество, пока файл не уложится в лимит. Читаемость текста и повреждений на таких снимках сохраняется.
 */
export const MAX_PHOTO_BYTES = 1_500_000;

export async function shrinkImage(file: File, maxBytes = MAX_PHOTO_BYTES): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const [max, quality] of [[1920, 0.85], [1920, 0.75], [1600, 0.7], [1280, 0.65], [1024, 0.6]] as const) {
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Не удалось подготовить фото');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= maxBytes) return blob;
    }
  } finally {
    bitmap.close();
  }
  throw new Error('Фото слишком большое — снимите при меньшем разрешении');
}
