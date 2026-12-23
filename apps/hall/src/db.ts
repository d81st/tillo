import { DatabaseSync, type StatementSync } from 'node:sqlite';

/**
 * Локальная база сервера зала — один файл SQLite на компьютере администратора.
 * Зал должен работать без интернета, поэтому всё, что решает время и деньги, хранится здесь;
 * в облако уходит копия. Время везде — миллисекунды от эпохи (целые числа), деньги — целые сумы.
 */

export type Row = Record<string, unknown>;
type Param = string | number | bigint | null;

export class Db {
  private readonly db: DatabaseSync;
  /** Разобранные запросы: экран зала — это сотни одинаковых запросов, и разбор текста стоил дороже самого чтения */
  private readonly ready = new Map<string, StatementSync>();

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
    migrate(this);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  private prepare(sql: string): StatementSync {
    let q = this.ready.get(sql);
    if (!q) {
      // Запросов в коде — сотни, не тысячи; предел — на случай текста, который собирается на ходу
      if (this.ready.size >= 1000) this.ready.clear();
      q = this.db.prepare(sql);
      this.ready.set(sql, q);
    }
    return q;
  }

  run(sql: string, ...params: Param[]): { changes: number; id: number } {
    const r = this.prepare(sql).run(...params);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }

  get<T extends Row = Row>(sql: string, ...params: Param[]): T | undefined {
    return this.prepare(sql).get(...params) as T | undefined;
  }

  all<T extends Row = Row>(sql: string, ...params: Param[]): T[] {
    return this.prepare(sql).all(...params) as T[];
  }

  /** Всё или ничего. Внутри нельзя ждать (await): соединение одно, и чужой запрос попал бы в эту же транзакцию */
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.db.close();
  }
}

/** Шаги схемы по порядку: новый шаг добавляется в конец, старые не меняются */
export const STEPS: string[] = [
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- Компьютер зала. key_hash — ключ, по которому программа на ПК узнаётся кассой (в базе только хеш)
  CREATE TABLE pcs (
    id             INTEGER PRIMARY KEY,
    ext_id         TEXT NOT NULL UNIQUE,
    name           TEXT NOT NULL,
    zone           TEXT NOT NULL DEFAULT '',
    key_hash       TEXT UNIQUE,
    pair_code_hash TEXT UNIQUE,
    pair_expires   INTEGER,
    paired_at      INTEGER,
    machine        TEXT NOT NULL DEFAULT '',
    version        TEXT NOT NULL DEFAULT '',
    service        INTEGER NOT NULL DEFAULT 0,
    sort           INTEGER NOT NULL DEFAULT 0,
    removed_at     INTEGER,
    created_at     INTEGER NOT NULL
  );

  -- Тариф зоны: обычная цена часа и промежутки суток с другой ценой (JSON)
  CREATE TABLE tariffs (
    zone        TEXT PRIMARY KEY,
    hourly_rate INTEGER NOT NULL CHECK (hourly_rate >= 0),
    bands       TEXT NOT NULL DEFAULT '[]'
  );

  CREATE TABLE packages (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL,
    zone         TEXT NOT NULL DEFAULT '',
    minutes      INTEGER,
    until_minute INTEGER,
    price        INTEGER NOT NULL CHECK (price >= 0),
    sale_from    INTEGER,
    sale_to      INTEGER,
    active       INTEGER NOT NULL DEFAULT 1,
    CHECK ((minutes IS NULL) <> (until_minute IS NULL))
  );

  -- Сессия на компьютере. starting — время ещё не подтверждено компьютером, деньги не приняты
  CREATE TABLE sessions (
    id              INTEGER PRIMARY KEY,
    ext_id          TEXT NOT NULL UNIQUE,
    pc_id           INTEGER NOT NULL REFERENCES pcs(id),
    pc_name         TEXT NOT NULL,
    zone            TEXT NOT NULL,
    guest_name      TEXT NOT NULL DEFAULT '',
    mode            TEXT NOT NULL CHECK (mode IN ('unlimited', 'time', 'amount', 'package')),
    status          TEXT NOT NULL CHECK (status IN ('starting', 'active', 'paused', 'done', 'cancelled')),
    tariff          TEXT NOT NULL,
    started_at      INTEGER NOT NULL,
    ends_at         INTEGER,
    paused_at       INTEGER,
    ended_at        INTEGER,
    planned_minutes INTEGER,
    paid            INTEGER NOT NULL DEFAULT 0,
    charge          INTEGER,
    refund          INTEGER NOT NULL DEFAULT 0,
    cash            INTEGER NOT NULL DEFAULT 0,
    card            INTEGER NOT NULL DEFAULT 0,
    other           INTEGER NOT NULL DEFAULT 0,
    operator        TEXT NOT NULL DEFAULT '',
    note            TEXT NOT NULL DEFAULT '',
    synced_at       INTEGER
  );
  CREATE INDEX idx_sessions_open ON sessions (pc_id) WHERE status IN ('starting', 'active', 'paused');
  -- На одном компьютере — одна идущая сессия
  CREATE UNIQUE INDEX uq_sessions_one_per_pc ON sessions (pc_id) WHERE status IN ('starting', 'active', 'paused');

  -- Покупка времени внутри сессии: первая при старте, дальше продления
  CREATE TABLE session_blocks (
    id         INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('time', 'amount', 'package')),
    title      TEXT NOT NULL DEFAULT '',
    minutes    INTEGER NOT NULL,
    amount     INTEGER NOT NULL,
    cash       INTEGER NOT NULL DEFAULT 0,
    card       INTEGER NOT NULL DEFAULT 0,
    other      INTEGER NOT NULL DEFAULT 0,
    at         INTEGER NOT NULL
  );

  -- Отрезки игры: пауза закрывает отрезок, продолжение открывает новый
  CREATE TABLE session_segments (
    id         INTEGER PRIMARY KEY,
    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    from_ms    INTEGER NOT NULL,
    to_ms      INTEGER
  );
  CREATE INDEX idx_segments_session ON session_segments (session_id);

  -- Журнал: кто, что и когда сделал в зале
  CREATE TABLE events (
    id         INTEGER PRIMARY KEY,
    at         INTEGER NOT NULL,
    kind       TEXT NOT NULL,
    pc_id      INTEGER,
    session_id INTEGER,
    operator   TEXT NOT NULL DEFAULT '',
    data       TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX idx_events_at ON events (at);
  `,
  `
  -- Сотрудники кассы. Пароль — только хешем (scrypt)
  CREATE TABLE staff (
    id            INTEGER PRIMARY KEY,
    login         TEXT NOT NULL UNIQUE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('admin', 'operator')),
    active        INTEGER NOT NULL DEFAULT 1,
    failed        INTEGER NOT NULL DEFAULT 0,
    locked_until  INTEGER,
    created_at    INTEGER NOT NULL
  );

  -- Входы сотрудников в кассу: в базе хеш ключа входа
  CREATE TABLE staff_tokens (
    token_hash TEXT PRIMARY KEY,
    staff_id   INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  );

  -- Смена кассы приложения: наличные на начало, пересчёт при сдаче
  CREATE TABLE shifts (
    id           INTEGER PRIMARY KEY,
    status       TEXT NOT NULL CHECK (status IN ('open', 'closed')),
    opened_at    INTEGER NOT NULL,
    opened_by    TEXT NOT NULL,
    cash_start   INTEGER NOT NULL DEFAULT 0,
    closed_at    INTEGER,
    closed_by    TEXT,
    cash_counted INTEGER,
    note         TEXT NOT NULL DEFAULT ''
  );
  CREATE UNIQUE INDEX uq_shifts_open ON shifts (status) WHERE status = 'open';

  -- Движение денег: продажа времени — плюс, возврат — минус. По этой таблице считается касса смены
  CREATE TABLE money (
    id         INTEGER PRIMARY KEY,
    at         INTEGER NOT NULL,
    shift_id   INTEGER NOT NULL REFERENCES shifts(id),
    session_id INTEGER REFERENCES sessions(id),
    kind       TEXT NOT NULL CHECK (kind IN ('sale', 'refund')),
    method     TEXT NOT NULL CHECK (method IN ('cash', 'card', 'other')),
    amount     INTEGER NOT NULL,
    operator   TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_money_shift ON money (shift_id);

  ALTER TABLE sessions ADD COLUMN shift_id INTEGER REFERENCES shifts(id);
  `,
  `
  -- Очередь в облако: завершённая сессия ждёт отправки, пока synced_at пуст. sync_error — сайт её отклонил
  -- (причина видна администратору); такая сессия не отправляется снова, пока он не нажмёт «отправить ещё раз»
  ALTER TABLE sessions ADD COLUMN sync_error TEXT;
  CREATE INDEX idx_sessions_unsynced ON sessions (id) WHERE status = 'done' AND synced_at IS NULL;
  `,
  `
  -- Гость с балансом. Логин и ПИН — чтобы гость сам садился за компьютер; ПИН — только хешем
  CREATE TABLE guests (
    id           INTEGER PRIMARY KEY,
    ext_id       TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    phone        TEXT NOT NULL DEFAULT '',
    login        TEXT UNIQUE,
    pin_hash     TEXT,
    balance      INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    active       INTEGER NOT NULL DEFAULT 1,
    failed       INTEGER NOT NULL DEFAULT 0,
    locked_until INTEGER,
    created_at   INTEGER NOT NULL
  );

  -- Движение по балансу гостя: каждая запись хранит баланс после неё. amount — изменение баланса со знаком.
  -- topup — пополнение, payout — выдача остатка (деньги идут через кассу: cash/card/other);
  -- spend — оплата времени с баланса, return — возврат несыгранного на баланс, import — баланс, взятый с сайта
  CREATE TABLE guest_ops (
    id            INTEGER PRIMARY KEY,
    ext_id        TEXT NOT NULL UNIQUE,
    guest_id      INTEGER NOT NULL REFERENCES guests(id),
    at            INTEGER NOT NULL,
    kind          TEXT NOT NULL CHECK (kind IN ('topup', 'payout', 'spend', 'return', 'import')),
    amount        INTEGER NOT NULL,
    cash          INTEGER NOT NULL DEFAULT 0,
    card          INTEGER NOT NULL DEFAULT 0,
    other         INTEGER NOT NULL DEFAULT 0,
    balance_after INTEGER NOT NULL,
    shift_id      INTEGER REFERENCES shifts(id),
    session_id    INTEGER REFERENCES sessions(id),
    operator      TEXT NOT NULL DEFAULT '',
    note          TEXT NOT NULL DEFAULT '',
    synced_at     INTEGER,
    sync_error    TEXT
  );
  CREATE INDEX idx_guest_ops_guest ON guest_ops (guest_id, id);
  CREATE INDEX idx_guest_ops_unsynced ON guest_ops (id) WHERE kind IN ('topup', 'payout') AND synced_at IS NULL;

  -- Сессия гостя с аккаунтом: balance — часть оплаты с баланса, balance_after — баланс гостя после сессии
  ALTER TABLE sessions ADD COLUMN guest_id INTEGER REFERENCES guests(id);
  ALTER TABLE sessions ADD COLUMN balance INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN balance_after INTEGER;
  ALTER TABLE session_blocks ADD COLUMN balance INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE money ADD COLUMN guest_op_id INTEGER REFERENCES guest_ops(id);
  -- Один аккаунт — одна идущая сессия: логин нельзя раздать на весь зал
  CREATE UNIQUE INDEX uq_sessions_one_per_guest ON sessions (guest_id) WHERE guest_id IS NOT NULL AND status IN ('starting', 'active', 'paused');
  `,
  `
  -- Бонус за пополнение: часть баланса, которую можно потратить на время, но нельзя получить деньгами.
  -- guests.bonus — сколько бонуса лежит внутри balance; guest_ops.bonus — изменение бонуса этим движением
  -- (со знаком, входит в amount); sessions.bonus — сколько из оплаченного с баланса было бонусом
  ALTER TABLE guests ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE guest_ops ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- Онлайн-пополнение баланса (Click / Payme через сайт): гость платит по QR, сайт сообщает об оплате,
  -- касса зачисляет. id — номер заявки на сайте: по нему зачисление не повторится
  CREATE TABLE online_topups (
    id         INTEGER PRIMARY KEY,
    guest_id   INTEGER NOT NULL REFERENCES guests(id),
    amount     INTEGER NOT NULL CHECK (amount > 0),
    pay_url    TEXT NOT NULL,
    status     TEXT NOT NULL,
    test       INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    created_by TEXT NOT NULL DEFAULT '',
    applied_at INTEGER
  );
  CREATE INDEX idx_online_topups_wait ON online_topups (id) WHERE applied_at IS NULL;
  `,
  `
  -- Сданные смены уходят на сайт: ext_id — номер смены для сайта (после переустановки кассы id начнутся
  -- заново, а номер — нет), synced_at — сайт принял, sync_error — сайт отклонил (причина видна в кассе)
  ALTER TABLE shifts ADD COLUMN ext_id TEXT;
  UPDATE shifts SET ext_id = lower(hex(randomblob(16))) WHERE ext_id IS NULL;
  CREATE UNIQUE INDEX uq_shifts_ext ON shifts (ext_id);
  ALTER TABLE shifts ADD COLUMN synced_at INTEGER;
  ALTER TABLE shifts ADD COLUMN sync_error TEXT;
  `,
  `
  -- Цены с сайта: у пакета — номер пакета на сайте; по нему касса узнаёт свой пакет при следующем прайсе
  ALTER TABLE packages ADD COLUMN cloud_key TEXT;
  CREATE UNIQUE INDEX uq_packages_cloud_key ON packages (cloud_key) WHERE cloud_key IS NOT NULL;
  `,
  `
  -- Бар: товары с сайта (номер — как на сайте), продажи и их строки. Деньги продажи — в money (bar_sale_id),
  -- чтобы входили в кассу смены. Очередь на сайт — как у сессий: synced_at пуст, sync_error — отказ сайта
  CREATE TABLE bar_products (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    price       INTEGER NOT NULL,
    category    TEXT NOT NULL DEFAULT '',
    track_stock INTEGER NOT NULL DEFAULT 0,
    stock       INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    sort        INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE bar_sales (
    id          INTEGER PRIMARY KEY,
    ext_id      TEXT NOT NULL UNIQUE,
    at          INTEGER NOT NULL,
    shift_id    INTEGER NOT NULL REFERENCES shifts(id),
    session_id  INTEGER REFERENCES sessions(id),
    guest_id    INTEGER REFERENCES guests(id),
    guest_name  TEXT NOT NULL DEFAULT '',
    pc_name     TEXT NOT NULL DEFAULT '',
    total       INTEGER NOT NULL,
    cash        INTEGER NOT NULL DEFAULT 0,
    card        INTEGER NOT NULL DEFAULT 0,
    other       INTEGER NOT NULL DEFAULT 0,
    balance     INTEGER NOT NULL DEFAULT 0,
    operator    TEXT NOT NULL DEFAULT '',
    synced_at   INTEGER,
    sync_error  TEXT
  );
  CREATE INDEX idx_bar_sales_shift ON bar_sales (shift_id);
  CREATE TABLE bar_items (
    id          INTEGER PRIMARY KEY,
    sale_id     INTEGER NOT NULL REFERENCES bar_sales(id),
    product_id  INTEGER NOT NULL,
    name        TEXT NOT NULL,
    price       INTEGER NOT NULL,
    qty         INTEGER NOT NULL
  );
  CREATE INDEX idx_bar_items_sale ON bar_items (sale_id);
  ALTER TABLE money ADD COLUMN bar_sale_id INTEGER REFERENCES bar_sales(id);
  `,
  `
  -- Сотрудники с сайта Tillo: вход своим логином сайта. cloud_version меняется на сайте при смене пароля,
  -- роли или отключении — тогда сохранённый вход забывается до следующего входа через сайт
  ALTER TABLE staff ADD COLUMN cloud_user_id INTEGER;
  ALTER TABLE staff ADD COLUMN cloud_version TEXT;
  CREATE UNIQUE INDEX uq_staff_cloud_user ON staff (cloud_user_id) WHERE cloud_user_id IS NOT NULL;
  `,
  `
  -- Список игр на экране компьютера (games.ts): как запускать — Steam (номер игры), Epic (имя игры) или программа
  CREATE TABLE games (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    category    TEXT NOT NULL DEFAULT '',
    kind        TEXT NOT NULL CHECK (kind IN ('steam', 'epic', 'exe')),
    launch      TEXT NOT NULL,
    args        TEXT NOT NULL DEFAULT '',
    zones       TEXT NOT NULL DEFAULT '',
    removed_at  INTEGER
  );
  CREATE UNIQUE INDEX uq_games_launch ON games (kind, launch) WHERE removed_at IS NULL;
  `,
  `
  -- Запуски игр из окна «Игры» на компьютерах — для отчёта «какие игры запускают»
  CREATE TABLE game_launches (
    id       INTEGER PRIMARY KEY,
    game_id  INTEGER NOT NULL,
    pc_id    INTEGER NOT NULL,
    at       INTEGER NOT NULL
  );
  CREATE INDEX idx_game_launches_at ON game_launches (at);
  `,
  `
  -- Сетевой адрес платы (MAC) компьютера: нужен, чтобы включать ПК по сети. Пусто — не указан
  ALTER TABLE pcs ADD COLUMN mac TEXT NOT NULL DEFAULT '';
  `,
  `
  -- Правила гостевых аккаунтов: renewed_at — администратор продлил аккаунт (срок действия считается от последней
  -- активности), rules_hash / rules_at — с какой версией правил клуба гость согласился и когда
  ALTER TABLE guests ADD COLUMN renewed_at INTEGER;
  ALTER TABLE guests ADD COLUMN rules_hash TEXT;
  ALTER TABLE guests ADD COLUMN rules_at INTEGER;
  `,
  `
  -- Реферальная программа в один уровень: referrer_id — гость, который привёл друга; referral_paid_at — когда бонусы за друга выплачены
  ALTER TABLE guests ADD COLUMN referrer_id INTEGER REFERENCES guests(id);
  ALTER TABLE guests ADD COLUMN referral_paid_at INTEGER;
  `,
  `
  -- Постоплата для доверенных гостей: credit_limit — сколько клуб готов дать в долг (0 — не даёт), debt — сколько гость должен сейчас.
  -- Долг гасится автоматически из денег на балансе после игры и при пополнении
  ALTER TABLE guests ADD COLUMN credit_limit INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE guests ADD COLUMN debt INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- Лимит долга по уровню доверия с сайта (cloud_limit, cloud_level — название уровня): касса обновляет его раз в несколько минут.
  -- Лимит, назначенный администратором вручную (credit_limit), важнее
  ALTER TABLE guests ADD COLUMN cloud_limit INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE guests ADD COLUMN cloud_level TEXT NOT NULL DEFAULT '';
  `,
  `
  -- «Позвать администратора» с экрана компьютера: call_at — когда позвали (пока не принято), call_ack_at — когда администратор ответил «иду»
  ALTER TABLE pcs ADD COLUMN call_at INTEGER;
  ALTER TABLE pcs ADD COLUMN call_ack_at INTEGER;
  `,
  `
  -- Бронь компьютеров (замена тетради): компьютер, отрезок времени, на кого. booked — ждём гостя, arrived — пришёл (дальше обычная сессия),
  -- cancelled — снял администратор, noshow — гость не пришёл вовремя и бронь снялась сама
  CREATE TABLE bookings (
    id          INTEGER PRIMARY KEY,
    ext_id      TEXT NOT NULL UNIQUE,
    pc_id       INTEGER NOT NULL REFERENCES pcs(id),
    guest_id    INTEGER REFERENCES guests(id),
    guest_name  TEXT NOT NULL DEFAULT '',
    phone       TEXT NOT NULL DEFAULT '',
    from_ms     INTEGER NOT NULL,
    to_ms       INTEGER NOT NULL CHECK (to_ms > from_ms),
    status      TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'arrived', 'cancelled', 'noshow')),
    note        TEXT NOT NULL DEFAULT '',
    created_by  TEXT NOT NULL DEFAULT '',
    created_at  INTEGER NOT NULL,
    closed_at   INTEGER
  );
  CREATE INDEX idx_bookings_pc ON bookings (pc_id, from_ms) WHERE status = 'booked';
  CREATE INDEX idx_bookings_time ON bookings (from_ms);
  `,
  `
  -- Инкассация посреди смены: наличные забрали из кассы (владелец, банк, размен). Это не возврат и не расход выручки —
  -- продажи смены не меняются, уменьшается только сумма, которая должна лежать в кассе
  CREATE TABLE cash_out (
    id        INTEGER PRIMARY KEY,
    at        INTEGER NOT NULL,
    shift_id  INTEGER NOT NULL REFERENCES shifts(id),
    amount    INTEGER NOT NULL CHECK (amount > 0),
    note      TEXT NOT NULL DEFAULT '',
    operator  TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_cash_out_shift ON cash_out (shift_id);
  `,
  `
  -- История связи: компьютер пропал и вернулся. pc_id пуст — не работала сама касса. Имя и версия — на тот момент:
  -- компьютер могут переименовать или убрать, а смена версии отличает обновление программы от обрыва
  CREATE TABLE link_breaks (
    id         INTEGER PRIMARY KEY,
    pc_id      INTEGER REFERENCES pcs(id),
    pc_name    TEXT NOT NULL DEFAULT '',
    version    TEXT NOT NULL DEFAULT '',
    kind       TEXT NOT NULL CHECK (kind IN ('lost', 'power', 'update')),
    from_ms    INTEGER NOT NULL,
    to_ms      INTEGER,
    playing    INTEGER NOT NULL DEFAULT 0,
    guest_name TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX idx_link_breaks_from ON link_breaks (from_ms);
  CREATE INDEX idx_link_breaks_open ON link_breaks (pc_id) WHERE to_ms IS NULL;
  `,
  `
  -- За год в базе сто тысяч сессий. Без этих указателей касса раз в секунду читала их все, а список гостей открывался 15 секунд
  CREATE INDEX idx_sessions_status ON sessions (status, ended_at);
  CREATE INDEX idx_sessions_shift ON sessions (shift_id, status, ended_at);
  CREATE INDEX idx_sessions_pc ON sessions (pc_id, status, ended_at);
  CREATE INDEX idx_sessions_guest ON sessions (guest_id, started_at) WHERE guest_id IS NOT NULL;
  DROP INDEX idx_sessions_open;
  CREATE INDEX idx_blocks_session ON session_blocks (session_id);
  CREATE INDEX idx_guest_ops_shift ON guest_ops (shift_id, kind);
  CREATE INDEX idx_guest_ops_seen ON guest_ops (guest_id, at) WHERE kind <> 'import';
  CREATE INDEX idx_bar_sales_unsynced ON bar_sales (id) WHERE synced_at IS NULL;
  `,
  `
  -- Железо компьютера (JSON): последнее, что назвала программа ПК, и что было до замены, пока её не проверил администратор
  ALTER TABLE pcs ADD COLUMN hardware TEXT;
  ALTER TABLE pcs ADD COLUMN hardware_at INTEGER;
  ALTER TABLE pcs ADD COLUMN hardware_was TEXT;
  `,
];

function migrate(db: Db): void {
  db.exec('CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL)');
  const cur = db.get<{ version: number }>('SELECT COALESCE(MAX(version), 0) AS version FROM schema_version')?.version ?? 0;
  for (let v = cur; v < STEPS.length; v++) {
    db.tx(() => {
      db.exec(STEPS[v]);
      db.run('INSERT INTO schema_version (version) VALUES (?)', v + 1);
    });
  }
}
