import { asSystem, pool, query, withBusinessContext } from '../../db/pool.js';
import { withTx } from '../lib/db.js';
import { unifyTrust } from '../lib/groups.js';
import { syncGroupCatalog, unlinkGroupCatalog } from '../products/index.js';
import { audit } from '../lib/audit.js';
import { accountMemberships } from '../lib/account.js';
import { GROUP_SHARES, shareBlocker } from '../../catalog/directions.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { GroupBusiness, GroupView, GroupsView } from './groups.types.js';

/**
 * Группы бизнесов одного владельца. По умолчанию бизнесы отдельные; в группе они получают общий отчёт
 * и те общие функции («интерфейсы»), которые поддерживают все бизнесы группы.
 * Таблица групп — на уровне аккаунта (системный режим); каждое действие проверяет, что группа и бизнесы —
 * этого владельца.
 */

interface Owned extends GroupBusiness {
  modules: string[];
}

interface GroupRow {
  id: number;
  name: string;
  shares: string[];
}

async function accountIdOf(memberId: number): Promise<number> {
  const { rows } = await asSystem(() => query<{ id: number }>('SELECT COALESCE(account_id, id) AS id FROM users WHERE id = $1', [memberId]));
  return rows[0].id;
}

/** Бизнесы, где этот человек — владелец */
async function ownedBusinesses(user: AuthUser): Promise<Owned[]> {
  return (await accountMemberships(user.id))
    .filter((m) => m.role === 'owner' && m.isActive && !m.blocked)
    .map((m) => ({ businessId: m.businessId, name: m.name, industry: m.industry, modules: m.modules }));
}

async function groupsOf(accountId: number): Promise<Array<GroupRow & { businessIds: number[] }>> {
  return asSystem(async () => {
    const { rows } = await query<GroupRow & { business_ids: number[] | null }>(
      `SELECT g.id, g.name, g.shares, (SELECT array_agg(b.id ORDER BY b.id) FROM businesses b WHERE b.group_id = g.id) AS business_ids
       FROM business_groups g WHERE g.account_id = $1 ORDER BY g.id`,
      [accountId],
    );
    return rows.map((r) => ({ id: r.id, name: r.name, shares: r.shares, businessIds: r.business_ids ?? [] }));
  });
}

/** Группы аккаунта для сводки «Все мои бизнесы» */
export async function accountGroups(memberId: number): Promise<Array<{ id: number; name: string; businessIds: number[] }>> {
  return (await groupsOf(await accountIdOf(memberId))).map((g) => ({ id: g.id, name: g.name, businessIds: g.businessIds }));
}

function groupView(g: GroupRow & { businessIds: number[] }, owned: Owned[]): GroupView {
  const members = g.businessIds.map((id) => owned.find((o) => o.businessId === id) ?? { businessId: id, name: `Бизнес #${id}`, industry: '', modules: [] });
  return {
    id: g.id,
    name: g.name,
    businesses: members.map(({ businessId, name, industry }) => ({ businessId, name, industry })),
    shares: GROUP_SHARES.map((s) => ({
      key: s.key,
      label: s.label,
      description: s.description,
      always: s.always,
      ready: s.ready,
      on: s.always || g.shares.includes(s.key),
      blocker: s.always ? null : shareBlocker(s.key, members, g.shares),
    })),
  };
}

export async function listGroups(user: AuthUser): Promise<GroupsView> {
  const [owned, groups] = await Promise.all([ownedBusinesses(user), groupsOf(await accountIdOf(user.id))]);
  const grouped = new Set(groups.flatMap((g) => g.businessIds));
  return {
    groups: groups.map((g) => groupView(g, owned)),
    candidates: owned.filter((o) => !grouped.has(o.businessId)).map(({ businessId, name, industry }) => ({ businessId, name, industry })),
  };
}


// Строки из базы без описанного типа: вызывающий код знает свои колонки
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[]; rowCount: number | null }> };

/** Общие баллы включили (или бизнес вошёл в такую группу): балансы клиентов с телефоном — в копилку группы */
async function pointsIntoGroup(client: Client, groupId: number, businessIds: number[]) {
  const { rows } = await client.query(
    `SELECT a.business_id, a.customer_id, a.points, c.phone FROM loyalty_accounts a JOIN customers c ON c.id = a.customer_id
     WHERE a.business_id = ANY($1) AND a.points > 0 AND c.phone <> ''`,
    [businessIds],
  );
  for (const r of rows) {
    await client.query(
      `INSERT INTO loyalty_group_accounts (group_id, phone, points) VALUES ($1, $2, $3)
       ON CONFLICT (group_id, phone) DO UPDATE SET points = loyalty_group_accounts.points + EXCLUDED.points`,
      [groupId, r.phone, r.points],
    );
    await client.query('UPDATE loyalty_accounts SET points = 0 WHERE business_id = $1 AND customer_id = $2', [r.business_id, r.customer_id]);
    await client.query(
      `INSERT INTO loyalty_entries (business_id, customer_id, delta, reason, kind) VALUES ($1, $2, $3, 'Перенос в общие баллы группы', 'adjust')`,
      [r.business_id, r.customer_id, -Number(r.points)],
    );
  }
}

/**
 * Общие баллы выключили или группу распустили: баланс человека возвращается в бизнес группы,
 * где он копил или тратил последним (иначе — где его карточка заведена раньше).
 */
async function pointsBackFromGroup(client: Client, groupId: number) {
  const { rows } = await client.query(
    `SELECT ga.phone, ga.points, pick.id AS customer_id, pick.business_id
     FROM loyalty_group_accounts ga
     CROSS JOIN LATERAL (
       SELECT c.id, c.business_id FROM customers c JOIN businesses b ON b.id = c.business_id
       LEFT JOIN LATERAL (SELECT MAX(e.created_at) AS last FROM loyalty_entries e WHERE e.customer_id = c.id) l ON TRUE
       WHERE b.group_id = $1 AND c.phone = ga.phone
       ORDER BY l.last DESC NULLS LAST, c.id LIMIT 1
     ) pick
     WHERE ga.group_id = $1 AND ga.points > 0`,
    [groupId],
  );
  for (const r of rows) {
    await client.query(
      `INSERT INTO loyalty_accounts (business_id, customer_id, points) VALUES ($1, $2, $3)
       ON CONFLICT (business_id, customer_id) DO UPDATE SET points = loyalty_accounts.points + EXCLUDED.points`,
      [r.business_id, r.customer_id, r.points],
    );
    await client.query(
      `INSERT INTO loyalty_entries (business_id, customer_id, delta, reason, kind) VALUES ($1, $2, $3, 'Возврат из общих баллов группы', 'adjust')`,
      [r.business_id, r.customer_id, Number(r.points)],
    );
  }
  await client.query('DELETE FROM loyalty_group_accounts WHERE group_id = $1', [groupId]);
}

/** Распустить группу: баллы — обратно в бизнесы, товары — без связи с каталогом группы, бизнесы — отдельные */
async function dissolve(groupId: number) {
  await unlinkGroupCatalog(groupId);
  await asSystem(() =>
    withTx(async (client) => {
      await pointsBackFromGroup(client, groupId);
      await client.query('UPDATE businesses SET group_id = NULL WHERE group_id = $1', [groupId]);
      await client.query('DELETE FROM business_groups WHERE id = $1', [groupId]);
    }),
  );
}

/** Журнал — в текущем бизнесе владельца (у группы своего журнала нет) */
async function log(user: AuthUser, action: string, groupId: number, value: unknown) {
  await withBusinessContext(user.businessId, () => audit(pool, user.id, action, 'business_group', groupId, null, value), user.id);
}

async function ownGroup(user: AuthUser, id: number) {
  const g = (await groupsOf(await accountIdOf(user.id))).find((x) => x.id === id);
  if (!g) throw new HttpError(404, 'Группа не найдена', 'NOT_FOUND');
  return g;
}

/** Бизнесы можно объединить, если они этого владельца и ещё не в группе */
async function freeOwned(user: AuthUser, ids: number[]): Promise<Owned[]> {
  const owned = await ownedBusinesses(user);
  const out: Owned[] = [];
  for (const id of ids) {
    const b = owned.find((o) => o.businessId === id);
    if (!b) throw new HttpError(403, 'Объединять можно только свои бизнесы, где вы владелец', 'FORBIDDEN', 'businessIds');
    out.push(b);
  }
  const { rows } = await asSystem(() => query<{ id: number; name: string }>('SELECT b.id, b.name FROM businesses b WHERE b.id = ANY($1) AND b.group_id IS NOT NULL', [ids]));
  if (rows[0]) throw new HttpError(409, `«${rows[0].name}» уже в другой группе — сначала уберите его оттуда`, 'IN_GROUP', 'businessIds');
  return out;
}

export async function createGroup(user: AuthUser, b: { name: string; businessIds: number[] }) {
  const ids = [...new Set(b.businessIds)];
  if (ids.length < 2) throw new HttpError(400, 'В группе — хотя бы два бизнеса', 'VALIDATION', 'businessIds');
  await freeOwned(user, ids);
  const accountId = await accountIdOf(user.id);
  const id = await asSystem(() =>
    withTx(async (client) => {
      const { rows } = await client.query<{ id: number }>('INSERT INTO business_groups (account_id, name) VALUES ($1, $2) RETURNING id', [accountId, b.name]);
      // Повторная проверка под замком: два одновременных запроса не положат бизнес в две группы
      const r = await client.query('UPDATE businesses SET group_id = $1 WHERE id = ANY($2) AND group_id IS NULL', [rows[0].id, ids]);
      if (r.rowCount !== ids.length) throw new HttpError(409, 'Один из бизнесов только что добавили в другую группу', 'IN_GROUP', 'businessIds');
      return rows[0].id;
    }),
  );
  await log(user, 'group.create', id, { name: b.name, businessIds: ids });
  return listGroups(user);
}

export async function renameGroup(user: AuthUser, id: number, name: string) {
  await ownGroup(user, id);
  await asSystem(() => query('UPDATE business_groups SET name = $2, updated_at = now() WHERE id = $1', [id, name]));
  await log(user, 'group.rename', id, { name });
  return listGroups(user);
}

export async function addToGroup(user: AuthUser, id: number, businessId: number) {
  const g = await ownGroup(user, id);
  const [b] = await freeOwned(user, [businessId]);
  // Включённые общие функции должен поддерживать и новый бизнес — иначе группа «сломается»
  for (const key of g.shares) {
    const why = shareBlocker(key, [b], g.shares);
    if (why) throw new HttpError(409, `В группе включено «${GROUP_SHARES.find((s) => s.key === key)?.label}»: ${why}`, 'INCOMPATIBLE', 'businessId');
  }
  await asSystem(() =>
    withTx(async (client) => {
      await client.query('UPDATE businesses SET group_id = $1 WHERE id = $2 AND group_id IS NULL', [id, businessId]);
      if (g.shares.includes('loyalty')) await pointsIntoGroup(client, id, [businessId]);
    }),
  );
  if (g.shares.includes('customers')) await unifyTrust(id);
  if (g.shares.includes('catalog')) await syncGroupCatalog(id);
  await log(user, 'group.add', id, { businessId });
  return listGroups(user);
}

export async function removeFromGroup(user: AuthUser, id: number, businessId: number) {
  const g = await ownGroup(user, id);
  if (!g.businessIds.includes(businessId)) throw new HttpError(404, 'Этого бизнеса в группе нет', 'NOT_FOUND');
  // Группа из одного бизнеса не имеет смысла — распускаем; иначе бизнес уходит, баллы остаются в группе
  if (g.businessIds.length <= 2) await dissolve(id);
  else {
    if (g.shares.includes('catalog')) await unlinkGroupCatalog(id, [businessId]);
    await asSystem(() => query('UPDATE businesses SET group_id = NULL WHERE id = $1 AND group_id = $2', [businessId, id]));
  }
  await log(user, 'group.remove', id, { businessId, dissolved: g.businessIds.length <= 2 });
  return listGroups(user);
}

export async function dissolveGroup(user: AuthUser, id: number) {
  await ownGroup(user, id);
  await dissolve(id);
  await log(user, 'group.dissolve', id, null);
  return listGroups(user);
}

/** Включить или выключить общие функции группы — только совместимые со всеми бизнесами */
export async function setShares(user: AuthUser, id: number, shares: string[]) {
  const g = await ownGroup(user, id);
  const owned = await ownedBusinesses(user);
  const members = g.businessIds.map((bid) => owned.find((o) => o.businessId === bid)).filter((x): x is Owned => !!x);
  const next = [...new Set(shares)];
  for (const key of next) {
    if (g.shares.includes(key)) continue;
    const why = shareBlocker(key, members, next);
    if (why) throw new HttpError(409, `«${GROUP_SHARES.find((s) => s.key === key)?.label}»: ${why}`, 'INCOMPATIBLE', 'shares');
  }
  // Выключили функцию, от которой зависят другие, — выключаются и они
  const kept = next.filter((k) => GROUP_SHARES.find((s) => s.key === k)?.requires.every((r) => next.includes(r)));
  const added = kept.filter((k) => !g.shares.includes(k));
  const removed = g.shares.filter((k) => !kept.includes(k));
  await asSystem(() =>
    withTx(async (client) => {
      if (added.includes('loyalty')) {
        // Правила общих баллов — с текущего бизнеса владельца (если в группе их ещё не задавали)
        await client.query(
          `UPDATE business_groups SET loyalty_on = fc.loyalty_on, earn_pct = fc.earn_pct, max_redeem_pct = fc.max_redeem_pct
           FROM foundation_config fc
           WHERE business_groups.id = $1 AND fc.business_id = $2 AND NOT business_groups.loyalty_on AND business_groups.earn_pct = 0`,
          [id, user.businessId && g.businessIds.includes(user.businessId) ? user.businessId : g.businessIds[0]],
        );
        await pointsIntoGroup(client, id, g.businessIds);
      }
      if (removed.includes('loyalty')) await pointsBackFromGroup(client, id);
      await client.query('UPDATE business_groups SET shares = $2, updated_at = now() WHERE id = $1', [id, kept]);
    }),
  );
  if (added.includes('customers')) await unifyTrust(id);
  if (added.includes('catalog')) await syncGroupCatalog(id);
  if (removed.includes('catalog')) await unlinkGroupCatalog(id);
  await log(user, 'group.shares', id, { shares: kept });
  return listGroups(user);
}
