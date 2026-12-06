import type { z } from 'zod';
import type { Db } from '../../core/lib/db.js';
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
import { contentHash } from '../../core/lib/content-hash.js';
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
    canEdit: canEditDetails(user, { expert_id: base.expertUserId, status: base.status }),
  };
}

/**
 * Сохранить данные заключения (автосохранение: приходит только изменённое). Списки заменяются целиком; суммы работ с
 * нормо-часами пересчитывает сервер. Правят офис и назначенный эксперт, пока дело не закрыто.
 */
interface CaseRow {
  expert_id: number | null;
  status: string;
  details: Partial<CaseDetails>;
  car_model: string;
  car_year: number | null;
  plate: string;
  vin: string;
  mileage: number | null;
  owner_name: string;
}

const same = (a: unknown, b: unknown) => contentHash({ v: a ?? null }) === contentHash({ v: b ?? null });

/** Поля основных данных дела: ключ экрана → колонка */
const BASICS_COLUMN = { carModel: 'car_model', carYear: 'car_year', plate: 'plate', vin: 'vin', mileage: 'mileage', ownerName: 'owner_name' } as const;

/**
 * Какие из присылаемых полей с момента, когда их видел экран, изменил кто-то другой. Сравнивается значение в базе с тем,
 * что экран считал текущим (`base`): совпало — правок между не было. Поля без `base` не проверяются.
 */
async function editConflicts(db: Db, id: number, user: AuthUser, c: CaseRow, patch: z.infer<typeof detailsPatchSchema>): Promise<string[] & { who?: string }> {
  const out: string[] & { who?: string } = [];
  const base = patch.base;
  if (!base) return out;
  const current = repriceDetails(fillDetails(c.details)) as unknown as Record<string, unknown>;
  for (const key of Object.keys(patch.details ?? {})) {
    if (base.details && key in base.details && !same(current[key], base.details[key])) out.push(key);
  }
  for (const key of Object.keys(patch.basics ?? {}) as Array<keyof typeof BASICS_COLUMN>) {
    if (base.basics && key in base.basics && !same((c as unknown as Record<string, unknown>)[BASICS_COLUMN[key]], base.basics[key])) out.push(key);
  }
  if (out.length) {
    // Кто менял последним (для понятного сообщения); если не нашли — «другой пользователь»
    const { rows } = await db.query<{ full_name: string; same: boolean }>(
      `SELECT u.full_name, (a.user_id = $2) AS same FROM audit_log a JOIN users u ON u.id = a.user_id
       WHERE a.action = 'expertise.details' AND a.entity = 'expertise_case' AND a.entity_id = $1 ORDER BY a.id DESC LIMIT 1`,
      [id, user.id],
    );
    out.who = !rows[0] ? 'Эти данные уже изменил(а) другой пользователь' : rows[0].same ? 'Эти данные уже изменены с другого вашего устройства' : `Эти данные уже изменил(а) ${rows[0].full_name || 'другой пользователь'}`;
  }
  return out;
}

export async function saveCaseDetails(id: number, patch: z.infer<typeof detailsPatchSchema>, user: AuthUser): Promise<ExpertiseDetail> {
  await withTx(async (db) => {
    const cur = await db.query<CaseRow>(
      'SELECT expert_id, status, details, car_model, car_year, plate, vin, mileage, owner_name FROM expertise_cases WHERE id = $1 FOR UPDATE',
      [id],
    );
    const c = cur.rows[0];
    // Чужое дело эксперту — «не найдено», как в списке; закрытое — понятный отказ
    if (!c || (!seesAll(user) && c.expert_id !== user.id)) throw new HttpError(404, 'Дело не найдено');
    if (c.status === 'issued' || c.status === 'cancelled') throw new HttpError(400, 'Дело закрыто — менять нельзя', 'CLOSED');
    if (!canEditDetails(user, c)) throw new HttpError(403, 'Менять данные дела может офис или назначенный эксперт', 'FORBIDDEN');
    const conflicts = await editConflicts(db, id, user, c, patch);
    if (conflicts.length) {
      throw new HttpError(409, `${conflicts.who}: правка не сохранена, чтобы не затереть чужую`, 'EDIT_CONFLICT', [...conflicts].join(','));
    }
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

/* ---------- Подсказки запчастей по прошлым делам ---------- */

export interface PartSuggestion {
  name: string;
  /** Последняя цена: по этой модели, если такая запчасть уже была, иначе по любой */
  price: number;
  uses: number;
}

/**
 * Названия запчастей из прошлых заключений бизнеса — частые сверху — и цена: в первую очередь по той же модели, иначе
 * последняя по любой. Только подсказка: цену эксперт всё равно проверяет. Пока дел нет, список пуст.
 */
export async function listPartSuggestions(model: string): Promise<PartSuggestion[]> {
  const { rows } = await query<{ name: string; price: string; uses: string }>(
    `SELECT name, price, uses FROM (
       SELECT btrim(p->>'name') AS name, (p->>'price')::numeric AS price,
              count(*) OVER (PARTITION BY lower(btrim(p->>'name'))) AS uses,
              row_number() OVER (PARTITION BY lower(btrim(p->>'name')) ORDER BY (lower(c.car_model) = lower($1)) DESC, c.id DESC) AS rn
       FROM expertise_cases c, jsonb_array_elements(c.details->'parts') p
       WHERE btrim(coalesce(p->>'name', '')) <> '' AND (p->>'price') ~ '^[0-9]+$' AND (p->>'price')::numeric > 0
     ) t WHERE rn = 1 ORDER BY uses DESC, name LIMIT 40`,
    [model.trim()],
  );
  return rows.map((r) => ({ name: r.name, price: Number(r.price), uses: Number(r.uses) }));
}

/* ---------- История дела ---------- */

export interface CaseEvent {
  at: string;
  by: string;
  text: string;
}

const STATUS_RU: Record<string, string> = { new: 'принято', inspection: 'осмотр', in_work: 'готовим заключение', ready: 'готово к выдаче', issued: 'выдано', cancelled: 'отменено' };

/**
 * История дела для карточки (как «История» заключения в AvtoExpert Pro): принято, правки данных, статусы, оплата, скачивание
 * заключения. Подряд идущие сохранения данных одним человеком сливаются в одну строку «правил данные: N сохранений».
 */
export async function listCaseEvents(id: number, user: AuthUser): Promise<CaseEvent[]> {
  await getCase(id, user); // права и «чужое дело — не найдено»
  const { rows } = await query<{ created_at: Date; user_id: number | null; by: string | null; action: string; old_value: Record<string, unknown> | null; new_value: Record<string, unknown> | null }>(
    `SELECT a.created_at, a.user_id, COALESCE(NULLIF(u.full_name, ''), u.username) AS by, a.action, a.old_value, a.new_value
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
     WHERE a.entity_id = $1 AND ((a.entity = 'expertise_case' AND a.action LIKE 'expertise.%') OR (a.entity = 'document' AND a.new_value->>'kind' = 'expertise_conclusion'))
     ORDER BY a.id DESC LIMIT 300`,
    [id],
  );
  const out: Array<CaseEvent & { uid: number | null; saves: number; kind: string; first: Date }> = [];
  for (const r of rows.reverse()) {
    const by = r.by ?? 'система';
    const last = out.at(-1);
    if (r.action === 'expertise.details' && last?.kind === 'details' && last.uid === r.user_id) {
      last.saves += 1;
      last.at = r.created_at.toISOString();
      last.text = `Правил данные заключения (${last.saves} сохранений подряд)`;
      continue;
    }
    const text =
      r.action === 'expertise.create' ? 'Дело принято'
      : r.action === 'expertise.update' ? 'Изменил карточку дела'
      : r.action === 'expertise.details' ? 'Правил данные заключения'
      : r.action === 'expertise.status' ? `Статус: ${STATUS_RU[String(r.old_value?.status)] ?? '—'} → ${STATUS_RU[String(r.new_value?.status)] ?? '—'}`
      : r.action === 'expertise.pay' ? 'Принял оплату'
      : r.action === 'document.issue' ? 'Заключение скачано (выдано)'
      : r.action === 'document.download' ? 'Заключение скачано для проверки'
      : r.action;
    out.push({ at: r.created_at.toISOString(), by, text, uid: r.user_id, saves: 1, kind: r.action === 'expertise.details' ? 'details' : r.action, first: r.created_at });
  }
  return out.reverse().map(({ at, by, text }) => ({ at, by, text }));
}
