import { asSystem, query } from '../../db/pool.js';
import type { Db } from './db.js';

/**
 * Общие функции группы бизнесов, которые нужны ядру (клиенты, баллы).
 * Карточки клиентов у каждого бизнеса свои; один человек в группе — один телефон.
 */

export type ShareKind = 'customers' | 'loyalty' | 'catalog';

/** Группа текущего бизнеса, если в ней включена эта общая функция; иначе null */
export async function groupShare(db: Db, kind: ShareKind): Promise<number | null> {
  const { rows } = await db.query<{ id: number | null }>('SELECT app_group_share($1) AS id', [kind]);
  return rows[0]?.id ?? null;
}

/** Бизнесы группы (системный режим: соседние бизнесы текущему не видны) */
export async function groupBusinesses(groupId: number): Promise<Array<{ id: number; name: string }>> {
  return asSystem(async () => (await query<{ id: number; name: string }>('SELECT id, name FROM businesses WHERE group_id = $1 ORDER BY id', [groupId])).rows);
}

const SEVERITY: Record<string, number> = { reliable: 0, normal: 1, watch: 2, stop: 3 };
/** Общий в группе — только стоп-лист и «под наблюдением»; «надёжный» каждый бизнес решает сам */
const SHARED = ['watch', 'stop'];

/** Стоп-лист группы для этого человека (телефона): 'stop' / 'watch' или null */
export async function groupTrust(groupId: number, phone: string, exceptBusinessId?: number): Promise<string | null> {
  if (!phone) return null;
  const { rows } = await asSystem(() =>
    query<{ trust_status: string }>(
      `SELECT c.trust_status FROM customers c JOIN businesses b ON b.id = c.business_id
       WHERE b.group_id = $1 AND c.phone = $2 AND c.trust_status = ANY($3::text[]) AND ($4::int IS NULL OR c.business_id <> $4)`,
      [groupId, phone, SHARED, exceptBusinessId ?? null],
    ),
  );
  let worst: string | null = null;
  for (const r of rows) if (worst === null || SEVERITY[r.trust_status] > SEVERITY[worst]) worst = r.trust_status;
  return worst;
}

/**
 * Статус поменяли в одном бизнесе — тот же человек (телефон) во всей группе: стоп-лист и «под наблюдением»
 * ставятся везде; сняли — снимается везде (до «обычного», «надёжного» каждый бизнес ставит сам).
 */
export async function syncTrust(groupId: number, phone: string, status: string): Promise<void> {
  if (!phone) return;
  await asSystem(() =>
    SHARED.includes(status)
      ? query(
          `UPDATE customers c SET trust_status = $3 FROM businesses b
           WHERE b.id = c.business_id AND b.group_id = $1 AND c.phone = $2 AND c.trust_status <> $3`,
          [groupId, phone, status],
        )
      : query(
          `UPDATE customers c SET trust_status = 'normal' FROM businesses b
           WHERE b.id = c.business_id AND b.group_id = $1 AND c.phone = $2 AND c.trust_status = ANY($3::text[])`,
          [groupId, phone, SHARED],
        ),
  );
}

/** Включили общих клиентов: стоп-лист каждого бизнеса становится общим (по телефону) */
export async function unifyTrust(groupId: number): Promise<void> {
  await asSystem(() =>
    query(
      `WITH w AS (
         SELECT c.phone, CASE WHEN bool_or(c.trust_status = 'stop') THEN 'stop' ELSE 'watch' END AS status
         FROM customers c JOIN businesses b ON b.id = c.business_id
         WHERE b.group_id = $1 AND c.phone <> '' AND c.trust_status IN ('stop', 'watch')
         GROUP BY c.phone
       )
       UPDATE customers c SET trust_status = w.status FROM w, businesses b
       WHERE b.id = c.business_id AND b.group_id = $1 AND c.phone = w.phone AND c.trust_status <> w.status
         AND NOT (c.trust_status = 'stop' AND w.status = 'watch')`,
      [groupId],
    ),
  );
}
