import assert from 'node:assert/strict';
import { base, pool, owner, admin, operator, rpc, report, asApi, rpcFails, authFn, legacyPerm, setAdmin, test, loginToken } from './kit.js';

/** Сотрудники, вход и права */
export default function staffAuthTests() {

  test(220, 'права: кассир не видит отчёты и не управляет сотрудниками', async () => {
    assert.equal((await asApi(report(operator, {}))).status, 403);
    assert.equal((await asApi(rpc().users.list())).status, 403);
    assert.equal((await asApi(rpc().products.save({ name: 'X', price: 1 }))).status, 403);
  });

  test(230, 'сотрудники: нельзя снять с себя staff.manage и понизить последнего владельца', async () => {
    const list = await rpc(owner).users.list();
    const me = list.users.find((u: any) => u.username === 'owner')!;
    const r = await asApi(rpc(owner).users.update({ id: me.id, fullName: 'Владелец', role: 'admin', permissions: [] }));
    assert.equal(r.status, 400);
    const opUser = list.users.find((u: any) => u.username === 'op')!;
    // Состав прав кассира по умолчанию (порядок — «ядро, потом модули», экран смотрит только «есть или нет»)
    assert.deepEqual([...opUser.permissions].filter(legacyPerm).sort(), ['session.start', 'session.close', 'bar.sell', 'shift.open', 'shift.close', 'bookings.manage', 'visits.manage', 'visits.pay', 'orders.manage', 'orders.pay', 'shop.manage', 'shop.pay', 'delivery.manage', 'hotel.manage', 'hotel.pay', 'tournaments.manage', 'school.manage', 'school.pay'].sort());

    // Администратор не выдаёт больше, чем есть у него, и не меняет администраторов (в том числе себя)
    const admUser = list.users.find((u: any) => u.username === 'adm')!;
    assert.equal((await asApi(rpc(admin).users.update({ id: admUser.id, fullName: 'Админ', role: 'admin', writeoffLimit: 99_000_000 }))).status, 403);
    assert.equal((await asApi(rpc(owner).users.password({ id: admUser.id, newPassword: 'other-pass-1' }))).status, 200);
    setAdmin((await loginToken({ username: 'adm', password: 'other-pass-1' })));
    const grant = await asApi(rpc(admin).users.create({ username: 'opx', password: 'opx-password', fullName: 'Кассир X', role: 'operator', permissions: ['session.start', 'debts.approve'] }));
    assert.equal(grant.status, 403);
    assert.equal(grant.data.field, 'permissions');
    const big = await asApi(rpc(admin).users.update({ id: opUser.id, fullName: 'Кассир', role: 'operator', permissions: opUser.permissions, writeoffLimit: 99_000_000 }));
    assert.equal(big.data.field, 'writeoffLimit');
    const ownerUser = list.users.find((u: any) => u.username === 'owner')!;
    assert.equal((await asApi(rpc(admin).users.password({ id: ownerUser.id, newPassword: 'hacked-pass-1' }))).status, 403);
    // Кассиром администратор управляет как прежде
    await rpc(admin).users.update({ id: opUser.id, fullName: 'Кассир', role: 'operator', permissions: opUser.permissions });
  });

  test(270, 'безопасность: health/db не раскрывает детали, пароль сотрудника — минимум 8 символов', async () => {
    const hr = await fetch(base + '/health/db');
    assert.match(hr.headers.get('permissions-policy') ?? '', /camera=\(self\), microphone=\(\)/);
    const h = await hr.json();
    assert.deepEqual(h, { ok: true });
    const short = await asApi(rpc(owner).users.create({ username: 'shortpw', password: '1234567', fullName: 'Тест', role: 'operator' }));
    assert.equal(short.status, 400);
    const self = await asApi(rpc(owner).auth.changePassword({ currentPassword: 'secret1', newPassword: '1234567' }));
    assert.equal(self.status, 400);
    const big = await authFn('login', { username: 'x'.repeat(300_000), password: 'x' });
    assert.equal(big.status, 413);
    // Неверная дата в фильтре — 400, а не ошибка сервера
    assert.equal((await asApi(rpc(owner).club.sessions.history({ from: 'abc' }))).status, 400);
  });

  test(490, 'повтор украденного refresh гасит все сессии аккаунта, гонка вкладок — нет', async () => {
    const cookiePair = (res: { headers: Headers }) => {
      const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') ?? ''];
      const line = list.find((c) => c.startsWith('gc_refresh=')) ?? '';
      return line.split(';')[0];
    };
    const loginDev = async () => {
      const res = await authFn('login', { username: 'reuse1', password: 'reuse-pass-1' });
      const data = (await res.json()) as { token: string };
      assert.equal(res.status, 200);
      return { cookie: cookiePair(res), token: data.token };
    };
    await rpc(owner).users.create({ username: 'reuse1', password: 'reuse-pass-1', fullName: 'Проверка сессии', role: 'operator' });

    process.env.REFRESH_REUSE_GRACE_MS = '0';
    const dev1 = await loginDev();
    const dev2 = await loginDev();
    const rotated = await authFn('refresh', {}, { Cookie: dev1.cookie });
    assert.equal(rotated.status, 200);
    const cookie1b = cookiePair(rotated);
    const token1b = ((await rotated.json()) as { token: string }).token;
    const stolen = await authFn('refresh', {}, { Cookie: dev1.cookie });
    assert.equal(stolen.status, 401);
    assert.equal(((await stolen.json()) as { code: string }).code, 'SESSION_REUSE');
    assert.equal((await authFn('refresh', {}, { Cookie: cookie1b })).status, 401, 'новая сессия того же устройства погашена');
    assert.equal((await authFn('refresh', {}, { Cookie: dev2.cookie })).status, 401, 'второе устройство погашено');
    assert.equal((await asApi(rpc(dev1.token).auth.me())).status, 401);
    assert.equal((await asApi(rpc(token1b).auth.me())).status, 401);
    assert.equal((await asApi(rpc(dev2.token).auth.me())).status, 401);

    process.env.REFRESH_REUSE_GRACE_MS = '60000';
    const dev3 = await loginDev();
    const rot = await authFn('refresh', {}, { Cookie: dev3.cookie });
    assert.equal(rot.status, 200);
    const cookie3b = cookiePair(rot);
    const race = await authFn('refresh', {}, { Cookie: dev3.cookie });
    assert.equal(race.status, 401);
    assert.equal(((await race.json()) as { code: string }).code, 'REFRESH_RACE');
    assert.equal((await authFn('refresh', {}, { Cookie: cookie3b })).status, 200, 'гонка двух вкладок не гасит новую сессию');
    delete process.env.REFRESH_REUSE_GRACE_MS;
  });

  test(690, 'автовыход при простое: настройка бизнеса, только для сотрудников', async () => {
    const biz = await rpc(owner).settings.business();
    assert.equal(biz.idleLogoutMin, 0);
    assert.equal((await rpc().auth.me()).idleLogoutMin, 0);
    const base = { name: biz.name, phone: biz.phone, address: biz.address, openTime: biz.openTime, closeTime: biz.closeTime };
    assert.equal((await asApi(rpc(owner).settings.saveBusiness({ ...base, idleLogoutMin: 20 as never }))).status, 400);
    assert.equal((await asApi(rpc().settings.saveBusiness({ ...base, idleLogoutMin: 15 }))).status, 403);
    try {
      await rpc(owner).settings.saveBusiness({ ...base, idleLogoutMin: 15 });
      assert.equal((await rpc().auth.me()).idleLogoutMin, 15);
      assert.equal((await rpc(admin).auth.me()).idleLogoutMin, 15);
      // Владельца автовыход не касается
      assert.equal((await rpc(owner).auth.me()).idleLogoutMin, 0);
    } finally {
      await rpc(owner).settings.saveBusiness({ ...base, idleLogoutMin: 0 });
    }
  });

  test(870, 'сотрудник без денежных прав не видит деньги: долги клиентов, смену, продажи, онлайн-оплаты', async () => {
    const login = async (u: string, pw: string) =>
      (await loginToken({ username: u, password: pw }));
    await rpc(admin).users.create({ username: 'waiter-audit', password: 'waiter-pass-9', fullName: 'Официант', role: 'waiter' });
    const waiter = await login('waiter-audit', 'waiter-pass-9');
    const cu = await rpc(owner).customers.create({ name: 'Должник Аудит', phone: '+998 90 111 22 99' });
    await rpc(owner).customers.update({ id: cu.id, name: 'Должник Аудит', personalLimit: 500_000 });
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });

    const mine = (await rpc(owner).customers.list({ q: "Должник Аудит" }))[0];
    assert.equal(mine.personalLimit, 500_000);
    const seen = (await rpc(waiter).customers.list({ q: "Должник Аудит" }))[0];
    assert.equal(seen.name, 'Должник Аудит', 'выбрать клиента по имени официант может');
    assert.equal(seen.personalLimit, null);
    assert.equal(seen.debt, 0);
    assert.equal((await asApi(rpc(waiter).customers.card({ id: cu.id }))).status, 403, 'карточка с долгом и историей — нет');

    const cur = (await rpc(waiter).shifts.current()).shift;
    assert.ok(cur, 'что смена открыта — видно');
    assert.equal(cur.expectedCash, undefined, 'деньги смены — нет');
    assert.equal(cur.cashStart, undefined);
    await assert.rejects(rpc(waiter).shifts.get({ id: cur.id }), rpcFails(403));
    assert.equal((await asApi(rpc(waiter).sales.list({}))).status, 403);
    await assert.rejects(rpc(waiter).payments.online.list({}), rpcFails(403));
    await assert.rejects(rpc(waiter).club.sessions.history({}), rpcFails(403));
    assert.equal((await asApi(rpc(waiter).payments.online.create({ amount: 5000 }))).status, 403);

    // Кривые параметры — ошибка запроса, а не сервера
    await assert.rejects(rpc(owner).shifts.list({ limit: -5 }), rpcFails(400, 'VALIDATION', 'limit'));
    await assert.rejects(rpc(owner).audit.list({ limit: -1 }), rpcFails(400, 'VALIDATION', 'limit'));
    await assert.rejects(rpc(owner).customers.list({ limit: -1 }), rpcFails(400, 'VALIDATION', 'limit'));
    await assert.rejects(rpc(owner).products.top({ limit: -1 }), rpcFails(400, 'VALIDATION', 'limit'));
    await assert.rejects(rpc(owner).sales.list({ limit: -1 }), rpcFails(400, 'VALIDATION', 'limit'));
    assert.equal((await asApi(rpc(owner).customers.create({ name: 'Нуль\u0000байт' }))).status < 500, true);
  });
  test(975, 'пароли: новые — scrypt; старый bcrypt входит и пересчитывается; проверка не держит сервер', async () => {
    const { hashPassword, passwordMatches } = await import('../core/lib/password.js');
    const bcrypt = (await import('bcryptjs')).default;
    await pool.query(`INSERT INTO users (business_id, username, password_hash, full_name, role) VALUES (1, 'old_hash_user', $1, 'Старый хеш', 'operator')`, [await bcrypt.hash('old-pass-1', 4)]);
    const hashOf = async () => (await pool.query(`SELECT password_hash FROM users WHERE username = 'old_hash_user'`)).rows[0].password_hash as string;
    assert.equal((await authFn('login', { username: 'old_hash_user', password: 'wrong-pass' })).status, 401);
    assert.match(await hashOf(), /^\$2/, 'неверный пароль хеш не трогает');
    assert.equal((await authFn('login', { username: 'old_hash_user', password: 'old-pass-1' })).status, 200);
    const fresh = await hashOf();
    assert.match(fresh, /^scrypt\$15\$8\$1\$/, 'после входа — новый хеш');
    assert.equal((await authFn('login', { username: 'old_hash_user', password: 'old-pass-1' })).status, 200, 'тот же пароль входит с новым хешем');
    assert.equal(await hashOf(), fresh, 'новый хеш больше не пересчитывается');
    // Хеш с солью: одинаковые пароли — разные хеши; чужой пароль, пустой хеш и испорченный хеш — «нет»
    const [h1, h2] = [await hashPassword('same-pass'), await hashPassword('same-pass')];
    assert.notEqual(h1, h2);
    assert.equal(await passwordMatches(h1, 'same-pass'), true);
    assert.equal(await passwordMatches(h1, 'other-pass'), false);
    assert.equal(await passwordMatches(null, 'same-pass'), false);
    assert.equal(await passwordMatches('scrypt$15$8$1$broken', 'same-pass'), false);
    // Пока считается пароль, сервер отвечает остальным: таймер в 10 мс не опаздывает на время проверки (~85 мс)
    const started = performance.now();
    let late = 0;
    const tick = new Promise<void>((resolve) => setTimeout(() => { late = performance.now() - started - 10; resolve(); }, 10));
    await Promise.all([passwordMatches(h1, 'same-pass'), passwordMatches(h1, 'same-pass'), tick]);
    assert.ok(late < 40, `основной поток ждал ${late.toFixed(0)} мс`);
  });
  test(970, 'безопасность: неверные пароли по логину — короткая пауза, а не долгая блокировка; успех и время сбрасывают счёт', async () => {
    const { loginPauseSeconds } = await import('../core/auth/auth.service.js');
    assert.deepEqual([1, 4, 5, 6, 7, 8, 20].map(loginPauseSeconds), [0, 0, 30, 60, 120, 300, 300]);
    const bcrypt = (await import('bcryptjs')).default;
    await pool.query(`INSERT INTO users (business_id, username, password_hash, full_name, role) VALUES (1, 'pause_user', $1, 'Пауза', 'operator')`, [await bcrypt.hash('right-pass-1', 4)]);
    const login = async (password: string) => {
      const r = await authFn('login', { username: 'Pause_User', password });
      return { status: r.status, data: (await r.json()) as any };
    };
    const row = async () => (await pool.query(`SELECT failed_logins, locked_until, last_failed_at FROM users WHERE username = 'pause_user'`)).rows[0];
    for (let i = 0; i < 5; i++) assert.equal((await login('wrong')).status, 401);
    // Пятая неудача — пауза около 30 секунд; правильный пароль в паузу тоже ждёт, при этом ожидание — секунды, не минуты
    const paused = await login('right-pass-1');
    assert.equal(paused.status, 429);
    assert.equal(paused.data.code, 'LOCKED');
    assert.match(paused.data.error, /\d+ сек\./);
    const left = ((await row()).locked_until as Date).getTime() - Date.now();
    assert.ok(left > 0 && left <= 31_000, `пауза ${left} мс`);
    // Попытки во время паузы счёт не увеличивают (чужой не продлит её, нажимая снова)
    assert.equal((await row()).failed_logins, 5);
    // Пауза прошла: правильный пароль входит и всё сбрасывает
    await pool.query(`UPDATE users SET locked_until = now() - interval '1 second' WHERE username = 'pause_user'`);
    assert.equal((await login('right-pass-1')).status, 200);
    assert.deepEqual([(await row()).failed_logins, (await row()).locked_until, (await row()).last_failed_at], [0, null, null]);
    // Следующая неудача после паузы — дольше (счёт не сброшен, пока не было успеха или 30 минут тишины)
    await pool.query(`UPDATE users SET failed_logins = 5, last_failed_at = now(), locked_until = NULL WHERE username = 'pause_user'`);
    assert.equal((await login('wrong')).status, 401);
    const second = await row();
    assert.equal(second.failed_logins, 6);
    assert.ok(((second.locked_until as Date).getTime() - Date.now()) > 40_000, 'вторая пауза около минуты');
    // Старые неудачи забываются: через час тишины опечатка снова «первая»
    await pool.query(`UPDATE users SET failed_logins = 4, last_failed_at = now() - interval '1 hour', locked_until = NULL WHERE username = 'pause_user'`);
    assert.equal((await login('wrong')).status, 401);
    assert.deepEqual([(await row()).failed_logins, (await row()).locked_until], [1, null]);
  });

  test(249, 'вход: двадцать человек в одну секунду — сервер не ждёт сам себя', async () => {
    // Вход, обновление сессии и новый вход разом: каждый занимает системное соединение, а их пять
    const t0 = Date.now();
    const enter = () => authFn('login', { username: 'op', password: 'secret1' });
    const first = await Promise.all(Array.from({ length: 20 }, enter));
    assert.deepEqual([...new Set(first.map((r) => r.status))], [200]);
    const cookies = first.map((r) => String(r.headers.get('set-cookie')).split(';')[0]);
    const again = await Promise.all(cookies.map((cookie) => authFn('refresh', {}, { cookie })));
    assert.deepEqual([...new Set(again.map((r) => r.status))], [200]);
    // И сводка владельца по всем его бизнесам: каждая держит соединение своего и берёт второе
    const all = await Promise.all(Array.from({ length: 20 }, () => rpc(owner).account.overview({})));
    assert.equal(all.length, 20);
    assert.ok(Date.now() - t0 < 10_000, `заняло ${Date.now() - t0} мс`);
  });

  test(251, 'вход: пока считаются пароли, кассы работают — база ими не занята', async () => {
    const logins = Promise.all(Array.from({ length: 10 }, () => authFn('login', { username: 'op', password: 'secret1' }).then((r) => r.status)));
    await new Promise((r) => setTimeout(r, 150));
    // Очередь паролей стоит, а системные соединения свободны: проверка входа каждого запроса идёт через них
    const busy = await pool.query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND state LIKE 'idle in transaction%'`);
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 12 }, () => rpc().shifts.current()));
    assert.ok(Date.now() - t0 < 1_500, `кассы ждали ${Date.now() - t0} мс`);
    assert.equal(busy.rows[0].n, 0);
    assert.deepEqual([...new Set(await logins)], [200]);
  });
}
