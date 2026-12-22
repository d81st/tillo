import { asSystem, query } from '../../db/pool.js';
import { withTx } from '../lib/db.js';

/**
 * Перенос в прошлое всего, что демо-бизнес только что сделал (учебник, глава 34). Строки «сделано сейчас» находятся
 * по столбцу времени создания (у которого по умолчанию now()), и у таких строк все столбцы времени и даты сдвигаются
 * на одно и то же — длительность сессий, сроки долгов и порядок событий сохраняются.
 *
 * Журнал долгов, оплаты и баллы доверия защищены триггерами от изменений — это правильно для настоящих денег.
 * Сдвиг идёт от владельца таблиц (роль приложения): в одной транзакции проверки снимаются только на таблицах,
 * где есть строки этого демо-бизнеса, строки сдвигаются, проверки возвращаются. Изменения таблиц в PostgreSQL
 * транзакционны: снаружи никто не видит таблицу без проверок, остальные бизнесы в эти миллисекунды просто ждут.
 * Сдвигаются только строки демо-бизнеса (функция вызывается только для бизнеса с отметкой «демо»).
 */

interface TableTime {
  table: string;
  /** Столбец «когда создана строка»: по нему видно, что строка сделана после метки */
  marker: string;
  stamps: string[];
  dates: string[];
  guarded: boolean;
}

let meta: Promise<TableTime[]> | null = null;

/** Таблицы бизнеса и их столбцы времени — из каталога базы, один раз за процесс */
function tables(): Promise<TableTime[]> {
  meta ??= asSystem(async () => {
    const { rows } = await query<{ table_name: string; column_name: string; data_type: string; column_default: string | null }>(
      `SELECT c.table_name, c.column_name, c.data_type, c.column_default
       FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
       WHERE c.table_schema = 'public'
         AND c.table_name IN (SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'business_id')
         AND c.data_type IN ('timestamp with time zone', 'date')
       ORDER BY c.table_name, c.ordinal_position`,
    );
    const guarded = await query<{ table_name: string }>(
      `SELECT DISTINCT c.relname AS table_name FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT tg.tgisinternal`,
    );
    const withTriggers = new Set(guarded.rows.map((r) => r.table_name));
    const byTable = new Map<string, TableTime>();
    for (const r of rows) {
      let t = byTable.get(r.table_name);
      if (!t) byTable.set(r.table_name, (t = { table: r.table_name, marker: '', stamps: [], dates: [], guarded: withTriggers.has(r.table_name) }));
      if (r.data_type === 'date') t.dates.push(r.column_name);
      else {
        t.stamps.push(r.column_name);
        const createdNow = /now\(\)|current_timestamp/i.test(r.column_default ?? '');
        if (r.column_name === 'created_at' || (!t.marker && createdNow)) t.marker = r.column_name;
      }
    }
    // Без «создано» и без now() по умолчанию: смена — по открытию, пересчёт бара — по времени пересчёта
    for (const t of byTable.values()) if (!t.marker) t.marker = ['opened_at', 'counted_at', 'scheduled_at'].find((c) => t.stamps.includes(c)) ?? '';
    // Без столбца «когда создана» строку «сделанную сейчас» не узнать — такие таблицы не сдвигаются
    return [...byTable.values()].filter((t) => t.marker);
  });
  return meta;
}

const ident = (s: string) => `"${s.replace(/"/g, '""')}"`;

/** Сдвинуть всё, что бизнес сделал начиная с since, на deltaMs (отрицательное — в прошлое) */
export async function shiftBusinessTime(businessId: number, since: Date, deltaMs: number): Promise<void> {
  if (!deltaMs) return;
  const all = await tables();
  // Одним запросом: в каких таблицах есть строки, сделанные или изменённые после метки
  const anyAfter = (t: TableTime) => t.stamps.map((c) => `${ident(c)} >= $2`).join(' OR ');
  const probe = all.map((t, i) => `SELECT ${i} AS i WHERE EXISTS (SELECT 1 FROM ${ident(t.table)} WHERE business_id = $1 AND (${anyAfter(t)}))`).join(' UNION ALL ');
  const touched = await asSystem(async () => (await query<{ i: number }>(probe, [businessId, since])).rows.map((r) => all[r.i]));
  if (!touched.length) return;
  const delta = `${Math.round(deltaMs)} milliseconds`;
  await asSystem(() =>
    withTx(async (client) => {
      for (const t of touched) {
        if (t.guarded) await client.query(`ALTER TABLE ${ident(t.table)} DISABLE TRIGGER USER`);
        const sets = [
          ...t.stamps.map((c) => `${ident(c)} = ${ident(c)} + $3::interval`),
          ...t.dates.map((c) => `${ident(c)} = (${ident(c)}::timestamp + $3::interval)::date`),
        ];
        await client.query(`UPDATE ${ident(t.table)} SET ${sets.join(', ')} WHERE business_id = $1 AND ${ident(t.marker)} >= $2`, [businessId, since, delta]);
        // Строки постарше, изменённые сейчас (смену открыли днём, сдали вечером): только те столбцы, что поставлены сейчас
        const later = t.stamps.filter((c) => c !== t.marker);
        if (later.length) {
          const touch = later.map((c) => `${ident(c)} = CASE WHEN ${ident(c)} >= $2 THEN ${ident(c)} + $3::interval ELSE ${ident(c)} END`);
          await client.query(
            `UPDATE ${ident(t.table)} SET ${touch.join(', ')} WHERE business_id = $1 AND ${ident(t.marker)} < $2 AND (${later.map((c) => `${ident(c)} >= $2`).join(' OR ')})`,
            [businessId, since, delta],
          );
        }
        if (t.guarded) await client.query(`ALTER TABLE ${ident(t.table)} ENABLE TRIGGER USER`);
      }
    }),
  );
}

/**
 * Метка «с этого момента» — по часам базы: время создания строки ставит сама база (now() по умолчанию).
 * Без запаса: строки предыдущего шага, сделанные за долю секунды до метки, иначе уехали бы вместе с этим
 */
export async function dbNow(): Promise<Date> {
  const { rows } = await asSystem(() => query<{ t: Date }>('SELECT clock_timestamp() AS t'));
  return rows[0].t;
}

/** Момент «daysAgo дней назад в hh:mm» по времени бизнеса */
export async function localMoment(daysAgo: number, hhmm: string, tz: string): Promise<Date> {
  const { rows } = await asSystem(() =>
    query<{ t: Date }>(`SELECT (((now() AT TIME ZONE $3)::date - $1::int) + $2::time) AT TIME ZONE $3 AS t`, [daysAgo, hhmm, tz]),
  );
  return rows[0].t;
}

/**
 * Удалить демо-бизнес целиком. Таблицы ссылаются друг на друга — удаляем проходами, пока всё не уйдёт
 * (каждая попытка — внутри точки сохранения: отказ из-за ссылки не ломает транзакцию). Защиту журналов снимаем
 * так же, как при сдвиге, — только внутри этой транзакции.
 */
export async function purgeBusiness(businessId: number): Promise<void> {
  const { rows } = await asSystem(() =>
    query<{ table_name: string }>(
      `SELECT c.table_name FROM information_schema.columns c
       JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name AND t.table_type = 'BASE TABLE'
       WHERE c.table_schema = 'public' AND c.column_name = 'business_id'`,
    ),
  );
  // Проверки снимаем только там, где они есть (журналы долгов, оплат, доверия, клиентов)
  const guarded = new Set((await tables()).filter((t) => t.guarded).map((t) => t.table));
  const { rows: trig } = await asSystem(() =>
    query<{ table_name: string }>(
      `SELECT DISTINCT c.relname AS table_name FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND NOT tg.tgisinternal`,
    ),
  );
  for (const r of trig) guarded.add(r.table_name);
  const withGuards = rows.map((r) => r.table_name).filter((t) => guarded.has(t));
  // Брони и объявления приложение никогда не удаляет — право удаления у роли приложения отозвано. Владелец таблицы
  // выдаёт его себе только внутри этой транзакции и забирает до её конца
  const { rows: noDelete } = await asSystem(() =>
    query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT has_table_privilege(current_user, c.oid, 'DELETE') AND pg_get_userbyid(c.relowner) = current_user`,
    ),
  );
  const grant = noDelete.map((r) => r.relname).filter((t) => rows.some((x) => x.table_name === t));
  await asSystem(() =>
    withTx(async (client) => {
      let left = rows.map((r) => r.table_name);
      for (const t of withGuards) await client.query(`ALTER TABLE ${ident(t)} DISABLE TRIGGER USER`);
      for (const t of grant) await client.query(`GRANT DELETE ON ${ident(t)} TO CURRENT_USER`);
      for (let pass = 0; left.length && pass < 20; pass++) {
        const next: string[] = [];
        for (const t of left) {
          await client.query('SAVEPOINT purge');
          try {
            await client.query(`DELETE FROM ${ident(t)} WHERE business_id = $1`, [businessId]);
            await client.query('RELEASE SAVEPOINT purge');
          } catch {
            await client.query('ROLLBACK TO SAVEPOINT purge');
            next.push(t);
          }
        }
        if (next.length === left.length) throw new Error(`Демо не удалить: мешают ссылки из ${next.join(', ')}`);
        left = next;
      }
      for (const t of withGuards) await client.query(`ALTER TABLE ${ident(t)} ENABLE TRIGGER USER`);
      for (const t of grant) await client.query(`REVOKE DELETE ON ${ident(t)} FROM CURRENT_USER`);
      await client.query('DELETE FROM businesses WHERE id = $1', [businessId]);
    }),
  );
}
