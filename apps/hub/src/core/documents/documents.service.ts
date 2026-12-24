import { createHash } from 'node:crypto';
import { pool, query } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { audit } from '../lib/audit.js';
import type { Db } from '../lib/db.js';
import { documentCache } from './documents.cache.js';
import { DocError } from './documents.error.js';
import { MAX_TEMPLATE_BYTES } from './documents.limits.js';
import { getKind, listKinds } from './documents.kinds.js';
import type { IssueState, TemplateView } from './documents.types.js';

/** Ошибки движка → ответы API: плохой шаблон — 400, слишком частые сборки — 429 */
async function asHttp<T>(fn: () => T | Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof DocError) throw new HttpError(e.code === 'RATE_LIMIT' ? 429 : 400, e.message, e.code);
    throw e;
  }
}

/** Библиотеки Word — по требованию: сервер запускается без них, документы собирают несколько раз в день */
const docx = () => import('./documents.docx.js');

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

interface Current {
  source: 'custom' | 'default' | 'none';
  name: string | null;
  bytes: Buffer | null;
  sha: string | null;
  version: number;
  size: number | null;
  uploadedAt: string | null;
  uploadedBy: string | null;
}

/** Шаблон, по которому сейчас собирается документ: свой у бизнеса или стандартный от отрасли */
async function currentTemplate(db: Db, kindKey: string): Promise<Current> {
  const k = getKind(kindKey);
  const { rows } = await db.query<{ name: string; content: Buffer; sha256: string; version: number; size: number; uploaded_at: Date; by: string | null }>(
    `SELECT t.name, t.content, t.sha256, t.version, t.size, t.uploaded_at, u.full_name AS by
     FROM document_templates t LEFT JOIN users u ON u.id = t.uploaded_by
     WHERE t.business_id = app_business_id() AND t.kind = $1`,
    [kindKey],
  );
  const r = rows[0];
  if (r) return { source: 'custom', name: r.name, bytes: r.content, sha: r.sha256, version: r.version, size: r.size, uploadedAt: r.uploaded_at.toISOString(), uploadedBy: r.by };
  const def = k.defaultTemplate ? await k.defaultTemplate() : null;
  if (def) return { source: 'default', name: null, bytes: def, sha: sha(def), version: 0, size: def.length, uploadedAt: null, uploadedBy: null };
  return { source: 'none', name: null, bytes: null, sha: null, version: 0, size: null, uploadedAt: null, uploadedBy: null };
}

const visible = (user: AuthUser) => listKinds().filter((k) => user.modules.includes(k.module));

function ownKind(user: AuthUser, key: string) {
  const k = getKind(key);
  if (!user.modules.includes(k.module)) throw new HttpError(404, 'Такого документа нет');
  return k;
}

async function view(db: Db, kindKey: string): Promise<TemplateView> {
  const k = getKind(kindKey);
  const c = await currentTemplate(db, kindKey);
  return { kind: k.key, label: k.label, source: c.source, name: c.name, size: c.size, version: c.version, uploadedAt: c.uploadedAt, uploadedBy: c.uploadedBy, fields: k.fields };
}

export const listTemplates = (user: AuthUser): Promise<TemplateView[]> => Promise.all(visible(user).map((k) => view(pool, k.key)));

/**
 * Загрузить свой шаблон. Проверяется всё до сохранения: настоящий .docx без макросов, размер, исправные метки и
 * отсутствие неизвестных полей (опечатка в метке иначе всплыла бы пустым местом в документе клиента).
 */
export async function saveTemplate(kindKey: string, name: string, bytes: Buffer, user: AuthUser): Promise<TemplateView> {
  const k = ownKind(user, kindKey);
  if (bytes.length > MAX_TEMPLATE_BYTES) throw new HttpError(400, `Шаблон больше ${MAX_TEMPLATE_BYTES / 1024 / 1024} МБ`, 'TEMPLATE_INVALID');
  const unknown = await asHttp(async () => (await docx()).unknownTags(bytes, k.sample, { imageBox: k.imageBox }));
  if (unknown.length) {
    const shown = unknown.slice(0, 8).map((t) => `{${t}}`).join(', ');
    throw new HttpError(400, `В шаблоне есть метки, которых документ не знает: ${shown}${unknown.length > 8 ? ` и ещё ${unknown.length - 8}` : ''}. Проверьте написание по списку полей`, 'TEMPLATE_UNKNOWN_FIELDS');
  }
  const before = await currentTemplate(pool, kindKey);
  await query(
    `INSERT INTO document_templates (business_id, kind, name, size, sha256, content, version, uploaded_by, uploaded_at)
     VALUES (app_business_id(), $1, $2, $3, $4, $5, 1, $6, now())
     ON CONFLICT (business_id, kind) DO UPDATE SET name = EXCLUDED.name, size = EXCLUDED.size, sha256 = EXCLUDED.sha256, content = EXCLUDED.content,
       version = document_templates.version + 1, uploaded_by = EXCLUDED.uploaded_by, uploaded_at = now()`,
    [kindKey, name, bytes.length, sha(bytes), bytes, user.id],
  );
  documentCache.invalidate(`${user.businessId}:${kindKey}:`);
  await audit(pool, user.id, 'document.template', 'business', user.businessId, { kind: kindKey, source: before.source, sha: before.sha }, { kind: kindKey, source: 'custom', name, sha: sha(bytes) });
  return view(pool, kindKey);
}

/** Вернуть стандартный шаблон: свой удаляется (прежние выдачи в журнале остаются) */
export async function resetTemplate(kindKey: string, user: AuthUser): Promise<TemplateView> {
  ownKind(user, kindKey);
  const before = await currentTemplate(pool, kindKey);
  if (before.source === 'custom') {
    await query('DELETE FROM document_templates WHERE business_id = app_business_id() AND kind = $1', [kindKey]);
    documentCache.invalidate(`${user.businessId}:${kindKey}:`);
    await audit(pool, user.id, 'document.template_reset', 'business', user.businessId, { kind: kindKey, sha: before.sha }, { kind: kindKey, source: 'default' });
  }
  return view(pool, kindKey);
}

/** Файл шаблона, которым пользуется бизнес (чтобы скачать, поправить в Word и загрузить обратно) */
export async function readTemplate(kindKey: string, user: AuthUser): Promise<{ bytes: Buffer; name: string }> {
  const k = ownKind(user, kindKey);
  const c = await currentTemplate(pool, kindKey);
  if (!c.bytes) throw new HttpError(404, 'Шаблона пока нет — загрузите свой');
  return { bytes: c.bytes, name: c.name ?? `${k.key}.docx` };
}

/** Пробный документ: образец данных в текущем шаблоне — посмотреть, как получится, не трогая настоящие дела */
export async function renderSample(kindKey: string, user: AuthUser): Promise<Buffer> {
  const k = ownKind(user, kindKey);
  const c = await currentTemplate(pool, kindKey);
  if (!c.bytes) throw new HttpError(404, 'Шаблона пока нет — загрузите свой');
  const key = `${user.businessId}:${kindKey}:sample:${c.sha}`;
  return (await asHttp(() => documentCache.getOrRender(key, `u${user.id}`, async () => (await docx()).renderDocx(c.bytes!, k.sample, { imageBox: k.imageBox })))).buffer;
}

export interface RenderInput {
  kind: string;
  /** Что за документ (id дела, договора…) */
  refId: number;
  /** Отпечаток содержимого (`contentHash`) — по нему документ берётся из памяти и сверяется выдача */
  hash: string;
  /** Метки шаблона → значения; функция вызывается только когда документ собирается заново (тяжёлое — например, загрузка фото — делайте в ней) */
  data: Record<string, unknown> | (() => Promise<Record<string, unknown>>);
  /** Выдача клиенту (запоминается) или проверка внутри офиса (не запоминается) */
  markIssued: boolean;
}

/**
 * Собрать документ по шаблону бизнеса. Для отраслей: они готовят данные и отпечаток, ядро собирает, кэширует и ведёт журнал.
 * Каждая сборка — в аудит; выдача — ещё и в `document_issues`, чтобы потом увидеть «изменено после выдачи».
 */
export async function renderDocument(input: RenderInput, user: AuthUser): Promise<{ buffer: Buffer; cached: boolean }> {
  const k = ownKind(user, input.kind);
  const c = await currentTemplate(pool, input.kind);
  if (!c.bytes) throw new HttpError(409, 'Шаблон документа не загружен', 'NO_TEMPLATE');
  const key = `${user.businessId}:${input.kind}:${input.refId}:${input.hash}:${c.sha}`;
  const out = await asHttp(() => documentCache.getOrRender(key, `u${user.id}`, async () => (await docx()).renderDocx(c.bytes!, typeof input.data === 'function' ? await input.data() : input.data, { imageBox: k.imageBox })));
  if (input.markIssued) {
    await query('INSERT INTO document_issues (kind, ref_id, content_hash, template_sha, issued_by) VALUES ($1, $2, $3, $4, $5)', [input.kind, input.refId, input.hash, c.sha, user.id]);
  }
  await audit(pool, user.id, input.markIssued ? 'document.issue' : 'document.download', 'document', input.refId, null, { kind: input.kind, hash: input.hash.slice(0, 12), cached: out.cached });
  return out;
}

/** Выдавали ли документ и менялось ли содержимое после выдачи */
export async function issueState(db: Db, kind: string, refId: number, currentHash: string): Promise<IssueState> {
  const { rows } = await db.query<{ content_hash: string; issued_at: Date; by: string | null }>(
    `SELECT i.content_hash, i.issued_at, u.full_name AS by FROM document_issues i LEFT JOIN users u ON u.id = i.issued_by
     WHERE i.business_id = app_business_id() AND i.kind = $1 AND i.ref_id = $2 ORDER BY i.id DESC LIMIT 1`,
    [kind, refId],
  );
  const r = rows[0];
  if (!r) return { issued: false, issuedAt: null, issuedBy: null, editedAfterIssue: false };
  return { issued: true, issuedAt: r.issued_at.toISOString(), issuedBy: r.by, editedAfterIssue: r.content_hash !== currentHash };
}
