import Docxtemplater from 'docxtemplater';
import ImageModule from 'docxtemplater-image-module-free';
import { imageSize } from 'image-size';
import PizZip from 'pizzip';
import { DocError } from './documents.error.js';

/**
 * Работа с файлом .docx: проверка загруженного шаблона и сборка документа по данным. Без базы и без сети.
 * Метки в шаблоне — как в docxtemplater: `{поле}`, повторяющиеся строки `{#список}…{/список}`, условия `{#есть}…{/есть}`.
 */

export const MAX_TEMPLATE_BYTES = 2 * 1024 * 1024;
const MAX_ENTRIES = 500;
/** Распакованный шаблон не больше этого: защита от «бомбы» — маленький файл, который при распаковке занимает гигабайты */
const MAX_UNPACKED_BYTES = 40 * 1024 * 1024;

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** Открыть .docx и убедиться, что это настоящий документ Word без макросов */
export function openDocx(bytes: Buffer): PizZip {
  if (bytes.length < 100 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new DocError('Это не файл Word (.docx)', 'TEMPLATE_INVALID');
  let zip: PizZip;
  try {
    zip = new PizZip(bytes);
  } catch {
    throw new DocError('Файл повреждён или это не .docx', 'TEMPLATE_INVALID');
  }
  const names = Object.keys(zip.files);
  if (names.length > MAX_ENTRIES) throw new DocError('В файле слишком много частей — это не обычный документ Word', 'TEMPLATE_INVALID');
  let unpacked = 0;
  for (const f of Object.values(zip.files)) {
    const size = (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize;
    unpacked += typeof size === 'number' ? size : 0;
  }
  if (unpacked > MAX_UNPACKED_BYTES) throw new DocError('Файл слишком большой после распаковки', 'TEMPLATE_INVALID');
  if (!zip.file('[Content_Types].xml') || !zip.file('word/document.xml')) throw new DocError('Это не документ Word (.docx): внутри нет текста документа', 'TEMPLATE_INVALID');
  if (names.some((n) => /vbaProject\.bin$/i.test(n))) throw new DocError('В шаблоне есть макросы — их загружать нельзя. Сохраните как обычный .docx', 'TEMPLATE_INVALID');
  return zip;
}

/** Ошибка разметки docxtemplater → понятный текст: какая метка и что с ней не так */
function friendly(e: unknown): DocError {
  const errs = (e as { properties?: { errors?: Array<{ properties?: { explanation?: string; xtag?: string; id?: string } }> } }).properties?.errors;
  if (Array.isArray(errs) && errs.length) {
    const lines = errs.slice(0, 5).map((x) => x.properties?.explanation ?? x.properties?.id ?? 'ошибка разметки');
    return new DocError(`В шаблоне ошибка в метках: ${lines.join('; ')}`, 'TEMPLATE_INVALID');
  }
  return new DocError('В шаблоне ошибка в метках: проверьте, что каждая { закрыта } и каждый {#список} закрыт {/список}', 'TEMPLATE_INVALID');
}

/** Сборка: что умеет шаблон сверх текста */
export interface RenderOptions {
  /**
   * Размеры места под картинку, px: `{%метка}` в шаблоне вставляет картинку (значение метки — байты изображения,
   * пустая строка — «нет картинки»). Картинка вписывается в это место с сохранением пропорций и без увеличения.
   */
  imageBox?: readonly [number, number];
}

/** Вписать картинку в рамку: пропорции сохраняются, маленькая не растягивается */
export function fitInBox(w: number, h: number, box: readonly [number, number]): [number, number] {
  const [bw, bh] = [Math.max(1, box[0]), Math.max(1, box[1])];
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return [bw, bh];
  if (Math.round(w) <= bw && Math.round(h) <= bh) return [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  const k = Math.min(bw / w, bh / h);
  return [Math.max(1, Math.floor(w * k)), Math.max(1, Math.floor(h * k))];
}

function imageModule(box: readonly [number, number], pool: Map<string, Buffer>): ImageModule {
  return new ImageModule({
    centered: false,
    fileType: 'docx',
    getImage: (token: string) => pool.get(token) ?? null,
    getSize: (img) => {
      try {
        const { width, height } = imageSize(img as Uint8Array);
        return fitInBox(width ?? 0, height ?? 0, box);
      } catch {
        return [box[0], box[1]];
      }
    },
  });
}

/**
 * Модуль картинок принимает в метке строку, а байты (объект) читает как уже готовую вставку — поэтому байты в данных
 * заменяются метками-ключами, а сами лежат в `pool` на время сборки.
 */
function tokenize(value: unknown, pool: Map<string, Buffer>): unknown {
  if (Buffer.isBuffer(value)) {
    const token = `img:${pool.size}`;
    pool.set(token, value);
    return token;
  }
  if (Array.isArray(value)) return value.map((v) => tokenize(v, pool));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, tokenize(v, pool)]));
  return value;
}

function make(zip: PizZip, nullGetter: (part: { value?: string }) => string, opts: RenderOptions = {}, pool = new Map<string, Buffer>()): Docxtemplater {
  try {
    return new Docxtemplater(zip, { paragraphLoop: true, linebreaks: true, nullGetter, ...(opts.imageBox ? { modules: [imageModule(opts.imageBox, pool)] } : {}) });
  } catch (e) {
    throw friendly(e);
  }
}

/** Собрать документ: данные подставляются в метки; чего в данных нет — пустое место */
export function renderDocx(template: Buffer, data: Record<string, unknown>, opts: RenderOptions = {}): Buffer {
  const pool = new Map<string, Buffer>();
  const doc = make(openDocx(template), () => '', opts, pool);
  try {
    doc.render(tokenize(data, pool) as Record<string, unknown>);
  } catch (e) {
    throw friendly(e);
  }
  return doc.getZip().generate({ type: 'nodebuffer', compression: 'DEFLATE' });
}

/**
 * Какие метки шаблона неизвестны. Шаблон собирается на образце данных; метка, которой в образце нет, — опечатка
 * или поле, которого документ не знает. Так опечатка находится при загрузке, а не в готовом документе клиента.
 */
export function unknownTags(template: Buffer, sample: Record<string, unknown>, opts: RenderOptions = {}): string[] {
  const unknown = new Set<string>();
  const doc = make(openDocx(template), (part) => {
    if (part.value) unknown.add(part.value);
    return '';
  }, opts);
  try {
    doc.render(sample);
  } catch (e) {
    throw friendly(e);
  }
  return [...unknown].sort();
}
