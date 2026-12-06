/**
 * «Отпечаток» фото для поиска одинаковых снимков: картинка уменьшается до
 * 16×16 серых точек. Отпечатки сравниваются по сходству (корреляции): у одной
 * и той же фотографии, пересохранённой, уменьшенной или чуть светлее, сходство
 * почти 1; у разных снимков заметно меньше. Обрезанное или снятое с другого
 * места фото одинаковым не считается.
 */
import { openImage } from './reports.photo.compress.js';

const SIDE = 16;

/** Сходство, начиная с которого фото считаются одинаковыми. */
export const DUPLICATE_MIN_SIMILARITY = 0.95;

/** Отпечаток — 256 яркостей (0–255) в base64. */
export async function photoFingerprint(image: Buffer): Promise<string> {
  const pixels = await openImage(image)
    .rotate()
    .grayscale()
    .resize(SIDE, SIDE, { fit: 'fill' })
    .raw()
    .toBuffer();
  return pixels.subarray(0, SIDE * SIDE).toString('base64');
}

/** Сходство двух отпечатков от −1 до 1 (корреляция яркостей). */
export function fingerprintSimilarity(a: string, b: string): number {
  const x = Buffer.from(a, 'base64');
  const y = Buffer.from(b, 'base64');
  if (x.length !== y.length || x.length === 0) return 0;
  const mean = (v: Buffer) => v.reduce((s, p) => s + p, 0) / v.length;
  const mx = mean(x);
  const my = mean(y);
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = (x[i] as number) - mx;
    const dy = (y[i] as number) - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  // Однотонные картинки: одинаковы, если одинаковы и яркости.
  if (vx === 0 || vy === 0) return vx === vy && Math.abs(mx - my) < 8 ? 1 : 0;
  return cov / Math.sqrt(vx * vy);
}

export const isDuplicatePhoto = (a: string, b: string) =>
  fingerprintSimilarity(a, b) >= DUPLICATE_MIN_SIMILARITY;
