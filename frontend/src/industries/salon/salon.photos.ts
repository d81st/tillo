/**
 * Сжимаем до JPEG ~150 КБ: фото хранятся в базе, а её место ограничено. Сначала 1080 px и качество 0.7,
 * потом ниже качество и меньше размер — пока снимок не уложится. Для формулы краски и «до/после» этого хватает.
 */
const TARGET_BYTES = 150_000;
export async function shrinkJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const [max, quality] of [[1080, 0.7], [1080, 0.6], [960, 0.55], [800, 0.5], [640, 0.5]] as const) {
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Не удалось подготовить фото');
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= TARGET_BYTES) return blob;
      if (blob && max === 640 && blob.size <= 500_000) return blob;
    }
  } finally {
    bitmap.close();
  }
  throw new Error('Фото слишком большое — снимите ближе или при меньшем разрешении');
}
