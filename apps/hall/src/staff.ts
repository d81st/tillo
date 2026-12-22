import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Db } from './db.js';
import { HallError } from './hall.js';

/**
 * Сотрудники кассы и их входы. Сервер зала слушает локальную сеть клуба, а в ней сидят гости за игровыми
 * компьютерами — поэтому без входа касса не отдаёт и не принимает ничего, кроме подключения компьютеров.
 */

export type StaffRole = 'admin' | 'operator';

export interface StaffView {
  id: number;
  login: string;
  name: string;
  role: StaffRole;
  active: boolean;
  /** Сотрудник с сайта Tillo: входит логином сайта, имя, роль и пароль меняются на сайте */
  cloud: boolean;
}

/** Сотрудник кассы, как его описывает сайт (GET /api/club-app/staff) */
export interface CloudStaff {
  userId: number;
  login: string;
  name: string;
  role: StaffRole;
  version: string;
}

const TOKEN_HOURS = 16;
const MAX_FAILED = 5;
const LOCK_MS = 60_000;
const LOGIN_RE = /^[a-zA-Z0-9_.-]{3,30}$/;

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `s1:${salt.toString('base64')}:${scryptSync(password, salt, 32).toString('base64')}`;
}

function passwordMatches(stored: string, password: string): boolean {
  const [v, salt, hash] = stored.split(':');
  if (v !== 's1' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(password, Buffer.from(salt, 'base64'), want.length);
  return timingSafeEqual(want, got);
}

interface StaffRow extends Record<string, unknown> {
  id: number;
  login: string;
  name: string;
  password_hash: string;
  role: StaffRole;
  active: number;
  failed: number;
  locked_until: number | null;
  cloud_user_id: number | null;
  cloud_version: string | null;
}

const view = (r: StaffRow): StaffView => ({ id: r.id, login: r.login, name: r.name, role: r.role, active: !!r.active, cloud: r.cloud_user_id !== null });

export class Staff {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  /** Сотрудников ещё нет — касса показывает первую настройку */
  isEmpty(): boolean {
    return !this.db.get('SELECT 1 FROM staff LIMIT 1');
  }

  list(): StaffView[] {
    return this.db.all<StaffRow>('SELECT * FROM staff ORDER BY active DESC, id').map(view);
  }

  /** Кто и кого пустил к кассе — в тот же журнал, что и деньги */
  private log(kind: string, operator: string, data: unknown): void {
    this.db.run('INSERT INTO events (at, kind, operator, data) VALUES (?, ?, ?, ?)', this.now(), kind, operator, JSON.stringify(data));
  }

  create(p: { login: string; name: string; password: string; role: StaffRole }, operator = ''): StaffView {
    const login = p.login.trim().toLowerCase();
    if (!LOGIN_RE.test(login)) throw new HallError('VALIDATION', 'Логин — от 3 символов: латиница, цифры и _ . -');
    if (!p.name.trim()) throw new HallError('VALIDATION', 'Укажите имя сотрудника');
    if (p.password.length < 6) throw new HallError('VALIDATION', 'Пароль — минимум 6 символов');
    if (this.db.get('SELECT 1 FROM staff WHERE login = ?', login)) throw new HallError('DUPLICATE', 'Такой логин уже есть');
    const name = p.name.trim().slice(0, 60);
    return this.db.tx(() => {
      const { id } = this.db.run('INSERT INTO staff (login, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)', login, name, hashPassword(p.password), p.role, this.now());
      this.log('staff.add', operator, { name, login, role: p.role });
      return view(this.db.get<StaffRow>('SELECT * FROM staff WHERE id = ?', id)!);
    });
  }

  /** Имя, роль, доступ и пароль. Отключённый сотрудник и сменивший пароль выходят со всех устройств */
  update(id: number, p: { name?: string; role?: StaffRole; active?: boolean; password?: string }, operator = ''): StaffView {
    const cur = this.db.get<StaffRow>('SELECT * FROM staff WHERE id = ?', id);
    if (!cur) throw new HallError('NOT_FOUND', 'Сотрудник не найден');
    if (cur.cloud_user_id !== null) throw new HallError('CLOUD_STAFF', 'Сотрудник с сайта Tillo: имя, роль, доступ и пароль меняются на сайте');
    const role = p.role ?? cur.role;
    const active = p.active ?? !!cur.active;
    // Последнего администратора нельзя ни понизить, ни отключить — иначе настройки кассы некому открыть. Администраторы с сайта
    // не в счёт: отключат кассу от сайта или уволят их там — и в кассу не войдёт никто
    if (cur.role === 'admin' && cur.active && (role !== 'admin' || !active)) {
      const others = this.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM staff WHERE role = 'admin' AND active = 1 AND cloud_user_id IS NULL AND id <> ?`, id)?.n ?? 0;
      if (others === 0) throw new HallError('LAST_ADMIN', 'Это единственный администратор самой кассы — администраторы с сайта его не заменят');
    }
    if (p.password !== undefined && p.password.length < 6) throw new HallError('VALIDATION', 'Пароль — минимум 6 символов');
    if (p.name !== undefined && !p.name.trim()) throw new HallError('VALIDATION', 'Укажите имя сотрудника');
    const name = (p.name ?? cur.name).trim().slice(0, 60);
    return this.db.tx(() => {
      this.db.run(
        'UPDATE staff SET name = ?, role = ?, active = ?, password_hash = ?, failed = 0, locked_until = NULL WHERE id = ?',
        name, role, active ? 1 : 0, p.password !== undefined ? hashPassword(p.password) : cur.password_hash, id,
      );
      if (!active || p.password !== undefined) this.db.run('DELETE FROM staff_tokens WHERE staff_id = ?', id);
      this.log('staff.update', operator, { name, was: cur.name, role, wasRole: cur.role, active, wasActive: !!cur.active, password: p.password !== undefined });
      return view(this.db.get<StaffRow>('SELECT * FROM staff WHERE id = ?', id)!);
    });
  }

  /** Вход: ключ входа отдаётся один раз, в базе остаётся его хеш */
  login(loginRaw: string, password: string): { token: string; staff: StaffView } {
    const now = this.now();
    const r = this.db.get<StaffRow>('SELECT * FROM staff WHERE login = ?', loginRaw.trim().toLowerCase());
    if (r?.locked_until && r.locked_until > now) throw new HallError('LOCKED', 'Слишком много неверных паролей — подождите минуту');
    if (!r || !r.active || !passwordMatches(r.password_hash, password)) {
      if (r) {
        const failed = r.failed + 1;
        this.db.run('UPDATE staff SET failed = ?, locked_until = ? WHERE id = ?', failed >= MAX_FAILED ? 0 : failed, failed >= MAX_FAILED ? now + LOCK_MS : null, r.id);
        // Пять неверных паролей подряд — возможно, подбирают
        if (failed >= MAX_FAILED) this.log('staff.locked', '', { name: r.name, login: r.login });
      }
      throw new HallError('BAD_CREDENTIALS', 'Неверный логин или пароль');
    }
    const token = randomBytes(32).toString('base64url');
    this.db.run('UPDATE staff SET failed = 0, locked_until = NULL WHERE id = ?', r.id);
    this.db.run('DELETE FROM staff_tokens WHERE expires_at <= ?', now);
    this.db.run('INSERT INTO staff_tokens (token_hash, staff_id, created_at, expires_at) VALUES (?, ?, ?, ?)', sha(token), r.id, now, now + TOKEN_HOURS * 3_600_000);
    return { token, staff: view(r) };
  }

  /** Кто вошёл с этим ключом; null — ключ не действует */
  byToken(token: string | null | undefined): StaffView | null {
    if (!token || token.length < 20 || token.length > 100) return null;
    const r = this.db.get<StaffRow>(
      'SELECT s.* FROM staff_tokens t JOIN staff s ON s.id = t.staff_id WHERE t.token_hash = ? AND t.expires_at > ? AND s.active = 1',
      sha(token), this.now(),
    );
    return r ? view(r) : null;
  }

  /* ---------- Сотрудники с сайта Tillo ---------- */

  /** Как войти этим логином: свой сотрудник кассы, сотрудник с сайта или такого в кассе нет */
  kindOf(loginRaw: string): 'local' | 'cloud' | 'none' {
    const r = this.db.get<StaffRow>('SELECT * FROM staff WHERE login = ?', loginRaw.trim().toLowerCase());
    return !r ? 'none' : r.cloud_user_id === null ? 'local' : 'cloud';
  }

  /** У сотрудника с сайта есть сохранённый вход — войдёт и без интернета */
  canLoginOffline(loginRaw: string): boolean {
    const r = this.db.get<StaffRow>('SELECT * FROM staff WHERE login = ? AND cloud_user_id IS NOT NULL', loginRaw.trim().toLowerCase());
    return !!r && !!r.active && !!r.password_hash;
  }

  /**
   * Сайт подтвердил логин и пароль: сотрудник появляется в кассе (или обновляется) и получает сохранённый вход —
   * проверочную запись этого пароля в кассе. Логин свой у кассы важнее: такой логин с сайта не заводится.
   */
  saveCloud(u: CloudStaff, password: string): void {
    const login = u.login.trim().toLowerCase();
    const hash = hashPassword(password);
    this.db.tx(() => this.putCloud(u, login, hash));
  }

  private putCloud(u: CloudStaff, login: string, hash: string): void {
    const clash = this.db.get<StaffRow>('SELECT * FROM staff WHERE login = ? AND (cloud_user_id IS NULL OR cloud_user_id <> ?)', login, u.userId);
    if (clash?.cloud_user_id === null) throw new HallError('DUPLICATE', 'Такой логин уже есть у сотрудника кассы');
    // Логин когда-то был у другого сотрудника сайта — тот уходит из кассы
    if (clash) {
      this.db.run(`UPDATE staff SET login = ?, active = 0, password_hash = '' WHERE id = ?`, `${clash.login}~${clash.id}`.slice(0, 40), clash.id);
      this.db.run('DELETE FROM staff_tokens WHERE staff_id = ?', clash.id);
    }
    const cur = this.db.get<StaffRow>('SELECT * FROM staff WHERE cloud_user_id = ?', u.userId);
    if (cur) {
      this.db.run(
        'UPDATE staff SET login = ?, name = ?, role = ?, active = 1, password_hash = ?, cloud_version = ?, failed = 0, locked_until = NULL WHERE id = ?',
        login, u.name.slice(0, 60), u.role, hash, u.version, cur.id,
      );
    } else {
      this.db.run(
        'INSERT INTO staff (login, name, password_hash, role, created_at, cloud_user_id, cloud_version) VALUES (?, ?, ?, ?, ?, ?, ?)',
        login, u.name.slice(0, 60), hash, u.role, this.now(), u.userId, u.version,
      );
    }
  }

  /**
   * Свежий список с сайта: кого там больше нет — не пускать; у кого сменился пароль, роль или доступ —
   * забыть сохранённый вход (войдёт снова через сайт). Вошедшие такие сотрудники выходят.
   */
  applyCloudList(list: CloudStaff[]): void {
    const by = new Map(list.map((u) => [u.userId, u]));
    this.db.tx(() => {
      for (const r of this.db.all<StaffRow>('SELECT * FROM staff WHERE cloud_user_id IS NOT NULL')) {
        const u = by.get(r.cloud_user_id!);
        if (!u) {
          if (r.active) this.db.run(`UPDATE staff SET active = 0, password_hash = '' WHERE id = ?`, r.id);
          this.db.run('DELETE FROM staff_tokens WHERE staff_id = ?', r.id);
        } else if (u.version !== r.cloud_version) {
          this.db.run(`UPDATE staff SET name = ?, role = ?, password_hash = '', cloud_version = ? WHERE id = ?`, u.name.slice(0, 60), u.role, u.version, r.id);
          this.db.run('DELETE FROM staff_tokens WHERE staff_id = ?', r.id);
        } else if (u.name !== r.name) {
          this.db.run('UPDATE staff SET name = ? WHERE id = ?', u.name.slice(0, 60), r.id);
        }
      }
    });
  }

  /** Касса отключена от сайта: сотрудники с сайта больше не входят. Вызывается внутри транзакции отключения */
  dropCloud(): void {
    this.db.run('DELETE FROM staff_tokens WHERE staff_id IN (SELECT id FROM staff WHERE cloud_user_id IS NOT NULL)');
    this.db.run(`UPDATE staff SET active = 0, password_hash = '' WHERE cloud_user_id IS NOT NULL`);
  }

  logout(token: string): void {
    this.db.run('DELETE FROM staff_tokens WHERE token_hash = ?', sha(token));
  }
}
