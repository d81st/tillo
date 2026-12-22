import { randomBytes } from 'node:crypto';
import { asSystem, query } from '../../db/pool.js';
import { config } from '../../config.js';
import { HttpError } from '../../middleware/errors.js';
import { signToken } from '../../middleware/auth.js';
import { withTx } from '../lib/db.js';
import { insertBusiness } from '../lib/business.js';
import { hashPassword } from '../lib/password.js';
import { changed } from '../live/index.js';
import { businessLocalNow } from '../lib/clock.js';
import { demoScenario, demoScenarios } from './demo.registry.js';
import { dbNow, localMoment, purgeBusiness, shiftBusinessTime } from './demo.time.js';
import type { DemoKit, DemoRole } from './demo.types.js';

/**
 * Демо-бизнес для переговоров (учебник, глава 34): администратор системы нажимает «Создать демо» — появляется бизнес
 * с отметкой «демо», владельцем, администратором и кассиром и месяцем правдоподобной работы, записанной теми же
 * серверными функциями, что у кассира. Логин и пароль владельца показываются один раз. Демо удаляется целиком,
 * настоящие бизнесы при этом не трогаются (удалить можно только бизнес с отметкой «демо»).
 * Наполнение идёт в фоне (на бесплатном Render — минуту-две); ход виден в списке демо.
 */

/** Адрес этого же сервера: демо наполняется его функциями. Задаёт запуск сервера (index.ts) — в проверках порт случайный */
let selfBase = `http://127.0.0.1:${config.port}/api`;
export function setDemoBase(url: string): void {
  selfBase = url;
}

type JobState = { kind: string; progress: number; error: string | null; done: boolean };
const jobs = new Map<number, JobState>();

/** Простое повторяемое зерно: демо одного вида каждый раз похоже, но не одинаково до последней цифры */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

const readable = () => randomBytes(6).toString('base64url').replace(/[-_]/g, 'x').toLowerCase().slice(0, 8);

export function listScenarios() {
  return demoScenarios().map((s) => ({ kind: s.kind, title: s.title }));
}

export async function listDemos() {
  const { rows } = await asSystem(() =>
    query<{ id: number; name: string; created_at: Date; owner: string | null }>(
      `SELECT b.id, b.name, b.created_at, (SELECT username FROM users WHERE business_id = b.id AND role = 'owner' LIMIT 1) AS owner
       FROM businesses b WHERE b.signup_source = 'demo' ORDER BY b.id DESC`,
    ),
  );
  return rows.map((r) => {
    const j = jobs.get(r.id);
    return { id: r.id, name: r.name, createdAt: r.created_at, owner: r.owner, progress: j ? j.progress : 1, building: !!j && !j.done, error: j?.error ?? null };
  });
}

export async function createDemo(kind: string, userId: number, days = 30) {
  const scenario = demoScenario(kind);
  if (!scenario) throw new HttpError(400, 'Нет такого демо', 'VALIDATION', 'kind');
  const tag = readable().slice(0, 4);
  const password = `demo-${readable()}`;
  const users = { owner: `demo_${tag}`, admin: `demo_${tag}_admin`, cashier: `demo_${tag}_kassa` };
  const hash = await hashPassword(password);
  const ids = await asSystem(() =>
    withTx(async (client) => {
      const businessId = await insertBusiness(client, { name: scenario.businessName, industry: scenario.industry, source: 'demo' });
      await client.query("UPDATE businesses SET billing_free = TRUE WHERE id = $1", [businessId]);
      // Первая настройка пройдена: демо открывается сразу готовым к показу
      await client.query('UPDATE business_settings SET modules = $2::text[], onboarding_done = TRUE WHERE business_id = $1', [businessId, scenario.modules]);
      // Владелец — сразу, как при регистрации бизнеса (без смены пароля: демо показывают сразу)
      const owner = await client.query<{ id: number }>(
        `INSERT INTO users (business_id, username, password_hash, full_name, role, discount_limit_pct) VALUES ($1, $2, $3, 'Жасур Каримов', 'owner', 100) RETURNING id`,
        [businessId, users.owner, hash],
      );
      return { businessId, owner: owner.rows[0].id };
    }),
  );
  // В журнал бизнеса не пишем: его открывают на показе, и техническая строка там лишняя
  console.log(`[demo] бизнес ${ids.businessId} (${kind}) создан администратором ${userId}`);
  const job: JobState = { kind, progress: 0, error: null, done: false };
  jobs.set(ids.businessId, job);
  void fill(ids.businessId, ids.owner, { ...users, password }, kind, job, days);
  return { id: ids.businessId, login: users.owner, password, staff: { admin: users.admin, cashier: users.cashier } };
}

async function fill(businessId: number, ownerId: number, u: { admin: string; cashier: string; password: string }, kind: string, job: JobState, days: number) {
  try {
    const kit = await makeKit(businessId, { owner: ownerId }, days, (p) => (job.progress = Math.max(job.progress, Math.min(0.99, p))));
    // Сотрудники — той же функцией, что у владельца на экране: права их роли — по умолчанию. Приняты до начала истории
    await kit.at(days + 1, '10:00', async () => {
      const admin = await kit.fn<{ id: number }>('owner', 'users/create', { username: u.admin, password: u.password, fullName: 'Камола Юсупова', role: 'admin' });
      const cashier = await kit.fn<{ id: number }>('owner', 'users/create', { username: u.cashier, password: u.password, fullName: 'Алишер Рахимов', role: 'operator' });
      await kit.addMembers({ admin: admin.id, cashier: cashier.id });
    });
    await demoScenario(kind)!.build(kit);
    job.progress = 1;
  } catch (err) {
    job.error = err instanceof Error ? err.message : String(err);
    console.error(`[demo] бизнес ${businessId}: наполнение не закончено:`, err);
  } finally {
    job.done = true;
    changed('platform');
  }
}

export async function removeDemo(businessId: number, userId: number) {
  const { rows } = await asSystem(() => query<{ signup_source: string }>('SELECT signup_source FROM businesses WHERE id = $1', [businessId]));
  if (!rows[0]) throw new HttpError(404, 'Бизнес не найден');
  // Только демо: настоящий бизнес так не удалить
  if (rows[0].signup_source !== 'demo') throw new HttpError(403, 'Удалить можно только демо-бизнес', 'NOT_DEMO');
  if (jobs.get(businessId)?.done === false) throw new HttpError(409, 'Демо ещё наполняется — подождите минуту', 'DEMO_BUILDING');
  await purgeBusiness(businessId);
  jobs.delete(businessId);
  console.log(`[demo] бизнес ${businessId} удалён администратором ${userId}`);
}

async function makeKit(businessId: number, members: Partial<Record<DemoRole, number>>, days: number, progress: (p: number) => void): Promise<DemoKit & { addMembers(m: Partial<Record<DemoRole, number>>): Promise<void> }> {
  const tokens = {} as Record<DemoRole, string>;
  const addMembers = async (m: Partial<Record<DemoRole, number>>) => {
    for (const [role, id] of Object.entries(m) as Array<[DemoRole, number]>) {
      const { rows } = await asSystem(() => query<{ username: string; role: string; session_epoch: number }>('SELECT username, role, session_epoch FROM users WHERE id = $1', [id]));
      tokens[role] = signToken({ id, username: rows[0].username, role: rows[0].role as never, sessionEpoch: rows[0].session_epoch });
    }
  };
  await addMembers(members);
  const base = selfBase;
  const call = async (method: string, path: string, body: unknown, headers: Record<string, string>) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined || method === 'GET' ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
    return data;
  };
  const random = rng(businessId * 7919);
  return {
    businessId,
    days,
    addMembers,
    fn: async (as, path, input) => ((await call('POST', `/rpc/${path}`, { json: input ?? {} }, { Authorization: `Bearer ${tokens[as]}` })) as { json: never }).json,
    http: (method, path, body, headers = {}) => call(method, path, body, headers) as never,
    sql: async (text, params = []) => {
      if (!/business_id\s*=\s*\$1/.test(text)) throw new Error('Запрос демо — только по строкам демо-бизнеса (business_id = $1)');
      return (await asSystem(() => query(text, [businessId, ...params]))).rows as never;
    },
    at: async (daysAgo, hhmm, fill) => {
      const since = await dbNow();
      await fill();
      const target = await localMoment(daysAgo, hhmm, config.businessTimezone);
      // В будущее не переносим: сегодняшнее «позже, чем сейчас» остаётся «сейчас»
      const delta = Math.min(0, target.getTime() - since.getTime());
      await shiftBusinessTime(businessId, since, delta);
    },
    dayOfMonth: () => Number(businessLocalNow().date.slice(8)),
    nowMinutes: () => businessLocalNow().minutesOfDay,
    int: (min, max) => min + Math.floor(random() * (max - min + 1)),
    pick: (list) => list[Math.floor(random() * list.length)],
    chance: (p) => random() < p,
    progress,
  };
}

/** Раз в минуту поддерживает демо живыми (касса «на связи»). Нет ни одного демо — один лёгкий запрос */
export async function demoTick(): Promise<void> {
  const { rows } = await asSystem(() => query<{ id: number }>("SELECT id FROM businesses WHERE signup_source = 'demo'"));
  if (!rows.length) return;
  for (const s of demoScenarios()) if (s.tick) await asSystem(() => s.tick!(rows.map((r) => r.id)));
}

export function startDemoTicks(): void {
  setInterval(() => void demoTick().catch((err) => console.error('[demo] не поддержано:', err instanceof Error ? err.message : err)), 60_000).unref();
}
