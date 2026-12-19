import { FILE_TYPES } from './files.types.js';

/** Тип файла по первым байтам. null — не фото и не PDF: такие файлы не принимаем, что бы ни написал браузер */
export function detectMime(b: Buffer): keyof typeof FILE_TYPES | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

/** Имя файла для показа: без путей и управляющих знаков, не длиннее 120 знаков */
export function cleanName(raw: string | undefined, fallback: string): string {
  let name = raw ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    /* оставляем как пришло */
  }
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/]+/g, '_').trim().slice(0, 120);
  return name || fallback;
}
