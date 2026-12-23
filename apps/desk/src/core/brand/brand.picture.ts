import { shrinkImage } from '../files/shrinkImage';

/** Логотип: до 512 точек, прозрачность сохраняется. PNG, а не WebP: его читает и программа игрового ПК */
async function shrinkLogo(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const max of [512, 384, 256, 160]) {
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob && blob.size <= 380_000) return blob;
    }
  } finally {
    bitmap.close();
  }
  throw new Error('Не удалось подготовить логотип');
}

/** Картинка с телефона или компьютера → маленький файл, который быстро откроется у любого посетителя */
export async function brandPicture(kind: 'logo' | 'photo', file: File): Promise<File> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Нужна картинка: PNG, JPEG или WebP');
  let blob: Blob;
  try {
    blob = kind === 'logo' ? await shrinkLogo(file) : await shrinkImage(file, 900_000);
  } catch (e) {
    // Браузер не смог прочитать файл: у повреждённой картинки своя, непонятная человеку ошибка
    throw e instanceof DOMException ? new Error('Файл не читается как картинка — выберите другой') : e;
  }
  return new File([blob], kind, { type: blob.type });
}
