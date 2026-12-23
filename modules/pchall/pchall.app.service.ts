import { randomBytes } from 'node:crypto';
import { asSystem, brandKit, brandMark, changed, config, createOnlineInvoice, type Db, getOnlinePayment, HttpError, normalizePhone, num, onlineConfig, query, withBusinessContext, withTx } from '@hub/kit';
import { hash, ONLINE_MS } from './pchall.service.js';
import { pricesVersion } from './pchall.prices.service.js';
import { productsHash } from './pchall.bar.service.js';
import { staffHash } from './pchall.staff.service.js';
import { pcSessionSchema, pcShiftSchema, pcTopupSchema, type PcSessionInput, type PcShiftInput, type PcTopupInput } from './pchall.schema.js';
import type { AppRef, UploadResult } from './pchall.types.js';

/**
 * Сторона приложения ПК-зала. Приложение работает и без интернета: сессии копит у себя и присылает пачками,
 * когда связь есть. Номер сессии в приложении (extId) — ключ: повторная пачка ничего не дублирует.
 * Время и деньги решает касса приложения (облако их принимает как есть), справочники — CRM.
 */

/* ---------- Системный режим: ключ приложения ещё не знает бизнес ---------- */

/** Приложение ввело код: выдаём ему ключ. Код одноразовый */
export async function claimAppCode(code: string, version: string, machine: string) {
  const key = randomBytes(32).toString('base64url');
  const { rows } = await query<{ id: number; name: string; business_id: number; business_name: string }>(
    `UPDATE club_apps a SET token_hash = $2, pair_code_hash = NULL, pair_expires = NULL, paired_at = now(), revoked_at = NULL,
            app_version = $3, machine = $4, last_seen_at = now(), suspect_machine = '', suspect_at = NULL
     FROM businesses b
     WHERE b.id = a.business_id AND a.pair_code_hash = $1 AND a.pair_expires > now() AND b.status <> 'blocked'
     RETURNING a.id, a.name, a.business_id, b.name AS business_name`,
    [hash(code), hash(key), version.slice(0, 40), machine.slice(0, 100)],
  );
  if (!rows[0]) throw new HttpError(400, 'Код не подошёл или устарел — возьмите в CRM новый', 'BAD_CODE', 'code');
  // Касса вводит код без входа сотрудника — бизнес явно: открытый «ПК-зал» в настройках сразу покажет подключение
  changed('pc-hall', rows[0].business_id);
  return { key, app: { id: rows[0].id, name: rows[0].name, businessName: rows[0].business_name } };
}

/** Действующее приложение по ключу; отметка «на связи» — не чаще раза в 30 секунд */
async function resolveApp(key: string | null | undefined): Promise<AppRef | null> {
  if (!key || key.length < 20 || key.length > 100) return null;
  const { rows } = await query<{ id: number; business_id: number; name: string; last_seen_at: Date | null }>(
    'SELECT id, business_id, name, last_seen_at FROM club_apps WHERE token_hash = $1 AND revoked_at IS NULL',
    [hash(key)],
  );
  const a = rows[0];
  if (!a) return null;
  const silent = !a.last_seen_at ? Infinity : Date.now() - a.last_seen_at.getTime();
  if (silent > 30_000) await query('UPDATE club_apps SET last_seen_at = now() WHERE id = $1', [a.id]);
  return { id: a.id, businessId: a.business_id, name: a.name, cameOnline: silent >= ONLINE_MS };
}

/** Работа от имени кассы: ключ действует, модуль включён, дальше — в контексте её бизнеса */
export async function withApp<T>(key: string, fn: (app: AppRef) => Promise<T>): Promise<T> {
  const app = await asSystem(() => resolveApp(key));
  if (!app) throw new HttpError(401, 'Приложение отключено от CRM — подключите его заново кодом', 'APP_REVOKED');
  return withBusinessContext(app.businessId, async () => {
    // Модуль «ПК-зал» выключен — касса не обменивается с сайтом (ключ не отзывается: включат — продолжит с очереди)
    const on = await query<{ on: boolean }>(`SELECT 'pchall' = ANY(modules) AS on FROM business_settings WHERE business_id = app_business_id()`);
    if (!on.rows[0]?.on) throw new HttpError(403, 'Модуль «ПК-зал» выключен в настройках бизнеса на сайте', 'MODULE_OFF');
    // Касса вернулась на связь — «на связи» в настройках и отчёты обновятся сами
    if (app.cameOnline) changed('pc-hall', app.businessId);
    return fn(app);
  });
}

/* ---------- В контексте бизнеса приложения ---------- */

export async function appInfo(app: AppRef) {
  const biz = await query<{ name: string }>('SELECT name FROM businesses WHERE id = app_business_id()');
  return { app: { id: app.id, name: app.name }, business: { name: biz.rows[0]?.name ?? '', timezone: config.businessTimezone }, serverTime: new Date().toISOString() };
}

export async function syncPcs(app: AppRef, pcs: Array<{ extId: string; name: string; zone: string; specs: string }>) {
  return withTx(async (client) => {
    for (const p of pcs) {
      await client.query(
        `INSERT INTO pc_hosts (app_id, ext_id, name, zone, specs) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (business_id, ext_id) DO UPDATE SET app_id = EXCLUDED.app_id, name = EXCLUDED.name, zone = EXCLUDED.zone,
           specs = EXCLUDED.specs, is_active = TRUE`,
        [app.id, p.extId, p.name, p.zone, p.specs],
      );
    }
    // Компьютер убрали из приложения — в CRM он больше не показывается (история сессий остаётся)
    await client.query('UPDATE pc_hosts SET is_active = FALSE WHERE app_id = $1 AND NOT (ext_id = ANY($2::text[]))', [app.id, pcs.map((p) => p.extId)]);
    const { rows } = await client.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM pc_hosts WHERE app_id = $1 AND is_active', [app.id]);
    return { pcs: rows[0].n };
  });
}

export async function heartbeat(app: AppRef, b: { version?: string; pcs: Array<{ extId: string; status: string }>; guests?: Array<{ extId: string; balance: number }>; prices?: { tariffs: unknown[]; packages: unknown[] } }) {
  return withTx(async (client) => {
    await client.query('UPDATE club_apps SET last_seen_at = now(), app_version = COALESCE($2, app_version) WHERE id = $1', [app.id, b.version ?? null]);
    // Время статуса меняется только вместе со статусом; поменялся хоть один — экраны бизнеса узнают (тема pc-hall)
    // Одним запросом на все компьютеры, а не по запросу на каждый: отметка идёт раз в минуту с каждой кассы (глава 42)
    const moved = await client.query(
      `UPDATE pc_hosts h SET status = x.status, status_at = now()
       FROM unnest($2::text[], $3::text[]) AS x(ext_id, status)
       WHERE h.app_id = $1 AND h.ext_id = x.ext_id AND h.status IS DISTINCT FROM x.status`,
      [app.id, b.pcs.map((p) => p.extId), b.pcs.map((p) => p.status)],
    );
    if (moved.rowCount) changed('pc-hall', app.businessId);
    // Баланс «на сейчас» новее любого события: ставим его как есть. Гостя, о котором облако ещё не знает
    // (ни одного пополнения не дошло), пропускаем — он появится с первым событием
    if (b.guests?.length) {
      await client.query(
        `UPDATE pc_guests g SET balance = x.balance, balance_at = now()
         FROM unnest($1::text[], $2::bigint[]) AS x(ext_id, balance)
         WHERE g.business_id = app_business_id() AND g.ext_id = x.ext_id`,
        [b.guests.map((g) => g.extId), b.guests.map((g) => g.balance)],
      );
    }
    if (b.prices) await client.query('UPDATE club_apps SET reported_prices = $2 WHERE id = $1', [app.id, JSON.stringify(b.prices)]);
    return { ok: true, serverTime: new Date().toISOString() };
  }).then(async (out) => ({ ...out, ...(await siteNews(app)) }));
}

/**
 * Что нового на сайте для кассы: по этим меткам она решает, что забрать (прайс, каталог бара, сотрудников, оплаты).
 * Приходит ответом на отметку «на связи», а при постоянном подключении — сразу, как изменилось (pchall.live.device.ts).
 */
export async function siteNews(app: AppRef) {
  return {
    online: await onlineConfig(),
    pricesVersion: await pricesVersion(),
    productsHash: await productsHash(),
    staffHash: await staffHash(app),
    // Фирменный стиль для экранов компьютеров; пусто — обычный вид (глава 63)
    brand: await brandMark(app.businessId),
    // Оплаченные, но ещё не зачисленные онлайн-пополнения: касса спрашивает их список, только когда они есть (глава 36)
    onlineTopupsPaid: await paidOnlineTopupsCount(),
  };
}

/** Цвет и логотип клуба; brand: null — обычный вид. mark — та же метка, что в siteNews: по ней касса помнит, что вид уже забран */
export async function appBrand(app: AppRef) {
  return { mark: await brandMark(app.businessId), brand: await brandKit(app.businessId) };
}

/* ---------- Онлайн-пополнение баланса гостя ---------- */

interface OnlineTopupRow {
  id: number;
  online_payment_id: number;
  guest_ext: string;
  guest_name: string;
  applied_at: Date | null;
}

async function onlineTopupView(r: OnlineTopupRow) {
  // getOnlinePayment заодно закрывает заявку, у которой вышел срок ссылки
  const pay = await getOnlinePayment(r.online_payment_id);
  return {
    id: r.id,
    guestExtId: r.guest_ext,
    guestName: r.guest_name,
    amount: pay.amount,
    status: pay.status,
    payUrl: pay.payUrl,
    expiresAt: pay.expiresAt,
    paidAt: pay.paidAt,
    applied: r.applied_at !== null,
    provider: pay.provider,
    test: pay.test,
  };
}

/** Ссылка на оплату для гостя. Деньги придут на счёт мерчанта клуба; баланс зачислит касса, когда увидит оплату */
export async function createOnlineTopup(app: AppRef, b: { guestExtId: string; guestName: string; amount: number }, origin: string) {
  const description = `Пополнение баланса ПК-зала${b.guestName ? `: ${b.guestName}` : ''}`.slice(0, 200);
  const pay = await createOnlineInvoice({ amount: b.amount, purpose: 'other', description }, null, origin);
  const { rows } = await query<OnlineTopupRow>(
    `INSERT INTO pc_online_topups (app_id, online_payment_id, guest_ext, guest_name, amount) VALUES ($1, $2, $3, $4, $5)
     RETURNING id, online_payment_id, guest_ext, guest_name, applied_at`,
    [app.id, pay.id, b.guestExtId, b.guestName, b.amount],
  );
  return onlineTopupView(rows[0]);
}

export async function getOnlineTopup(id: number) {
  const { rows } = await query<OnlineTopupRow>(
    'SELECT id, online_payment_id, guest_ext, guest_name, applied_at FROM pc_online_topups WHERE id = $1 AND business_id = app_business_id()',
    [id],
  );
  if (!rows[0]) throw new HttpError(404, 'Пополнение не найдено', 'NOT_FOUND');
  return onlineTopupView(rows[0]);
}

/** Оплачено, но касса ещё не зачислила: касса забирает этот список при каждом обмене */
async function paidOnlineTopupsCount(): Promise<number> {
  const { rows } = await query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM pc_online_topups t JOIN online_payments o ON o.id = t.online_payment_id
     WHERE t.business_id = app_business_id() AND t.applied_at IS NULL AND o.status = 'paid'`,
  );
  return rows[0].n;
}

export async function paidOnlineTopups() {
  const { rows } = await query<OnlineTopupRow>(
    `SELECT t.id, t.online_payment_id, t.guest_ext, t.guest_name, t.applied_at
     FROM pc_online_topups t JOIN online_payments o ON o.id = t.online_payment_id
     WHERE t.business_id = app_business_id() AND t.applied_at IS NULL AND o.status = 'paid' ORDER BY t.id LIMIT 100`,
  );
  return { topups: await Promise.all(rows.map(onlineTopupView)) };
}

/** Касса зачислила деньги на баланс гостя. Повторное подтверждение — не ошибка */
export async function markOnlineTopupApplied(id: number) {
  const r = await query(
    `UPDATE pc_online_topups t SET applied_at = COALESCE(t.applied_at, now())
     FROM online_payments o WHERE o.id = t.online_payment_id AND t.id = $1 AND t.business_id = app_business_id() AND o.status = 'paid'`,
    [id],
  );
  if (!r.rowCount) throw new HttpError(409, 'Пополнение не оплачено или не найдено', 'NOT_PAID');
  return { ok: true };
}

function checkSession(s: PcSessionInput): string | null {
  const started = new Date(s.startedAt).getTime();
  const ended = new Date(s.endedAt).getTime();
  if (ended < started) return 'Конец сессии раньше начала';
  if (ended > Date.now() + 5 * 60_000) return 'Сессия из будущего — проверьте часы компьютера';
  if (s.minutes > Math.ceil((ended - started) / 60_000) + 1) return 'Минут больше, чем длилась сессия';
  if (s.cash + s.card + s.other + s.balance !== s.amount) return 'Наличные + карта + прочее + баланс не равны сумме';
  if (s.balance > 0 && !s.guestExtId) return 'Списание с баланса без гостя';
  return null;
}

const phoneOrEmpty = (raw: string | undefined): string => {
  try {
    return normalizePhone(raw);
  } catch {
    return '';
  }
};

/**
 * Гость приложения: заводим при первом событии и запоминаем баланс, который сообщило приложение.
 * События приходят пачками и не по порядку (приложение копит их без интернета) — баланс берём
 * только из события не старше уже записанного.
 */
async function touchGuest(
  db: Db,
  app: AppRef,
  g: { extId: string; name?: string; phone?: string; balanceAfter?: number; at: string },
): Promise<number> {
  const phone = phoneOrEmpty(g.phone);
  const customerId = phone ? ((await db.query<{ id: number }>('SELECT id FROM customers WHERE phone = $1 ORDER BY id LIMIT 1', [phone])).rows[0]?.id ?? null) : null;
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO pc_guests (app_id, ext_id, name, phone, customer_id, balance, balance_at)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, 0), CASE WHEN $6::bigint IS NULL THEN NULL ELSE $7::timestamptz END)
     ON CONFLICT (business_id, ext_id) DO UPDATE SET
       app_id = EXCLUDED.app_id,
       name = COALESCE(NULLIF(EXCLUDED.name, ''), pc_guests.name),
       phone = COALESCE(NULLIF(EXCLUDED.phone, ''), pc_guests.phone),
       customer_id = COALESCE(EXCLUDED.customer_id, pc_guests.customer_id),
       balance = CASE WHEN $6::bigint IS NOT NULL AND (pc_guests.balance_at IS NULL OR $7::timestamptz >= pc_guests.balance_at) THEN $6 ELSE pc_guests.balance END,
       balance_at = CASE WHEN $6::bigint IS NOT NULL AND (pc_guests.balance_at IS NULL OR $7::timestamptz >= pc_guests.balance_at) THEN $7::timestamptz ELSE pc_guests.balance_at END
     RETURNING id`,
    [app.id, g.extId, g.name ?? '', phone, customerId, g.balanceAfter ?? null, g.at],
  );
  return rows[0].id;
}

/**
 * Пачка завершённых сессий. Ответ — что принято, что уже было (повтор) и что отклонено с причиной:
 * приложение удаляет из очереди принятые и повторы, отклонённые показывает администратору.
 */
export async function uploadSessions(app: AppRef, raw: unknown[]): Promise<UploadResult> {
  const out: UploadResult = { accepted: [], duplicates: [], rejected: [] };
  const valid: PcSessionInput[] = [];
  for (const item of raw) {
    const parsed = pcSessionSchema.safeParse(item);
    const extId = typeof (item as { extId?: unknown })?.extId === 'string' ? String((item as { extId: string }).extId).slice(0, 64) : '';
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      out.rejected.push({ extId, error: `Неверное поле ${issue?.path?.join('.') || ''}`.trim() });
      continue;
    }
    const err = checkSession(parsed.data);
    if (err) out.rejected.push({ extId: parsed.data.extId, error: err });
    else valid.push(parsed.data);
  }
  if (!valid.length) return out;
  await withTx(async (client) => {
    const pcs = await client.query<{ id: number; ext_id: string; name: string }>('SELECT id, ext_id, name FROM pc_hosts WHERE business_id = app_business_id() AND ext_id = ANY($1::text[])', [
      valid.map((s) => s.pcExtId).filter(Boolean),
    ]);
    const pcBy = new Map(pcs.rows.map((p) => [p.ext_id, p]));
    for (const s of valid) {
      // Гость с телефоном — ищем среди клиентов бизнеса (новых клиентов приложение здесь не заводит)
      let customerId: number | null = null;
      let phone: string;
      try {
        phone = normalizePhone(s.customerPhone);
      } catch {
        phone = '';
      }
      if (phone) customerId = (await client.query<{ id: number }>('SELECT id FROM customers WHERE phone = $1 ORDER BY id LIMIT 1', [phone])).rows[0]?.id ?? null;
      const pc = s.pcExtId ? pcBy.get(s.pcExtId) : undefined;
      const r = await client.query<{ id: number }>(
        `INSERT INTO pc_sessions (app_id, ext_id, pc_id, pc_name, customer_id, customer_name, started_at, ended_at, minutes, amount, discount, cash, card, other, balance, operator, tariff, note)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
         ON CONFLICT (business_id, ext_id) DO NOTHING RETURNING id`,
        [app.id, s.extId, pc?.id ?? null, s.pcName || pc?.name || '', customerId, s.customerName, s.startedAt, s.endedAt, s.minutes, s.amount, s.discount, s.cash, s.card, s.other, s.balance, s.operator, s.tariff, s.note],
      );
      // Повторная пачка баланс гостя не трогает: он уже учтён с первой
      if (r.rows[0] && s.guestExtId) {
        const guestId = await touchGuest(client, app, { extId: s.guestExtId, name: s.customerName, phone: s.customerPhone, balanceAfter: s.balanceAfter, at: s.endedAt });
        await client.query('UPDATE pc_sessions SET guest_id = $1 WHERE id = $2', [guestId, r.rows[0].id]);
      }
      (r.rowCount ? out.accepted : out.duplicates).push(s.extId);
    }
  });
  return out;
}

function checkTopup(t: PcTopupInput): string | null {
  if (new Date(t.at).getTime() > Date.now() + 5 * 60_000) return 'Пополнение из будущего — проверьте часы компьютера';
  if (t.cash + t.card + t.other !== t.amount) return 'Наличные + карта + прочее не равны сумме';
  if (t.kind === 'refund' && t.bonus > 0) return 'У возврата не бывает бонуса';
  return null;
}

/**
 * Пачка пополнений баланса и возвратов остатка. Ответ — как у сессий: принято, уже было, отклонено с причиной.
 * Деньги пополнения считаются выручкой ПК-зала в день пополнения; сессия с баланса второй раз их не считает.
 */
export async function uploadTopups(app: AppRef, raw: unknown[]): Promise<UploadResult> {
  const out: UploadResult = { accepted: [], duplicates: [], rejected: [] };
  const valid: PcTopupInput[] = [];
  for (const item of raw) {
    const parsed = pcTopupSchema.safeParse(item);
    const extId = typeof (item as { extId?: unknown })?.extId === 'string' ? String((item as { extId: string }).extId).slice(0, 64) : '';
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      out.rejected.push({ extId, error: `Неверное поле ${issue?.path?.join('.') || ''}`.trim() });
      continue;
    }
    const err = checkTopup(parsed.data);
    if (err) out.rejected.push({ extId: parsed.data.extId, error: err });
    else valid.push(parsed.data);
  }
  if (!valid.length) return out;
  await withTx(async (client) => {
    for (const t of valid) {
      const r = await client.query<{ id: number }>(
        `INSERT INTO pc_topups (app_id, ext_id, guest_name, kind, amount, bonus, cash, card, other, operator, note, at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (business_id, ext_id) DO NOTHING RETURNING id`,
        [app.id, t.extId, t.guestName, t.kind, t.amount, t.bonus, t.cash, t.card, t.other, t.operator, t.note, t.at],
      );
      if (r.rows[0]) {
        const guestId = await touchGuest(client, app, { extId: t.guestExtId, name: t.guestName, phone: t.guestPhone, balanceAfter: t.balanceAfter, at: t.at });
        await client.query('UPDATE pc_topups SET guest_id = $1 WHERE id = $2', [guestId, r.rows[0].id]);
      }
      (r.rowCount ? out.accepted : out.duplicates).push(t.extId);
    }
  });
  return out;
}

function checkShift(sh: PcShiftInput): string | null {
  const opened = new Date(sh.openedAt).getTime();
  const closed = new Date(sh.closedAt).getTime();
  if (closed < opened) return 'Смена сдана раньше, чем открыта';
  if (closed > Date.now() + 5 * 60_000) return 'Смена из будущего — проверьте часы компьютера';
  return null;
}

/** Сданные смены кассы приложения: каждая — один раз (номер смены в кассе), неверная — с причиной */
export async function uploadShifts(app: AppRef, raw: unknown[]): Promise<UploadResult> {
  const out: UploadResult = { accepted: [], duplicates: [], rejected: [] };
  const valid: PcShiftInput[] = [];
  for (const item of raw) {
    const parsed = pcShiftSchema.safeParse(item);
    const extId = typeof (item as { extId?: unknown })?.extId === 'string' ? String((item as { extId: string }).extId).slice(0, 64) : '';
    if (!parsed.success) {
      out.rejected.push({ extId, error: `Неверное поле ${parsed.error.issues[0]?.path?.join('.') || ''}`.trim() });
      continue;
    }
    const err = checkShift(parsed.data);
    if (err) out.rejected.push({ extId: parsed.data.extId, error: err });
    else valid.push(parsed.data);
  }
  if (!valid.length) return out;
  await withTx(async (client) => {
    for (const sh of valid) {
      const r = await client.query(
        `INSERT INTO pc_shifts (app_id, ext_id, opened_at, closed_at, opened_by, closed_by, cash_start, cash_expected, cash_counted, discrepancy,
                                cash_net, card_net, other_net, refunds, sessions, topups, payouts, from_balance, bonuses, note, collected)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)
         ON CONFLICT (business_id, ext_id) DO NOTHING`,
        [app.id, sh.extId, sh.openedAt, sh.closedAt, sh.openedBy, sh.closedBy, sh.cashStart, sh.cashExpected, sh.cashCounted, sh.discrepancy,
          sh.cashNet, sh.cardNet, sh.otherNet, sh.refunds, sh.sessions, sh.topups, sh.payouts, sh.fromBalance, sh.bonuses, sh.note, sh.collected],
      );
      (r.rowCount ? out.accepted : out.duplicates).push(sh.extId);
    }
  });
  return out;
}

/** Гости и их балансы, как их знает облако: приложению после переустановки есть откуда их восстановить */
export async function appGuests() {
  const { rows } = await query<{ ext_id: string; name: string; phone: string; balance: string; balance_at: Date | null }>(
    'SELECT ext_id, name, phone, balance, balance_at FROM pc_guests WHERE business_id = app_business_id() ORDER BY id LIMIT 5000',
  );
  return { guests: rows.map((r) => ({ extId: r.ext_id, name: r.name, phone: r.phone, balance: num(r.balance), balanceAt: r.balance_at?.toISOString() ?? null })) };
}
