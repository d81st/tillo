import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Db, Row } from './db.js';
import { HallError } from './errors.js';

/**
 * Гости с балансом: аккаунт, логин и ПИН для входа на компьютере, движение по балансу.
 * Здесь только учёт: каждая запись движения хранит баланс после неё, баланс не уходит в минус.
 * Деньги через кассу, смена и сессии — в hall.ts; он вызывает move() внутри своих транзакций.
 */

export type GuestOpKind = 'topup' | 'payout' | 'spend' | 'return' | 'import';

export interface GuestView {
  id: number;
  extId: string;
  name: string;
  phone: string;
  login: string | null;
  /** ПИН задан — гость может сам сесть за компьютер */
  hasPin: boolean;
  /** Всё, что лежит на балансе, вместе с бонусом */
  balance: number;
  /** Из них бонус: тратится на время, деньгами не выдаётся */
  bonus: number;
  active: boolean;
  createdAt: number;
  /** Когда гость последний раз что-то делал: играл, пополнял баланс, его продлили (или завели) */
  lastActiveAt: number;
  /** Аккаунт неактивен дольше срока из правил клуба: войти нельзя, пока администратор не продлит или гость не пополнит баланс */
  expired: boolean;
  /** Согласие с правилами клуба: когда гость согласился; null — не соглашался (или правила клуба сменились) */
  rulesAcceptedAt: number | null;
  /** Сколько клуб даёт гостю в долг (постоплата); 0 — не даёт. Вручную от администратора или по уровню доверия с сайта */
  creditLimit: number;
  /** Откуда лимит: назначил администратор или уровень доверия клиента на сайте (creditLevel — название уровня) */
  creditSource: 'manual' | 'site' | null;
  creditLevel: string;
  /** Сколько гость должен клубу сейчас; гасится из денег на балансе */
  debt: number;
}

export interface GuestOpView {
  id: number;
  at: number;
  kind: GuestOpKind;
  /** Изменение баланса со знаком */
  amount: number;
  /** Сколько из этого изменения — бонус (со знаком) */
  bonus: number;
  cash: number;
  card: number;
  other: number;
  balanceAfter: number;
  operator: string;
  note: string;
}

/** Пополнение или выдача остатка в том виде, в каком их принимает сайт (POST /api/club-app/topups) */
export interface UploadTopup {
  extId: string;
  kind: 'topup' | 'refund';
  guestExtId: string;
  guestName: string;
  guestPhone?: string;
  /** Деньги: принято от гостя или выдано ему */
  amount: number;
  /** Начислено сверху бесплатно — только при пополнении */
  bonus: number;
  cash: number;
  card: number;
  other: number;
  at: string;
  balanceAfter: number;
  operator: string;
  note: string;
}

interface GuestRow extends Row {
  id: number;
  ext_id: string;
  name: string;
  phone: string;
  login: string | null;
  pin_hash: string | null;
  balance: number;
  bonus: number;
  active: number;
  failed: number;
  locked_until: number | null;
  created_at: number;
  renewed_at: number | null;
  rules_hash: string | null;
  rules_at: number | null;
  referrer_id: number | null;
  referral_paid_at: number | null;
  credit_limit: number;
  debt: number;
  cloud_limit: number;
  cloud_level: string;
  /** Последняя запись баланса и последняя сессия (из запроса) */
  last_op?: number | null;
  last_session?: number | null;
}

const LOGIN_RE = /^[a-z0-9_.-]{3,20}$/;
const PIN_RE = /^\d{4,8}$/;
const MAX_FAILED = 5;
/** Дольше, чем у сотрудников: ПИН короткий, а подбирать его можно прямо с игрового компьютера */
const LOCK_MS = 5 * 60_000;

function hashPin(pin: string): string {
  const salt = randomBytes(16);
  return `s1:${salt.toString('base64')}:${scryptSync(pin, salt, 32).toString('base64')}`;
}

function pinMatches(stored: string | null, pin: string): boolean {
  const [v, salt, hash] = (stored ?? '').split(':');
  if (v !== 's1' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  return timingSafeEqual(want, scryptSync(pin, Buffer.from(salt, 'base64'), want.length));
}

const DAY_MS = 86_400_000;

/** Правила клуба, нужные учёту гостей; остальное (экран ПК, минимальная сумма) знает касса */
export interface GuestPolicy {
  /** Через сколько дней без активности аккаунт закрывается для входа; 0 — не закрывается */
  expireDays: number;
  /** Подпись действующей версии правил клуба; пусто — правил нет и согласие не требуется */
  rulesHash: string;
}

/** Лимит долга: назначенный вручную важнее уровня с сайта */
const effectiveLimit = (r: GuestRow): number => (r.credit_limit > 0 ? r.credit_limit : r.cloud_limit);

const view = (r: GuestRow, policy: GuestPolicy, now: number): GuestView => {
  const lastActiveAt = Math.max(r.created_at, r.renewed_at ?? 0, r.last_op ?? 0, r.last_session ?? 0);
  return {
    id: r.id,
    extId: r.ext_id,
    name: r.name,
    phone: r.phone,
    login: r.login,
    hasPin: !!r.pin_hash,
    balance: r.balance,
    bonus: r.bonus,
    active: !!r.active,
    createdAt: r.created_at,
    lastActiveAt,
    expired: policy.expireDays > 0 && now - lastActiveAt > policy.expireDays * DAY_MS,
    rulesAcceptedAt: policy.rulesHash && r.rules_hash === policy.rulesHash ? r.rules_at : null,
    creditLimit: effectiveLimit(r),
    creditSource: r.credit_limit > 0 ? 'manual' : r.cloud_limit > 0 ? 'site' : null,
    creditLevel: r.credit_limit > 0 ? '' : r.cloud_level,
    debt: r.debt,
  };
};

const SELECT_GUEST = `SELECT g.*, (SELECT MAX(at) FROM guest_ops WHERE guest_id = g.id AND kind <> 'import') AS last_op, (SELECT MAX(started_at) FROM sessions WHERE guest_id = g.id) AS last_session FROM guests g`;

/** Телефон — как ввели, без лишнего: цифры и плюс. Проверяет и связывает с клиентом сайт */
const cleanPhone = (raw: string | undefined): string => (raw ?? '').replace(/[^\d+]/g, '').slice(0, 20);

export class Guests {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
    private readonly policy: () => GuestPolicy = () => ({ expireDays: 0, rulesHash: '' }),
  ) {}

  private view(r: GuestRow): GuestView {
    return view(r, this.policy(), this.now());
  }

  private row(id: number): GuestRow {
    const r = this.db.get<GuestRow>(`${SELECT_GUEST} WHERE g.id = ?`, id);
    if (!r) throw new HallError('NOT_FOUND', 'Гость не найден');
    return r;
  }

  get(id: number): GuestView {
    return this.view(this.row(id));
  }

  byExtId(extId: string): GuestView | null {
    const r = this.db.get<GuestRow>(`${SELECT_GUEST} WHERE g.ext_id = ?`, extId);
    return r ? this.view(r) : null;
  }

  /** Движение с таким номером уже записано — повторно не проводится (онлайн-пополнение приходит с сайта) */
  hasOp(extId: string): boolean {
    return !!this.db.get('SELECT 1 FROM guest_ops WHERE ext_id = ?', extId);
  }

  /** Поиск по имени, логину или телефону; пустая строка — все, сначала те, кто был недавно */
  list(q = '', limit = 100): GuestView[] {
    const needle = q.trim().toLowerCase();
    const rows = this.db.all<GuestRow>(
      `SELECT g.*, (SELECT MAX(at) FROM guest_ops WHERE guest_id = g.id AND kind <> 'import') AS last_op, (SELECT MAX(started_at) FROM sessions WHERE guest_id = g.id) AS last_session
       FROM guests g LEFT JOIN (SELECT guest_id, MAX(id) AS last FROM guest_ops GROUP BY guest_id) o ON o.guest_id = g.id
       ORDER BY g.active DESC, COALESCE(o.last, 0) DESC, g.id DESC`,
    );
    // Фильтр в коде: в SQLite LOWER() не знает кириллицы
    const digits = needle.replace(/\D/g, '');
    return rows
      .filter((r) => !needle || r.name.toLowerCase().includes(needle) || (r.login ?? '').includes(needle) || (digits.length >= 3 && r.phone.replace(/\D/g, '').includes(digits)))
      .slice(0, limit)
      .map((r) => this.view(r));
  }

  private checkLogin(login: string | null | undefined, exceptId = 0): string | null {
    const l = (login ?? '').trim().toLowerCase();
    if (!l) return null;
    if (!LOGIN_RE.test(l)) throw new HallError('VALIDATION', 'Логин гостя — от 3 до 20 символов: латиница, цифры и _ . -');
    if (this.db.get('SELECT 1 FROM guests WHERE login = ? AND id <> ?', l, exceptId)) throw new HallError('DUPLICATE', `Логин «${l}» уже занят`);
    return l;
  }

  private checkPin(pin: string | undefined): string | null {
    if (pin === undefined || pin === '') return null;
    if (!PIN_RE.test(pin)) throw new HallError('VALIDATION', 'ПИН — от 4 до 8 цифр');
    return hashPin(pin);
  }

  add(p: { name: string; phone?: string; login?: string | null; pin?: string }): GuestView {
    const name = p.name.trim().slice(0, 80);
    if (!name) throw new HallError('VALIDATION', 'Укажите имя гостя');
    const login = this.checkLogin(p.login);
    const pin = this.checkPin(p.pin);
    if (pin && !login) throw new HallError('VALIDATION', 'ПИН задаётся вместе с логином');
    const { id } = this.db.run('INSERT INTO guests (ext_id, name, phone, login, pin_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)', randomUUID(), name, cleanPhone(p.phone), login, pin, this.now());
    return this.get(id);
  }

  /** pin: строка — новый ПИН, null — убрать (гость больше не входит сам), не задан — не менять */
  update(id: number, p: { name?: string; phone?: string; login?: string | null; pin?: string | null; active?: boolean }): GuestView {
    const cur = this.row(id);
    const name = p.name !== undefined ? p.name.trim().slice(0, 80) : cur.name;
    if (!name) throw new HallError('VALIDATION', 'Укажите имя гостя');
    const login = p.login !== undefined ? this.checkLogin(p.login, id) : cur.login;
    const pinHash = p.pin === null ? null : p.pin !== undefined && p.pin !== '' ? this.checkPin(p.pin) : cur.pin_hash;
    if (pinHash && !login) throw new HallError('VALIDATION', 'ПИН задаётся вместе с логином');
    this.db.run(
      'UPDATE guests SET name = ?, phone = ?, login = ?, pin_hash = ?, active = ?, failed = 0, locked_until = NULL WHERE id = ?',
      name, p.phone !== undefined ? cleanPhone(p.phone) : cur.phone, login, login ? pinHash : null, (p.active ?? !!cur.active) ? 1 : 0, id,
    );
    return this.get(id);
  }

  /** Вход гостя на компьютере: логин и ПИН. Пять неверных ПИН подряд закрывают вход на пять минут */
  verify(loginRaw: string, pin: string): GuestView {
    const now = this.now();
    const r = this.db.get<GuestRow>(`${SELECT_GUEST} WHERE g.login = ?`, loginRaw.trim().toLowerCase());
    if (r?.locked_until && r.locked_until > now) throw new HallError('LOCKED', 'Слишком много неверных ПИН — подождите пять минут или подойдите к администратору');
    if (!r || !r.active || !pinMatches(r.pin_hash, pin)) {
      if (r) {
        const failed = r.failed + 1;
        this.db.run('UPDATE guests SET failed = ?, locked_until = ? WHERE id = ?', failed >= MAX_FAILED ? 0 : failed, failed >= MAX_FAILED ? now + LOCK_MS : null, r.id);
      }
      throw new HallError('BAD_LOGIN', 'Неверный логин или ПИН');
    }
    if (r.failed || r.locked_until) this.db.run('UPDATE guests SET failed = 0, locked_until = NULL WHERE id = ?', r.id);
    return this.view(r);
  }

  /* ---------- Постоплата: кредит доверия ---------- */

  setCreditLimit(id: number, limit: number): void {
    if (!Number.isInteger(limit) || limit < 0 || limit > 100_000_000) throw new HallError('VALIDATION', 'Лимит долга — целое число сумов от 0 до 100 000 000');
    this.row(id);
    this.db.run('UPDATE guests SET credit_limit = ? WHERE id = ?', limit, id);
  }

  /**
   * Лимиты долга по уровню доверия с сайта: у кого они есть, тем ставятся, у остальных сбрасываются
   * (потерял уровень, стал «под наблюдением», сменил телефон). Идущие долги не трогаются — они гасятся как обычно.
   */
  applyCloudCredit(list: Array<{ extId: string; level: string; limit: number }>): number {
    let set = 0;
    this.db.tx(() => {
      this.db.run("UPDATE guests SET cloud_limit = 0, cloud_level = '' WHERE cloud_limit <> 0");
      for (const g of list) {
        if (!Number.isInteger(g.limit) || g.limit <= 0) continue;
        set += this.db.run('UPDATE guests SET cloud_limit = ?, cloud_level = ? WHERE ext_id = ?', Math.min(g.limit, 100_000_000), g.level.slice(0, 40), g.extId).changes;
      }
    });
    return set;
  }

  /** Сколько ещё можно дать в долг: лимит минус текущий долг; закрытому аккаунту — ничего */
  availableCredit(id: number): number {
    const g = this.row(id);
    return g.active ? Math.max(0, effectiveLimit(g) - g.debt) : 0;
  }

  /**
   * Дать в долг: сумма ложится на баланс, а долг растёт на столько же. Деньги не двигаются, сайту ничего не уходит.
   * Вызывается внутри транзакции того, кто сажает гостя.
   */
  lend(id: number, amount: number, d: { operator?: string; note?: string; at?: number } = {}): void {
    if (!Number.isInteger(amount) || amount <= 0) throw new HallError('VALIDATION', 'Сумма долга — целое число сумов');
    if (amount > this.availableCredit(id)) throw new HallError('CREDIT_LIMIT', 'Выше лимита долга для этого гостя');
    const { opId } = this.move(id, 'topup', amount, { ...d, note: d.note ?? 'В долг (постоплата)' });
    this.db.run('UPDATE guests SET debt = debt + ? WHERE id = ?', amount, id);
    this.markOpSynced(opId);
  }

  /**
   * Погасить долг деньгами с баланса (бонус долг не гасит — он только на время). Возвращает, сколько погашено.
   * Вызывается внутри транзакции после игры и после пополнения.
   */
  settleDebt(id: number, d: { operator?: string; at?: number } = {}): number {
    const g = this.row(id);
    if (g.debt <= 0) return 0;
    const pay = Math.min(g.debt, Math.max(0, g.balance - g.bonus));
    if (pay <= 0) return 0;
    const { opId } = this.move(id, 'spend', -pay, { ...d, note: 'Погашение долга' });
    this.db.run('UPDATE guests SET debt = debt - ? WHERE id = ?', pay, id);
    this.markOpSynced(opId);
    return pay;
  }

  /* ---------- Реферальная программа (один уровень) ---------- */

  /** Найти гостя по логину или телефону (цифры, от 7) — так кассир называет того, кто привёл друга */
  findByLoginOrPhone(text: string): GuestView | null {
    const t = text.trim().toLowerCase();
    if (!t) return null;
    const byLogin = this.db.get<GuestRow>(`${SELECT_GUEST} WHERE g.login = ?`, t);
    if (byLogin) return this.view(byLogin);
    const digits = t.replace(/\D/g, '');
    if (digits.length < 7) return null;
    // Телефон в базе может быть с кодом страны, а гостю называют без него — сверяем по концу номера
    const rows = this.db.all<GuestRow>(`${SELECT_GUEST}`).filter((r) => {
      const p = r.phone.replace(/\D/g, '');
      return p.length >= 7 && (p.endsWith(digits) || digits.endsWith(p));
    });
    if (rows.length > 1) throw new HallError('AMBIGUOUS', `Этот номер подходит нескольким гостям (${rows.length}) — введите его целиком или назовите логин`);
    return rows[0] ? this.view(rows[0]) : null;
  }

  /** Кто привёл гостя. Менять нельзя после выплаты бонусов; свой аккаунт назвать нельзя; null — убрать */
  setReferrer(id: number, referrerId: number | null): void {
    const g = this.row(id);
    if (g.referral_paid_at) throw new HallError('REFERRAL_PAID', 'Бонусы за этого друга уже выплачены — менять нельзя');
    if (referrerId !== null) {
      if (referrerId === id) throw new HallError('VALIDATION', 'Нельзя назвать себя');
      const r = this.row(referrerId);
      if (!r.active) throw new HallError('GUEST_OFF', 'Аккаунт пригласившего закрыт');
      // Бонусы — за нового гостя: иначе на знакомого можно записать всех, кто ходит в клуб давно
      if (referrerId !== g.referrer_id && this.db.get(`SELECT 1 FROM guest_ops WHERE guest_id = ? AND kind = 'topup' AND cash + card + other > 0`, id)) {
        throw new HallError('NOT_NEW_GUEST', 'Гость уже пополнял баланс — пригласившего называют до первого пополнения');
      }
    }
    this.db.run('UPDATE guests SET referrer_id = ? WHERE id = ?', referrerId, id);
  }

  /** Данные для выплаты за друга: кто пригласил и выплачено ли уже */
  referralOf(id: number): { referrerId: number | null; paid: boolean } {
    const g = this.row(id);
    return { referrerId: g.referrer_id, paid: g.referral_paid_at !== null };
  }

  markReferralPaid(id: number): void {
    this.db.run('UPDATE guests SET referral_paid_at = ? WHERE id = ?', this.now(), id);
  }

  /** Сводка по программе для карточки гостя: кто пригласил, сколько друзей привёл и сколько бонусов за них получил */
  referralCard(id: number): { referrer: { id: number; name: string } | null; paid: boolean; invited: number; paidFriends: number; earned: number } {
    const g = this.row(id);
    const ref = g.referrer_id ? this.db.get<{ id: number; name: string }>('SELECT id, name FROM guests WHERE id = ?', g.referrer_id) : undefined;
    const friends = this.db.get<{ n: number; paid: number }>('SELECT COUNT(*) AS n, COALESCE(SUM(referral_paid_at IS NOT NULL), 0) AS paid FROM guests WHERE referrer_id = ?', id);
    const earned = this.db.get<{ n: number }>(`SELECT COALESCE(SUM(amount), 0) AS n FROM guest_ops WHERE guest_id = ? AND note LIKE 'Бонус за друга%'`, id)?.n ?? 0;
    return { referrer: ref ?? null, paid: g.referral_paid_at !== null, invited: friends?.n ?? 0, paidFriends: friends?.paid ?? 0, earned };
  }

  /** Сайту нечего знать о бонусах за друзей: запись помечается принятой сразу */
  markOpSynced(opId: number): void {
    this.db.run('UPDATE guest_ops SET synced_at = ? WHERE id = ?', this.now(), opId);
  }

  /** Администратор продлил аккаунт: срок действия считается заново */
  renew(id: number): GuestView {
    this.row(id);
    this.db.run('UPDATE guests SET renewed_at = ? WHERE id = ?', this.now(), id);
    return this.get(id);
  }

  /** Гость согласился с правилами клуба этой версии */
  acceptRules(id: number, rulesHash: string): void {
    this.db.run('UPDATE guests SET rules_hash = ?, rules_at = ? WHERE id = ?', rulesHash, this.now(), id);
  }

  /**
   * Движение по балансу. Вызывается внутри транзакции того, кто двигает деньги: запись в журнал баланса и сам
   * баланс меняются вместе с сессией или кассой. Возвращает номер записи и баланс после неё.
   */
  move(guestId: number, kind: GuestOpKind, amount: number, d: { extId?: string; bonus?: number; cash?: number; card?: number; other?: number; shiftId?: number | null; sessionId?: number | null; operator?: string; note?: string; at?: number } = {}): { opId: number; balance: number } {
    if (!Number.isInteger(amount) || amount === 0) throw new HallError('VALIDATION', 'Сумма — целое число сумов, не ноль');
    const g = this.row(guestId);
    const balance = g.balance + amount;
    if (balance < 0) throw new HallError('NO_BALANCE', `На балансе ${g.balance} сум — не хватает ${-balance}`);
    // Бонус — часть баланса: меняется в ту же сторону, что и баланс, и не выходит за него
    const bonusDelta = d.bonus ?? 0;
    const bonus = g.bonus + bonusDelta;
    if (!Number.isInteger(bonusDelta) || bonusDelta * amount < 0 || Math.abs(bonusDelta) > Math.abs(amount) || bonus < 0 || bonus > balance) throw new HallError('VALIDATION', 'Бонус посчитан неверно');
    this.db.run('UPDATE guests SET balance = ?, bonus = ? WHERE id = ?', balance, bonus, guestId);
    const { id } = this.db.run(
      `INSERT INTO guest_ops (ext_id, guest_id, at, kind, amount, bonus, cash, card, other, balance_after, shift_id, session_id, operator, note)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      d.extId ?? randomUUID(), guestId, d.at ?? this.now(), kind, amount, bonusDelta, d.cash ?? 0, d.card ?? 0, d.other ?? 0, balance, d.shiftId ?? null, d.sessionId ?? null, d.operator ?? '', (d.note ?? '').slice(0, 200),
    );
    return { opId: id, balance };
  }

  ops(guestId: number, limit = 50): GuestOpView[] {
    return this.db
      .all<{ id: number; at: number; kind: GuestOpKind; amount: number; bonus: number; cash: number; card: number; other: number; balance_after: number; operator: string; note: string }>(
        'SELECT id, at, kind, amount, bonus, cash, card, other, balance_after, operator, note FROM guest_ops WHERE guest_id = ? ORDER BY id DESC LIMIT ?',
        guestId,
        limit,
      )
      .map((r) => ({ id: r.id, at: r.at, kind: r.kind, amount: r.amount, bonus: r.bonus, cash: r.cash, card: r.card, other: r.other, balanceAfter: r.balance_after, operator: r.operator, note: r.note }));
  }

  /** Балансы всех гостей на сейчас — касса сообщает сайту изменившиеся */
  balances(): Array<{ extId: string; balance: number }> {
    return this.db.all<{ ext_id: string; balance: number }>('SELECT ext_id, balance FROM guests').map((r) => ({ extId: r.ext_id, balance: r.balance }));
  }

  /** Сколько денег лежит на балансах всех гостей */
  totalBalance(): number {
    return this.db.get<{ total: number }>('SELECT COALESCE(SUM(balance), 0) AS total FROM guests')?.total ?? 0;
  }

  /* ---------- Очередь на сайт: пополнения и выдачи остатка ---------- */

  uploadQueue(limit = 200): UploadTopup[] {
    return this.db
      .all<{ ext_id: string; kind: 'topup' | 'payout'; amount: number; bonus: number; cash: number; card: number; other: number; at: number; balance_after: number; operator: string; note: string; guest_ext: string; name: string; phone: string }>(
        `SELECT o.ext_id, o.kind, o.amount, o.bonus, o.cash, o.card, o.other, o.at, o.balance_after, o.operator, o.note, g.ext_id AS guest_ext, g.name, g.phone
         FROM guest_ops o JOIN guests g ON g.id = o.guest_id
         WHERE o.kind IN ('topup', 'payout') AND o.synced_at IS NULL AND o.sync_error IS NULL ORDER BY o.id LIMIT ?`,
        limit,
      )
      .map((r) => ({
        extId: r.ext_id,
        kind: r.kind === 'topup' ? ('topup' as const) : ('refund' as const),
        guestExtId: r.guest_ext,
        guestName: r.name,
        ...(r.phone ? { guestPhone: r.phone } : {}),
        // Сайту — деньги отдельно, бонус отдельно: он сверяет «наличные + карта = сумма»
        amount: Math.abs(r.amount) - Math.abs(r.bonus),
        bonus: r.kind === 'topup' ? r.bonus : 0,
        cash: r.cash,
        card: r.card,
        other: r.other,
        at: new Date(r.at).toISOString(),
        balanceAfter: r.balance_after,
        operator: r.operator,
        note: r.note,
      }));
  }

  markUploaded(extIds: string[]): void {
    const now = this.now();
    this.db.tx(() => {
      for (const extId of extIds) this.db.run('UPDATE guest_ops SET synced_at = ?, sync_error = NULL WHERE ext_id = ?', now, extId);
    });
  }

  markRejected(extId: string, error: string): void {
    this.db.run('UPDATE guest_ops SET sync_error = ? WHERE ext_id = ? AND synced_at IS NULL', error.slice(0, 200) || 'Отклонено', extId);
  }

  uploadCounts(): { pending: number; rejected: number } {
    const r = this.db.get<{ pending: number; rejected: number }>(
      `SELECT COALESCE(SUM(sync_error IS NULL), 0) AS pending, COALESCE(SUM(sync_error IS NOT NULL), 0) AS rejected
       FROM guest_ops WHERE kind IN ('topup', 'payout') AND synced_at IS NULL`,
    );
    return { pending: r?.pending ?? 0, rejected: r?.rejected ?? 0 };
  }

  rejectedUploads(limit = 50): Array<{ id: number; guestName: string; at: number; amount: number; kind: 'topup' | 'payout'; error: string }> {
    return this.db
      .all<{ id: number; name: string; at: number; amount: number; kind: 'topup' | 'payout'; sync_error: string }>(
        `SELECT o.id, g.name, o.at, o.amount, o.kind, o.sync_error FROM guest_ops o JOIN guests g ON g.id = o.guest_id
         WHERE o.kind IN ('topup', 'payout') AND o.synced_at IS NULL AND o.sync_error IS NOT NULL ORDER BY o.id DESC LIMIT ?`,
        limit,
      )
      .map((r) => ({ id: r.id, guestName: r.name, at: r.at, amount: Math.abs(r.amount), kind: r.kind, error: r.sync_error }));
  }

  retryRejected(): number {
    return this.db.run(`UPDATE guest_ops SET sync_error = NULL WHERE kind IN ('topup', 'payout') AND synced_at IS NULL AND sync_error IS NOT NULL`).changes;
  }

  /**
   * Гости и балансы, как их помнит сайт, — после переустановки кассы. Добавляются только те, кого в кассе нет;
   * логин и ПИН сайт не хранит — их задают заново.
   */
  importFromSite(list: Array<{ extId: string; name: string; phone?: string; balance: number }>): number {
    let added = 0;
    this.db.tx(() => {
      for (const g of list) {
        if (!g.extId || this.db.get('SELECT 1 FROM guests WHERE ext_id = ?', g.extId)) continue;
        const balance = Number.isInteger(g.balance) && g.balance > 0 ? g.balance : 0;
        const { id } = this.db.run('INSERT INTO guests (ext_id, name, phone, created_at) VALUES (?, ?, ?, ?)', g.extId.slice(0, 64), (g.name || 'Гость').slice(0, 80), cleanPhone(g.phone), this.now());
        if (balance > 0) this.move(id, 'import', balance, { note: 'Баланс с сайта' });
        added++;
      }
    });
    return added;
  }
}
