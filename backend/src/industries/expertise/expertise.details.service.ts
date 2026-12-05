import type { z } from 'zod';
import { pool, query } from '../../db/pool.js';
import { withTx } from '../../core/lib/db.js';
import { audit } from '../../core/lib/audit.js';
import { HttpError } from '../../middleware/errors.js';
import { can, type AuthUser } from '../../middleware/auth.js';
import { getCase, seesAll } from './expertise.service.js';
import type { ExpertiseCase } from './expertise.types.js';
import type { detailsPatchSchema, normsQuery } from './expertise.details.schema.js';
import { NORM_COLUMN_LABELS, fillDetails, normColumnFor, normKind, repriceDetails, totalsOf, type CaseDetails, type NormColumn, type Missing, type ReportTotals } from './valuation/index.js';
import { normTitleUz, normsBook } from './valuation/valuation.server.js';
import { caseMissing } from './expertise.completeness.js';
import { conclusionState, type ConclusionState } from './conclusion/conclusion.service.js';

/** Данные заключения по делу: автомобиль, оценка, повреждения, работы, запчасти, материалы. Суммы считает общий код (valuation) */

export interface ExpertiseDetail {
  case: ExpertiseCase;
  details: CaseDetails;
  totals: ReportTotals;
  /** Что ещё не заполнено; пусто — заключение полное */
  missing: Missing[];
  /** Заключение в Word: можно ли скачать, выдавали ли, менялось ли после */
  conclusion: ConclusionState;
  /** Можно ли менять данные: офис — всегда, эксперт — по своему делу; закрытое дело — только смотреть */
  canEdit: boolean;
}

const canEditDetails = (user: AuthUser, c: { expert_id: number | null; status: string }) =>
  c.status !== 'issued' && c.status !== 'cancelled' && (can(user, 'expertise.manage') || (can(user, 'expertise.own') && c.expert_id === user.id));

export async function getCaseDetail(id: number, user: AuthUser): Promise<ExpertiseDetail> {
  const base = await getCase(id, user);
  const { rows } = await query<{ details: Partial<CaseDetails> }>('SELECT details FROM expertise_cases WHERE id = $1', [id]);
  const details = repriceDetails(fillDetails(rows[0].details));
  const missing = await caseMissing(pool, id);
  return {
    case: base,
    details,
    totals: totalsOf({ carYear: base.carYear, mileage: base.mileage, receivedOn: base.receivedOn }, details),
    missing,
    conclusion: await conclusionState(pool, id, missing.length),
    canEdit: canEditDetails(user, { expert_id: base.expertId, status: base.status }),
  };
}

/**
 * Сохранить данные заключения (автосохранение: приходит только изменённое). Списки заменяются целиком; суммы работ с
 * нормо-часами пересчитывает сервер. Правят офис и назначенный эксперт, пока дело не закрыто.
 */
export async function saveCaseDetails(id: number, patch: z.infer<typeof detailsPatchSchema>, user: AuthUser): Promise<ExpertiseDetail> {
  await withTx(async (db) => {
    const cur = await db.query<{ expert_id: number | null; status: string; details: Partial<CaseDetails> }>('SELECT expert_id, status, details FROM expertise_cases WHERE id = $1 FOR UPDATE', [id]);
    const c = cur.rows[0];
    // Чужое дело эксперту — «не найдено», как в списке; закрытое — понятный отказ
    if (!c || (!seesAll(user) && c.expert_id !== user.id)) throw new HttpError(404, 'Дело не найдено');
    if (c.status === 'issued' || c.status === 'cancelled') throw new HttpError(400, 'Дело закрыто — менять нельзя', 'CLOSED');
    if (!canEditDetails(user, c)) throw new HttpError(403, 'Менять данные дела может офис или назначенный эксперт', 'FORBIDDEN');
    const b = patch.basics ?? {};
    const cols = { car_model: b.carModel, car_year: b.carYear, plate: b.plate, vin: b.vin, mileage: b.mileage, owner_name: b.ownerName };
    const set = Object.entries(cols).filter(([, v]) => v !== undefined);
    if (set.length) {
      await db.query(`UPDATE expertise_cases SET ${set.map(([k], i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [id, ...set.map(([, v]) => v)]);
    }
    if (patch.details && Object.keys(patch.details).length) {
      const next = repriceDetails({ ...fillDetails(c.details), ...patch.details } as CaseDetails);
      await db.query('UPDATE expertise_cases SET details = $2::jsonb, updated_at = now() WHERE id = $1', [id, JSON.stringify(next)]);
    }
    // В журнал — что менялось (названия полей), а не всё содержимое: заключение автосохраняется часто
    await audit(db, user.id, 'expertise.details', 'expertise_case', id, null, { basics: Object.keys(b), details: Object.keys(patch.details ?? {}) });
  });
  return getCaseDetail(id, user);
}

/* ---------- Нормы времени ---------- */

export interface NormItem {
  n: number;
  section: string;
  group: string;
  part: string;
  operation: string;
  kind: ReturnType<typeof normKind>;
  titleUz: string;
  hours: number;
}

const normItemsByColumn = new Map<NormColumn, Promise<NormItem[]>>();

function normItems(column: NormColumn): Promise<NormItem[]> {
  let items = normItemsByColumn.get(column);
  if (!items) {
    items = normsBook().then((book) =>
      Promise.all(
        book.norms
          .filter((n) => n.hours[column] !== undefined)
          .map(async ({ n, section, group, part, operation, hours }) => ({
            n,
            section,
            group,
            part,
            operation,
            kind: normKind({ n, group, part, operation }),
            titleUz: await normTitleUz({ n, part, operation }),
            hours: hours[column] as number,
          })),
      ),
    );
    normItemsByColumn.set(column, items);
  }
  return items;
}

/**
 * Нормы времени для модели: колонка сборника по модели и классу (аналог для моделей, которых в сборнике нет) или выбранная
 * вручную. `suggested` — подобранная автоматически, чтобы форма показала «по модели: …».
 */
export async function listNorms(q: z.infer<typeof normsQuery>) {
  const book = await normsBook();
  const suggested = normColumnFor(q.model, q.carClass);
  const choice = q.column ? { column: q.column, label: NORM_COLUMN_LABELS[q.column], byAnalog: false, manual: true } : suggested && { ...suggested, manual: false };
  if (!choice) return { column: null, label: null, byAnalog: false, manual: false, suggested: null, source: book.source, items: [] as NormItem[] };
  return { ...choice, suggested, source: book.source, items: await normItems(choice.column) };
}
