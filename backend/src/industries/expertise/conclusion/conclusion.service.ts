import { pool, query } from '../../../db/pool.js';
import { issueState, renderDocument, type IssueState } from '../../../core/documents/index.js';
import { listEmbeddable, readStoredBytes } from '../../../core/files/index.js';
import { contentHash } from '../../../core/lib/content-hash.js';
import type { Db } from '../../../core/lib/db.js';
import { HttpError } from '../../../middleware/errors.js';
import { can, type AuthUser } from '../../../middleware/auth.js';
import { caseMissing } from '../expertise.completeness.js';
import { fillDetails, repriceDetails, totalsOf } from '../valuation/index.js';
import { CONCLUSION_KIND } from './conclusion.kind.js';
import { PHOTO_SLOTS, buildScope, type ConclusionPhoto } from './conclusion.scope.js';

/** Заключение дела в Word: данные дела → метки бланка → ядро документов собирает по шаблону бизнеса */

interface Loaded {
  scope: () => Promise<Record<string, unknown>>;
  hash: string;
  number: string;
}

/**
 * Что попадает в документ и его отпечаток. Отпечаток считается по данным и по составу фото (не по байтам: они лежат
 * на складе и неизменны, у файла есть sha256), поэтому быстрый — по нему узнают «изменено после выдачи».
 */
async function load(db: Db, id: number): Promise<Loaded> {
  const { rows } = await db.query<{
    number: string; received_on: string; reported_on: string | null; car_model: string; car_year: number | null; plate: string; vin: string; mileage: number | null; owner_name: string; details: unknown; expert_name: string | null;
  }>(
    `SELECT c.number, to_char(c.received_on, 'YYYY-MM-DD') AS received_on, to_char(c.reported_on, 'YYYY-MM-DD') AS reported_on, c.car_model, c.car_year, c.plate, c.vin, c.mileage, c.owner_name, c.details, u.name AS expert_name
     FROM expertise_cases c LEFT JOIN expertise_experts u ON u.id = c.signer_id WHERE c.id = $1`,
    [id],
  );
  const r = rows[0];
  if (!r) throw new HttpError(404, 'Дело не найдено');
  const facts = { number: r.number, receivedOn: r.received_on, reportedOn: r.reported_on, carModel: r.car_model, carYear: r.car_year, plate: r.plate, vin: r.vin, mileage: r.mileage, ownerName: r.owner_name, expertName: r.expert_name ?? '' };
  const details = repriceDetails(fillDetails(r.details as never));
  const totals = totalsOf({ carYear: facts.carYear, mileage: facts.mileage, receivedOn: facts.receivedOn }, details);
  const images = await listEmbeddable(db, 'expertise_case', id, PHOTO_SLOTS);
  return {
    number: r.number,
    hash: contentHash({ facts, details, images: images.map((i) => [i.sha256, i.caption]) }),
    scope: async () => {
      const photos: ConclusionPhoto[] = await Promise.all(images.map(async (i) => ({ caption: i.caption, bytes: await readStoredBytes(i.storageKey) })));
      return buildScope(facts, details, totals, photos);
    },
  };
}

export interface ConclusionState extends IssueState {
  /** Заключение можно скачать: всё заполнено */
  ready: boolean;
}

/** Состояние заключения для карточки дела: выдавали ли и менялось ли после */
export async function conclusionState(db: Db, id: number, missingCount: number): Promise<ConclusionState> {
  const l = await load(db, id);
  return { ...(await issueState(db, CONCLUSION_KIND, id, l.hash)), ready: missingCount === 0 };
}

/** Безопасное имя файла: «Заключение_5-1_12_26.docx» */
const fileName = (number: string, id: number) => `Заключение_${(number || String(id)).replace(/[^\p{L}\p{N}.-]+/gu, '_')}.docx`;

/**
 * Скачать заключение. Только по полностью заполненному делу (иначе 409 со списком, чего не хватает). Обычное скачивание —
 * выдача: запоминается, и дальнейшие правки покажут «изменено после скачивания». `check` — проверка внутри офиса, не выдача.
 */
export async function downloadConclusion(id: number, user: AuthUser, opts: { check: boolean }): Promise<{ bytes: Buffer; name: string }> {
  const { rows } = await query<{ expert_id: number | null }>('SELECT expert_id FROM expertise_cases WHERE id = $1', [id]);
  const c = rows[0];
  // Чужое дело эксперту — «не найдено», как в списке дел
  if (!c || (!can(user, 'expertise.manage') && !(can(user, 'expertise.own') && c.expert_id === user.id))) throw new HttpError(404, 'Дело не найдено');
  const missing = await caseMissing(pool, id);
  if (missing.length) {
    const shown = missing.slice(0, 6).map((m) => m.label).join(', ');
    throw new HttpError(409, `Заключение заполнено не полностью: ${shown}${missing.length > 6 ? ` и ещё ${missing.length - 6}` : ''}`, 'NOT_COMPLETE');
  }
  const l = await load(pool, id);
  const out = await renderDocument({ kind: CONCLUSION_KIND, refId: id, hash: l.hash, data: l.scope, markIssued: !opts.check }, user);
  return { bytes: out.buffer, name: fileName(l.number, id) };
}

/** Отпечаток содержимого заключения сейчас (по данным дела и составу фото) — для «изменено после скачивания» в списке дел */
export async function currentHash(db: Db, id: number): Promise<string> {
  return (await load(db, id)).hash;
}
