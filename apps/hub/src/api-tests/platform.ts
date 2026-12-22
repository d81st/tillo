import assert from 'node:assert/strict';
import { base, pool, owner, rpc, summary, rpcError, asApi, rpcFails, authFn, setModules, age, test, loginToken } from './kit.js';

/** Платформа, несколько бизнесов, регистрация и подписка */
export default function platformTests() {

  test(410, 'много клубов: суперадмин регистрирует клуб, но не видит данных; клубы не видят друг друга', async () => {
    const loginAs = async (username: string, password: string) => {
      const r = await authFn('login', { username, password });
      return { status: r.status, data: (await r.json()) as any };
    };
    const root = (await loginAs('root', 'root-password-1')).data;
    assert.equal(root.user.role, 'superadmin');
    assert.equal(root.user.businessId, null);
    // Данные клубов суперадмину закрыты
    await assert.rejects(rpc(root.token).club.stations.list(), rpcFails(403, 'PLATFORM_ONLY'));
    assert.equal((await asApi(rpc(root.token).customers.list({}))).data.code, 'PLATFORM_ONLY');
    // А платформа закрыта владельцу клуба
    assert.equal((await asApi(rpc(owner).platform.businesses())).status, 403);

    // Логин уникален во всей системе
    const dupLogin = await asApi(rpc(root.token).platform.createBusiness({ name: 'Клуб 2', ownerUsername: 'ADM', ownerFullName: 'Х' }));
    assert.equal(dupLogin.status, 409);
    const created = await rpc(root.token).platform.createBusiness({ name: 'Клуб 2', ownerUsername: 'own2', ownerFullName: 'Второй владелец' });
    assert.match(created.owner.tempPassword, /^[a-z2-9]{5}-[a-z2-9]{5}$/);
    const businesses = await rpc(root.token).platform.businesses();
    assert.equal(businesses.length, 2);
    assert.equal(businesses[1].owner!.username, 'own2');
    assert.equal(businesses[1].owner!.mustChangePassword, true);
    assert.equal(Object.keys(businesses[1]).includes('revenue'), false);

    // Временный пароль: до смены — только смена пароля
    const first = (await loginAs('own2', created.owner.tempPassword)).data;
    assert.equal(first.user.mustChangePassword, true);
    assert.equal((await asApi(rpc(first.token).customers.list({}))).data.code, 'PASSWORD_CHANGE_REQUIRED');
    await assert.rejects(rpc(first.token).club.stations.list(), rpcFails(403, 'PASSWORD_CHANGE_REQUIRED'));
    await rpc(first.token).auth.changePassword({ currentPassword: created.owner.tempPassword, newPassword: 'own2-password' });
    const own2 = (await loginAs('own2', 'own2-password')).data.token;

    // Новый клуб начинает без модулей: окно первого входа, владелец выбирает сам
    const me2 = await rpc(own2).auth.me();
    assert.equal(me2.onboardingDone, false);
    assert.deepEqual(me2.modules, []);
    await assert.rejects(rpc(own2).club.stations.list(), rpcFails(403, 'MODULE_OFF'));
    await rpc(own2).settings.onboarding({ name: 'Клуб 2', modules: ['stations', 'shifts'] });
    const me2b = await rpc(own2).auth.me();
    assert.equal(me2b.onboardingDone, true);
    assert.deepEqual(me2b.modules, ['stations', 'shifts']);
    assert.equal((await asApi(rpc(own2).products.list())).data.code, 'MODULE_OFF');

    // Пустой клуб: ни точек, ни клиентов, ни сотрудников, ни аудита первого клуба
    assert.equal((await rpc(own2).club.stations.list()).length, 0);
    assert.equal((await rpc(own2).customers.list({})).length, 0);
    // «Долги» в этом клубе не включены — сервер их не выполняет
    assert.equal((await asApi(rpc(own2).debts.debtors({}))).data.code, 'MODULE_OFF');
    const staff = await rpc(own2).users.list();
    assert.deepEqual(staff.users.map((u: any) => u.username), ['own2']);
    const audit2 = await rpc(own2).audit.list({});
    assert.ok(audit2.rows.length > 0 && audit2.rows.every((e) => e.action.startsWith('platform.') || e.action.startsWith('settings.')));
    const biz = await rpc(own2).settings.business();
    assert.equal(biz.name, 'Клуб 2');

    // Чужие записи по номеру недоступны — ни прочитать, ни изменить
    const business1Customer = (await pool.query(`SELECT id FROM customers WHERE business_id = 1 LIMIT 1`)).rows[0].id;
    assert.equal((await asApi(rpc(own2).customers.card({ id: business1Customer }))).status, 404);
    assert.equal((await asApi(rpc(own2).debts.ledger({ id: business1Customer }))).data.code, 'MODULE_OFF');
    const hijack = await rpcError(rpc(own2).club.stations.save({ id: 1, name: 'Взлом', hourlyRate: 1 }));
    assert.equal(hijack?.status, 404);
    assert.equal((await pool.query(`SELECT name FROM stations WHERE id = 1`)).rows[0].name, 'PS 1');

    // Свои данные второго клуба живут отдельно: своя точка, своя смена параллельно со сменой клуба 1
    await rpc(own2).users.create({ username: 'op2', password: 'op2-password', fullName: 'Кассир 2', role: 'operator' });
    assert.equal((await asApi(rpc(own2).users.create({ username: 'own3', password: 'own3-password', fullName: 'Х', role: 'owner' }))).data.code, 'ONE_OWNER');
    const st2 = await rpc(own2).club.stations.save({ name: 'Стол А', hourlyRate: 20000 });
    const op2 = (await loginAs('op2', 'op2-password')).data.token;
    await rpc(op2).shifts.open({ cashStart: 0 });
    assert.equal((await asApi(rpc(op2).club.sessions.start({ stationId: 1 }))).status, 404);
    const s2 = await rpc(op2).club.sessions.start({ stationId: st2.id });
    assert.equal((await pool.query(`SELECT business_id FROM sessions WHERE id = $1`, [s2.id])).rows[0].business_id, created.id);
    assert.ok(!(await rpc().club.stations.list()).some((x) => x.id === st2.id));
    // Без модуля «Долги» закрыть сессию в долг нельзя, даже запросом в обход интерфейса
    await age(s2.id, 30);
    assert.equal((await asApi(rpc(op2).club.sessions.close({ id: s2.id, settlement: { payments: [], debt: { customerName: 'Обход' } } }))).data.code, 'MODULE_OFF');
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM debts WHERE business_id = $1`, [created.id])).rows[0].n, 0);
    // Связанные модули: бот без долгов и бронь без точек не включаются
    const noDebts = await asApi(rpc(own2).settings.saveModules({ modules: ['stations', 'shifts', 'telegram'] }));
    assert.equal(noDebts.status, 400);
    assert.equal(noDebts.data.field, 'modules');
    assert.equal((await asApi(rpc(own2).settings.saveModules({ modules: ['shifts', 'bookings'] }))).status, 400);
    // Модуль с незакрытой работой выключить нельзя
    assert.equal((await asApi(rpc(own2).settings.saveModules({ modules: ['shifts'] }))).data.code, 'MODULE_BUSY');

    // Клуб «только долги»: без точек, бара и смен — долг принимается и оплачивается без смены
    const c3 = await rpc(root.token).platform.createBusiness({ name: 'Клуб 3', ownerUsername: 'own3debts', ownerFullName: 'Третий' });
    const t3 = (await loginAs('own3debts', c3.owner.tempPassword)).data.token;
    await rpc(t3).auth.changePassword({ currentPassword: c3.owner.tempPassword, newPassword: 'own3-password' });
    const own3 = (await loginAs('own3debts', 'own3-password')).data.token;
    assert.equal((await asApi(rpc(own3).settings.onboarding({ name: 'Клуб 3', modules: ['telegram'] }))).data.field, 'modules');
    await rpc(own3).settings.onboarding({ name: 'Клуб 3', modules: ['debts'] });
    // С включёнными «Долгами» чужой клиент всё равно не виден
    assert.equal((await asApi(rpc(own3).debts.ledger({ id: business1Customer }))).status, 404);
    assert.equal((await asApi(rpc(own3).products.list())).data.code, 'MODULE_OFF');
    await assert.rejects(rpc(own3).club.stations.list(), rpcFails(403, 'MODULE_OFF'));
    await assert.rejects(rpc(own3).shifts.current(), rpcFails(403, 'MODULE_OFF'));
    await assert.rejects(rpc(own3).expenses.list({}), rpcFails(403, 'MODULE_OFF'));
    // Владелец сам долг не записывает — это делает кассир с правом на долги
    assert.equal((await asApi(rpc(own3).debts.create({ customerName: 'Сардор', amount: 15000 }))).status, 403);
    await rpc(own3).users.create({ username: 'op3debts', password: 'op3-password', fullName: 'Кассир 3', role: 'operator', permissions: ['session.close', 'debts.manage'] });
    const op3 = (await loginAs('op3debts', 'op3-password')).data.token;
    const d3 = await rpc(op3).debts.create({ customerName: 'Сардор', phone: '+998 93 555 66 77', amount: 15000, reason: 'Игра' });
    const paid3 = await rpc(op3).debts.pay({ id: d3.customerId, amount: 5000, method: 'cash' });
    assert.equal(paid3.remaining, 10000);
    assert.equal((await pool.query(`SELECT shift_id FROM payments WHERE debt_id = $1`, [d3.id])).rows[0].shift_id, null);
    const sum3 = await summary(own3);
    assert.equal(sum3.debts.total, 10000);
    assert.equal(sum3.debts.unapprovedTotal, 5000);
    // «Не сходится» — с комментарием; потом можно утвердить
    const a3 = (await rpc(own3).debts.approvals({})).rows[0];
    assert.equal((await asApi(rpc(own3).debts.dispute({ id: a3.paymentId, note: '' }))).data.field, 'note');
    await rpc(own3).debts.dispute({ id: a3.paymentId, note: 'В кассе на 5000 меньше' });
    const disputed = (await rpc(own3).debts.approvals({})).rows[0];
    assert.equal(disputed.status, 'disputed');
    assert.equal(disputed.note, 'В кассе на 5000 меньше');
    await rpc(own3).debts.approve({ paymentIds: [a3.paymentId] });
    assert.equal((await rpc(own3).debts.approvals({})).rows.length, 0);
    // «Только что» в клубе без точек: погашения и долги, без чужих событий
    const act3 = await rpc(own3).reports.activity({});
    assert.ok(act3.rows.length > 0 && act3.rows.every((x: any) => ['repay', 'debt'].includes(x.kind)), JSON.stringify(act3.rows));
    // Поиск в клубе без точек и бара: только клиенты, и только свои
    const s3 = await rpc(own3).search.find({ q: "Сар" });
    assert.deepEqual([s3.stations.length, s3.products.length, s3.sessions.length], [0, 0, 0]);
    assert.ok(s3.customers.length >= 1 && s3.customers.every((c: any) => c.name.startsWith('Сар')), JSON.stringify(s3.customers));
    assert.equal((await rpc(own3).search.find({ q: "PS" })).stations.length, 0);
    // Пока клиенты должны, «Долги» не выключить — иначе долги пропали бы из виду
    assert.equal((await asApi(rpc(own3).settings.saveModules({ modules: [] }))).data.code, 'MODULE_BUSY');

    // Опрос без лишнего трафика: данные не изменились — 304 без тела; изменились — снова 200.
    // Сводка клуба без точек, смен и бара их не считает; время сервера — в заголовке, не в теле
    // Сводка — читающая функция: экран шлёт If-None-Match (shared/api.ts, rpcFetch), сервер отвечает 304 без тела
    const get = (etag?: string) =>
      // Как клиент: fetch с If-None-Match сам добавил бы Cache-Control: no-cache, и сервер ответил бы целиком
      fetch(`${base}/rpc/reports/summary`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${own3}`, 'Content-Type': 'application/json', ...(etag ? { 'If-None-Match': etag, 'Cache-Control': 'max-age=0' } : {}) },
        body: '{"json":{}}',
      });
    const p1 = await get();
    const sumEtag = p1.headers.get('etag')!;
    assert.ok(sumEtag);
    assert.equal(p1.headers.get('cache-control'), 'no-store');
    assert.ok(p1.headers.get('x-server-now'));
    const body1 = (await p1.json()).json;
    assert.equal(body1.serverNow, undefined);
    assert.deepEqual(body1.stations, { total: 0, busy: 0, timeUp: 0, paused: 0 });
    assert.equal(body1.shift, null);
    const p2 = await get(sumEtag);
    assert.equal(p2.status, 304);
    assert.equal(await p2.text(), '');
    assert.ok(p2.headers.get('x-server-now'));
    // Номер запроса: свой у каждого ответа, а номер от прокси (Render — rndr-id) сохраняется, если он безопасного вида
    assert.match(p1.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
    assert.notEqual(p1.headers.get('x-request-id'), p2.headers.get('x-request-id'));
    const withId = await fetch(base + '/health', { headers: { 'rndr-id': 'abc-123-def' } });
    assert.equal(withId.headers.get('x-request-id'), 'abc-123-def');
    const badId = await fetch(base + '/health', { headers: { 'X-Request-Id': 'a b<script>' } });
    assert.match(badId.headers.get('x-request-id') ?? '', /^[0-9a-f-]{36}$/);
    await rpc(op3).debts.pay({ id: d3.customerId, amount: 1000, method: 'card' });
    const p3 = await get(sumEtag);
    assert.equal(p3.status, 200);
    assert.equal((await p3.json()).json.debts.unapprovedTotal, 1000);

    // Блокировка клуба: вход и уже выданные токены перестают работать; разблокировка возвращает доступ
    await rpc(root.token).platform.block({ id: created.id, reason: 'Не оплачено' });
    assert.equal((await loginAs('own2', 'own2-password')).data.code, 'BUSINESS_BLOCKED');
    assert.equal((await asApi(rpc(op2).customers.list({}))).data.code, 'BUSINESS_BLOCKED');
    await assert.rejects(rpc(op2).club.stations.list(), rpcFails(403, 'BUSINESS_BLOCKED'));
    assert.ok((await rpc().club.stations.list()).length > 0);
    await rpc(root.token).platform.unblock({ id: created.id });

    // Сброс пароля владельца: новый временный пароль и запись в журнале клуба
    const reset = await rpc(root.token).platform.resetOwnerPassword({ id: created.id });
    assert.equal((await loginAs('own2', 'own2-password')).status, 401);
    const again = (await loginAs('own2', reset.owner.tempPassword)).data;
    assert.equal(again.user.mustChangePassword, true);
    const log = await pool.query(`SELECT business_id FROM audit_log WHERE action = 'platform.owner_password_reset'`);
    assert.deepEqual(log.rows.map((r) => r.business_id), [created.id]);
  });

  test(480, 'несколько бизнесов в одном аккаунте: новый бизнес, переключение, сводка, общий пароль, подключение входа', async () => {
    const login = async (username: string, password: string) => {
      const r = await authFn('login', { username, password });
      return { status: r.status, data: (await r.json()) as any };
    };
    const root = (await login('root', 'root-password-1')).data.token;
    const reg = async (name: string, ownerUsername: string, password: string) => {
      const c = await rpc(root).platform.createBusiness({ name, ownerUsername, ownerFullName: 'Ислом' });
      const first = (await login(ownerUsername, c.owner.tempPassword)).data.token;
      await rpc(first).auth.changePassword({ currentPassword: c.owner.tempPassword, newPassword: password });
      return c.id as number;
    };
    const businessA = await reg('Бильярд Ислома', 'multi', 'multi-pass-1');
    const a = (await login('multi', 'multi-pass-1')).data;
    assert.equal(a.user.businessId, businessA);
    assert.equal(a.user.businesses.length, 1);

    // Новый бизнес добавляет владелец — и сразу в него переходит
    assert.equal((await asApi(rpc().account.createBusiness({ name: 'X', industry: 'salon' }))).status, 403, 'кассир не добавляет');
    assert.equal((await asApi(rpc(a.token).account.createBusiness({ name: 'X', industry: 'bakery' as never }))).data.field, 'industry');
    const b = await rpc(a.token).account.createBusiness({ name: 'Салон Ислома', industry: 'salon' });
    const businessB = b.user.businessId;
    assert.notEqual(businessB, businessA);
    assert.equal(b.user.industry, 'salon');
    assert.equal(b.user.role, 'owner');
    assert.equal(b.user.onboardingDone, false);
    assert.equal(b.user.username, 'multi');
    assert.deepEqual(b.user.businesses.map((x: any) => x.businessId), [businessA, businessB]);
    // Бизнесы не видят друг друга: в новом — ни клиентов, ни сотрудников первого
    await rpc(b.token).settings.onboarding({ name: 'Салон Ислома', modules: ['salon', 'shifts', 'debts'] });
    assert.equal((await rpc(b.token).customers.list({})).length, 0);
    const staffB = await rpc(b.token).users.list();
    assert.equal(staffB.users.length, 1);
    assert.equal(staffB.users[0].sharedLogin, true);
    // Лента «Только что» у бизнеса без бара и столов: первой в ней идёт часть салона — типы колонок не спорят
    assert.ok(Array.isArray((await rpc(b.token).reports.activity({ limit: 12 })).rows));

    // Следующий вход открывает последний бизнес; переключение — только в свои бизнесы
    const again = (await login('multi', 'multi-pass-1')).data;
    assert.equal(again.user.businessId, businessB);
    const back = await rpc(again.token).auth.switch({ businessId: businessA });
    assert.equal(back.user.businessId, businessA);
    assert.equal(back.user.industry, 'game_club');
    assert.equal((await asApi(rpc(back.token).auth.switch({ businessId: 1 }))).data.code, 'NOT_MEMBER');
    assert.equal((await login('multi', 'multi-pass-1')).data.user.businessId, businessA);

    // Сводка «Все мои бизнесы»: каждый бизнес отдельно и итог
    const ov = await rpc(back.token).account.overview();
    assert.equal(ov.businesses.length, 2);
    assert.ok(ov.businesses.find((x: any) => x.businessId === businessA)!.current);
    assert.equal(typeof ov.businesses[1].numbers!.revenue, 'number');
    assert.equal(ov.businesses[1].debts, 0);
    assert.equal(ov.total!.numbers.revenue, ov.businesses[0].numbers!.revenue + ov.businesses[1].numbers!.revenue);
    assert.equal((await asApi(rpc(root).account.overview())).status, 403);

    // Пароль общий: сменили из второго бизнеса — новым паролем входим везде
    await rpc(b.token).auth.changePassword({ currentPassword: 'multi-pass-1', newPassword: 'multi-pass-2' });
    assert.equal((await login('multi', 'multi-pass-1')).status, 401);
    const c = (await login('multi', 'multi-pass-2')).data;
    // Сотрудник со входом из другого бизнеса: пароль ему здесь не сбросить
    const memberB = staffB.users[0].id;
    assert.equal((await asApi(rpc(owner).users.password({ id: memberB, newPassword: 'zzzzzzzz' }))).status, 404, 'чужой бизнес не виден');

    // Подключить второй вход: раньше на третий бизнес был свой логин
    const businessC = await reg('Филиал', 'multi2', 'multi2-pass');
    assert.equal((await asApi(rpc(c.token).account.link({ username: 'multi2', password: 'wrong' }))).data.code, 'BAD_CREDENTIALS');
    assert.equal((await asApi(rpc(c.token).account.link({ username: 'multi', password: 'multi-pass-2' }))).data.code, 'SAME_ACCOUNT');
    const linked = await rpc(c.token).account.link({ username: 'multi2', password: 'multi2-pass' });
    assert.equal(linked.linked, 1);
    assert.deepEqual(linked.businesses.map((x: any) => x.businessId).sort(), [businessA, businessB, businessC].sort());
    assert.equal((await login('multi2', 'multi2-pass')).status, 401, 'старый вход больше не работает');
    const d = (await login('multi', 'multi-pass-2')).data;
    const inC = await rpc(d.token).auth.switch({ businessId: businessC });
    assert.equal(inC.user.businessName, 'Филиал');
    assert.equal(inC.user.username, 'multi');

    // Безопасность паролей: свой пароль — только с текущим; чужой общий вход не сбросить
    const me = (await rpc(owner).auth.me()).id;
    assert.equal((await asApi(rpc(owner).users.password({ id: me, newPassword: 'takeover-1' }))).data.code, 'OWN_PASSWORD', 'украденной сессией свой пароль не сменить');
    // Администратор этого клуба подключил вход своего собственного бизнеса — владелец клуба больше не сбрасывает ему пароль
    const sp = await rpc(owner).users.create({ username: 'spanx', password: 'spanx-pass-1', fullName: 'Администратор со своим бизнесом', role: 'admin' });
    await reg('Свой бизнес администратора', 'spanown', 'spanown-pass');
    const spanTok = (await login('spanx', 'spanx-pass-1')).data.token;
    await rpc(spanTok).account.link({ username: 'spanown', password: 'spanown-pass' });
    assert.equal((await asApi(rpc(owner).users.password({ id: sp.id, newPassword: 'takeover-2' }))).data.code, 'SHARED_LOGIN', 'чужой бизнес администратора не забрать сбросом пароля');
    assert.equal((await rpc(owner).users.list()).users.find((x: any) => x.id === sp.id)!.sharedLogin, true);
    assert.equal((await login('spanx', 'spanx-pass-1')).status, 200);
    // Общий вход нельзя сделать кассиром — для этого отдельный логин
    assert.equal((await asApi(rpc(owner).users.update({ id: sp.id, fullName: 'Администратор со своим бизнесом', role: 'operator', discountLimitPct: 0, writeoffLimit: 0 }))).data.code, 'SHARED_LOGIN');

    // Переключение бизнесов — только у владельца и администратора
    await rpc(owner).users.create({ username: 'solo1', password: 'solo1-pass-1', fullName: 'Кассир', role: 'operator' });
    const soloTok = (await login('solo1', 'solo1-pass-1')).data.token;
    assert.equal((await asApi(rpc(soloTok).account.link({ username: 'spanown', password: 'spanown-pass' }))).status, 403, 'кассир вход не подключает');
    assert.equal((await asApi(rpc(soloTok).auth.switch({ businessId: businessA }))).status, 403, 'кассир бизнесы не переключает');
    assert.equal((await rpc(soloTok).auth.me()).businesses.length, 1);
    // Вход сотрудника к себе не подключить: у сотрудника в каждом бизнесе отдельный логин
    const inA = await rpc(d.token).auth.switch({ businessId: businessA });
    assert.equal((await asApi(rpc(inA.token).account.link({ username: 'solo1', password: 'solo1-pass-1' }))).data.code, 'NOT_MANAGER');

    // Владелец добавляет администратора из своего другого бизнеса — без пароля
    await rpc(inA.token).users.create({ username: 'adma', password: 'adma-pass-12', fullName: 'Управляющий', role: 'admin' });
    const inB = await rpc(inA.token).auth.switch({ businessId: businessB! });
    const cand = await rpc(inB.token).users.attachableAdmins();
    const adma = cand.find((x: any) => x.username === 'adma');
    assert.ok(adma, 'администратор бизнеса А виден в списке');
    assert.equal((await asApi(rpc(soloTok).users.attachAdmin({ accountId: adma.accountId }))).status, 403);
    await rpc(inB.token).users.attachAdmin({ accountId: adma.accountId });
    assert.equal((await asApi(rpc(inB.token).users.attachAdmin({ accountId: adma.accountId }))).data.code, 'DUPLICATE');
    const admaLogin = (await login('adma', 'adma-pass-12')).data;
    assert.deepEqual(admaLogin.user.businesses.map((x: any) => x.businessId).sort(), [businessA, businessB].sort());
    const admaB = await rpc(admaLogin.token).auth.switch({ businessId: businessB! });
    assert.equal(admaB.user.role, 'admin');
    assert.equal(admaB.user.businessId, businessB);

    // Смена пароля выкидывает другие устройства: refresh-cookie другого устройства больше не работает
    const dev1 = await authFn('login', { username: 'spanx', password: 'spanx-pass-1' });
    const cookie1 = (dev1.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(cookie1.includes('='), 'refresh-cookie выдана');
    const dev2 = await authFn('login', { username: 'spanx', password: 'spanx-pass-1' });
    await rpc(((await dev2.json()) as any).token).auth.changePassword({ currentPassword: 'spanx-pass-1', newPassword: 'spanx-pass-2' });
    assert.equal((await authFn('refresh', {}, { Cookie: cookie1 })).status, 401, 'сессия другого устройства закрыта');
    assert.equal((await asApi(rpc(((await dev1.json()) as any).token).auth.me())).status, 401, 'access-токен другого устройства тоже погашен');
  });

  test(700, 'платформа: входы сотрудников без данных клиентов', async () => {
    const rootRes = await authFn('login', { username: 'root', password: 'root-password-1' }, { 'User-Agent': 'Mozilla/5.0 (Linux) Chrome/120.0' });
    const root = ((await rootRes.json()) as { token: string }).token;
    // Второй вход того же человека с того же браузера — не новая строка, а счётчик у устройства
    await authFn('login', { username: 'root', password: 'root-password-1' }, { 'User-Agent': 'Mozilla/5.0 (Linux) Chrome/120.0' });
    const view = await rpc(root).platform.security();
    const mine = view.people.find((p: { username: string }) => p.username === 'root');
    assert.ok(mine, 'свой вход виден');
    assert.equal(mine.online, true);
    assert.ok(mine.sessionCount >= 2);
    const chrome = mine.devices.find((d: { device: string }) => d.device === 'Chrome · Linux');
    assert.ok(chrome && chrome.count >= 2, 'одинаковые входы — одной строкой со счётчиком');
    assert.equal(view.people.filter((p: { username: string }) => p.username === 'root').length, 1, 'человек — одной строкой');
    assert.equal(view.people.some((p: { username: string }) => p.username === 'owner'), true);
    assert.equal(view.totals.openSessions >= view.totals.people, true);
    assert.ok(Array.isArray(view.closed));
    assert.equal(JSON.stringify(view).includes('password'), false);
    assert.equal(JSON.stringify(view).includes('token_hash'), false);
    assert.equal((await asApi(rpc().platform.security())).status, 403);
  });

  test(705, 'платформа: замеры скорости — функции по времени, без данных бизнесов, только администратору системы', async () => {
    const rootRes = await authFn('login', { username: 'root', password: 'root-password-1' });
    const root = ((await rootRes.json()) as { token: string }).token;
    await rpc(owner).customers.list({});
    // Перебор несуществующих адресов (сканеры) не заводит новых строк — память не растёт
    for (const x of ['a1', 'b2', 'c3']) await fetch(`${base}/scan-${x}`);
    // Замер пишется, когда ответ закрылся, — клиент может прочитать ответ чуть раньше: ждём до секунды
    let v = await rpc(root).platform.performance();
    for (let i = 0; i < 20 && !v.calls.some((c) => c.key === 'POST /api/rpc/customers/list'); i++) {
      await new Promise((r) => setTimeout(r, 50));
      v = await rpc(root).platform.performance();
    }
    const call = v.calls.find((c) => c.key === 'POST /api/rpc/customers/list');
    assert.ok(call && call.count >= 1, 'вызов функции посчитан');
    assert.ok(call.p95Ms >= call.p50Ms && call.maxMs >= call.p95Ms);
    assert.ok(v.calls.every((c) => !/\/\d+(\/|$)/.test(c.key)), 'номера в адресах — :id');
    assert.ok(!v.calls.some((c) => c.key.includes('scan-')), 'несуществующие адреса — одной строкой');
    assert.ok(v.eventLoop.p99Ms >= 0 && v.memory.rssMb > 0);
    assert.ok(v.slowQueries.every((q) => !/'[^']*'/.test(q.sql) || q.sql.includes('$')), 'запросы — без значений');
    assert.equal((await asApi(rpc(owner).platform.performance())).status, 403);
  });

  test(830, 'регистрация и подписка: бизнес регистрируется сам, пробный период, после окончания — только просмотр, оплата продлевает', async () => {
    const signup = (body: Parameters<ReturnType<typeof rpc>['signup']['register']>[0]) => asApi(rpc('').signup.register(body));
    const root = (await loginToken({ username: 'root', password: 'root-password-1' }));
    const form = { businessName: 'Чайхана Новая', fullName: 'Жасур', phone: '90 123 45 67', username: 'jasur', password: 'jasur-pass-1' };
    const state = async (t: string) => (await rpc(t).auth.me()).subscription.state;

    // По умолчанию регистрация закрыта; открывает её только администратор системы
    assert.deepEqual(await rpc('').signup.info(), { open: false, trialDays: 14 });
    assert.equal((await signup(form)).data.code, 'SIGNUP_CLOSED');
    const settings = { signupOpen: true, trialDays: 7, graceDays: 2, payContact: 'Telegram @tillo' };
    assert.equal((await asApi(rpc(owner).platform.billing.saveSettings(settings))).status, 403);
    await rpc(root).platform.billing.saveSettings(settings);
    assert.deepEqual(await rpc('').signup.info(), { open: true, trialDays: 7 });

    // Проверки формы: занятый логин, телефон, короткий пароль, ловушка для ботов
    assert.equal((await signup({ ...form, username: 'owner' })).data.field, 'username');
    assert.equal((await signup({ ...form, phone: '123' })).data.field, 'phone');
    assert.equal((await signup({ ...form, password: 'short' })).data.field, 'password');
    assert.equal((await signup({ ...form, website: 'http://spam' })).status, 400);

    const reg = await signup(form);
    assert.equal(reg.status, 200, JSON.stringify(reg.data));
    const tok = reg.data.token as string;
    const u = reg.data.user;
    assert.deepEqual([u.role, u.businessName, u.mustChangePassword, u.onboardingDone], ['owner', 'Чайхана Новая', false, false]);
    assert.deepEqual([u.subscription.state, u.subscription.daysLeft, u.subscription.readOnly], ['trial', 7, false]);
    const B = u.businessId as number;
    // Входит своим паролем; бизнес пустой — чужих данных в нём нет
    assert.equal((await asApi(rpc('').auth.login({ username: 'jasur', password: 'jasur-pass-1' }))).status, 200);
    await rpc(tok).settings.onboarding({ name: 'Чайхана Новая', modules: ['cafe', 'bar'], industry: 'cafe' });
    assert.equal((await rpc(tok).products.list()).length, 0);

    // Администратор системы видит, откуда бизнес и телефон для связи; прежние бизнесы работают без ограничения
    const row = (await rpc(root).platform.businesses()).find((x: any) => x.id === B);
    assert.deepEqual([row!.signupSource, row!.contactPhone, row!.subscription.state], ['self', '+998901234567', 'trial']);
    assert.equal(await state(owner), 'free');

    // Тарифы ведёт администратор системы; владелец видит действующие и как оплатить
    const plan = await rpc(root).platform.billing.savePlan({ name: 'Базовый', price: 150000, description: 'Одна точка' });
    const hidden = await rpc(root).platform.billing.savePlan({ name: 'Старый', price: 1, isActive: false });
    let mine = await rpc(tok).billing.mine();
    assert.deepEqual([mine.subscription.state, mine.plans.map((x: any) => x.name), mine.payContact, mine.payments.length], ['trial', ['Базовый'], 'Telegram @tillo', 0]);
    assert.equal((await asApi(rpc().billing.mine())).status, 403, 'кассиру подписка не показывается');
    assert.equal((await asApi(rpc(tok).platform.billing.get())).status, 403);

    // Пробный период закончился: льготные дни — работает, дальше — только просмотр
    await pool.query(`UPDATE businesses SET trial_until = now() - interval '1 day' WHERE id = $1`, [B]);
    assert.equal(await state(tok), 'grace');
    await rpc(tok).products.save({ name: 'Чай', price: 5000, trackStock: false });
    await pool.query(`UPDATE businesses SET trial_until = now() - interval '5 days' WHERE id = $1`, [B]);
    const me = await rpc(tok).auth.me();
    assert.deepEqual([me.subscription.state, me.subscription.readOnly], ['expired', true]);
    const denied = await asApi(rpc(tok).products.save({ name: 'Плов', price: 30000, trackStock: false }));
    assert.deepEqual([denied.status, denied.data.code], [402, 'SUBSCRIPTION_EXPIRED']);
    assert.equal((await rpc(tok).products.list()).length, 1, 'данные видны');
    // Серверные функции — так же: читающая работает, изменяющая — нет (раньше любая функция считалась изменяющей)
    assert.ok(Array.isArray((await rpc(tok).pult.announcements.list()).rows), 'чтение функцией при закончившейся подписке');
    assert.deepEqual(
      await rpcError(rpc(tok).pult.announcements.create({ text: 'Плов' })).then((e) => [e?.status, e?.body.code]),
      [402, 'SUBSCRIPTION_EXPIRED'],
    );
    assert.equal((await asApi(rpc('').auth.login({ username: 'jasur', password: 'jasur-pass-1' }))).status, 200, 'войти можно');
    assert.equal((await rpc(tok).billing.mine()).subscription.state, 'expired');

    // Оплата: срок от сегодня, тариф и история; повторная оплата продлевает от конца срока
    assert.equal((await asApi(rpc(root).platform.billing.recordPayment({ businessId: B, planId: 999999, months: 1, amount: 1 }))).data.field, 'planId');
    await rpc(root).platform.billing.recordPayment({ businessId: B, planId: plan.id, months: 1, amount: 150000, note: 'наличными' });
    mine = await rpc(tok).billing.mine();
    assert.deepEqual([mine.subscription.state, mine.subscription.planName, mine.payments.length, mine.payments[0].amount], ['paid', 'Базовый', 1, 150000]);
    assert.ok(mine.subscription.daysLeft! >= 28 && mine.subscription.daysLeft! <= 31);
    await rpc(tok).products.save({ name: 'Плов', price: 30000, trackStock: false });
    // Сам себе оплату владелец не запишет
    assert.equal((await asApi(rpc(tok).platform.billing.recordPayment({ businessId: B, planId: plan.id, months: 1, amount: 150000 }))).status, 403);
    await rpc(root).platform.billing.recordPayment({ businessId: B, months: 2, amount: 300000 });
    const days = (await rpc(tok).auth.me()).subscription.daysLeft;
    assert.ok(days! >= 88 && days! <= 93, `три месяца подряд, а не от сегодня: ${days}`);
    assert.equal((await rpc(root).platform.billing.payments({ businessId: B })).length, 2);
    // Оплаты записаны в журнал бизнеса — владелец их видит
    assert.equal(Number((await pool.query(`SELECT COUNT(*) FROM audit_log WHERE business_id = $1 AND action = 'platform.subscription_payment'`, [B])).rows[0].count), 2);

    // Продление пробного периода и «без ограничения»
    await pool.query(`UPDATE businesses SET paid_until = now() - interval '10 days', trial_until = now() - interval '40 days' WHERE id = $1`, [B]);
    assert.equal(await state(tok), 'expired');
    const day = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await rpc(root).platform.billing.setAccess({ businessId: B, trialUntil: day });
    assert.equal(await state(tok), 'trial');
    await pool.query(`UPDATE businesses SET trial_until = now() - interval '40 days' WHERE id = $1`, [B]);
    await rpc(root).platform.billing.setAccess({ businessId: B, free: true });
    assert.equal(await state(tok), 'free');
    assert.equal((await asApi(rpc(root).platform.billing.setAccess({ businessId: B }))).status, 400);

    // Новый бизнес владельца получает свой пробный период; тариф можно удалить — история оплат остаётся
    const second = await rpc(tok).account.createBusiness({ name: 'Чайхана 2', industry: 'cafe' });
    assert.equal(second.user.subscription.state, 'trial');
    // Отрасль «ПК-клуб»: компьютеры ведёт приложение, на сайте — точки (приставки), бар, смены; чужой отрасли в списке нет
    const pcClub = await rpc(tok).account.createBusiness({ name: 'ПК-клуб Тест', industry: 'pc_club' });
    assert.equal(pcClub.user.industry, 'pc_club');
    await rpc(pcClub.token).settings.onboarding({ name: 'ПК-клуб Тест', industry: 'pc_club', modules: ['stations', 'bar', 'shifts', 'debts'] });
    assert.equal((await asApi(rpc(pcClub.token).settings.saveModules({ modules: ['stations', 'bar', 'shifts', 'debts', 'salon'] }))).data.code, 'OWN_BUSINESS');
    assert.equal((await asApi(rpc(tok).account.createBusiness({ name: 'Клиника', industry: 'clinic' as never }))).status, 400);
    await rpc(root).platform.billing.removePlan({ id: plan.id });
    await rpc(root).platform.billing.removePlan({ id: hidden.id });
    assert.equal((await rpc(root).platform.billing.payments({ businessId: B }))[1].planName, 'Базовый');
    // Закрыли регистрацию — снова нельзя
    await rpc(root).platform.billing.saveSettings({ signupOpen: false, trialDays: 14, graceDays: 3, payContact: '' });
    assert.equal((await signup({ ...form, username: 'jasur2' })).data.code, 'SIGNUP_CLOSED');
  });

  test(840, 'подписка по модулям: цена = ядро + модули, за компьютер сверх включённых, пробный срок нового модуля, год = 10 месяцев', async () => {
    const root = ((await (await authFn('login', { username: 'root', password: 'root-password-1' })).json()) as any).token as string;
    const was = (await pool.query('SELECT modules, module_since FROM business_settings WHERE business_id = 1')).rows[0];
    const settings = { signupOpen: false, trialDays: 14, graceDays: 3, payContact: '' };
    try {
      // Цены не заданы — владельцу ничего не показывается
      assert.equal((await rpc(owner).billing.mine()).quote.priced, false);
      await setModules(['stations', 'bar', 'pchall']);
      await pool.query(`UPDATE business_settings SET module_since = '{}'::jsonb WHERE business_id = 1`);
      await rpc(root).platform.billing.saveSettings({ ...settings, corePrice: 100000, yearMonths: 10, moduleTrialDays: 14 });
      // Цены ведёт только администратор системы; неизвестный модуль и «единицы» у модуля без единиц — отказ
      const prices = [
        { module: 'bar', price: 20000, unitPrice: 0, includedUnits: 0 },
        { module: 'pchall', price: 50000, unitPrice: 3000, includedUnits: 2 },
      ];
      assert.equal((await asApi(rpc(owner).platform.billing.savePrices({ prices }))).status, 403);
      assert.equal((await asApi(rpc(root).platform.billing.savePrices({ prices: [{ module: 'nope', price: 1, unitPrice: 0, includedUnits: 0 }] }))).status, 400);
      assert.equal((await asApi(rpc(root).platform.billing.savePrices({ prices: [{ module: 'bar', price: 1, unitPrice: 5, includedUnits: 0 }] }))).status, 400);
      const saved = await rpc(root).platform.billing.savePrices({ prices });
      assert.deepEqual(saved.prices.find((x: any) => x.module === 'pchall'), { module: 'pchall', label: 'ПК-зал', price: 50000, unitPrice: 3000, includedUnits: 2, unitLabel: 'компьютер' });
      // К компьютерам, что остались от других проверок, добавляем пять; сверх двух включённых — по 3 000
      const have = (await pool.query('SELECT COUNT(*)::int AS n FROM pc_hosts WHERE business_id = 1 AND is_active')).rows[0].n as number;
      const pcCost = 50000 + Math.max(0, have + 5 - 2) * 3000;
      for (let i = 1; i <= 5; i++) await pool.query(`INSERT INTO pc_hosts (business_id, ext_id, name) VALUES (1, $1, $2)`, [`bill-${i}`, `ПК ${i}`]);
      let q = (await rpc(owner).billing.mine()).quote;
      assert.equal(q.priced, true);
      assert.equal(q.lines[0].amount, 100000);
      assert.equal(q.lines.find((l: any) => l.title === 'ПК-зал')!.amount, pcCost);
      assert.equal(q.month, 100000 + 20000 + pcCost);
      assert.equal(q.year, q.month * 10, 'год вперёд — десять месяцев');
      assert.match(q.lines.find((l: any) => l.title === 'ПК-зал')!.note, new RegExp(`${have + 5} компьютер.*из них 2 включено`));
      // Администратор видит цену чужого бизнеса, не заходя в него
      assert.equal((await rpc(root).platform.billing.quote({ businessId: 1 })).month, q.month);
      // Модуль, включённый только что, первые 14 дней бесплатен; повторное включение срок не обновляет
      const base = [...new Set([...(was.modules as string[]).filter((m) => m !== 'pchall'), 'stations', 'bar'])];
      await setModules(base);
      await pool.query(`UPDATE business_settings SET module_since = '{}'::jsonb WHERE business_id = 1`);
      await rpc(owner).settings.saveModules({ modules: [...base, 'pchall'] as never });
      const since = (await pool.query('SELECT module_since FROM business_settings WHERE business_id = 1')).rows[0].module_since;
      assert.ok(since.pchall && !since.bar, 'отмечен только что включённый модуль');
      q = (await rpc(owner).billing.mine()).quote;
      assert.equal(q.lines.find((l: any) => l.title === 'ПК-зал')!.amount, 0);
      assert.match(q.lines.find((l: any) => l.title === 'ПК-зал')!.note, /пробный срок до/);
      assert.equal(q.month, 100000 + 20000, 'в цене пока ядро и бар');
      await pool.query(`UPDATE business_settings SET module_since = jsonb_set(module_since, '{pchall}', to_jsonb(to_char(now() - interval '20 days', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))) WHERE business_id = 1`);
      assert.equal((await rpc(owner).billing.mine()).quote.lines.find((l: any) => l.title === 'ПК-зал')!.amount, pcCost);
    } finally {
      await pool.query(`DELETE FROM pc_hosts WHERE ext_id LIKE 'bill-%'`);
      await pool.query('DELETE FROM billing_module_prices');
      await pool.query('UPDATE platform_settings SET core_price = 0, year_months = 10, module_trial_days = 14 WHERE id = 1');
      await pool.query('UPDATE business_settings SET modules = $1, module_since = $2 WHERE business_id = 1', [was.modules, was.module_since]);
    }
  });

  test(990, 'демо-бизнес: наполняется функциями кассира с историей по дням, удаляется целиком, настоящий бизнес не удалить', async () => {
    const root = await loginToken({ username: 'root', password: 'root-password-1' });
    const kinds = (await rpc(root).platform.demo.scenarios()).map((x) => x.kind);
    assert.deepEqual(kinds.sort(), ['game_club', 'pc_club']);
    assert.equal((await asApi(rpc(owner).platform.demo.create({ kind: 'game_club' }))).status, 403, 'только администратору системы');
    const before = (await pool.query('SELECT (SELECT COUNT(*) FROM sessions WHERE business_id = 1) + (SELECT COUNT(*) FROM payments WHERE business_id = 1) AS n')).rows[0].n;
    const ready = async (id: number) => {
      for (let i = 0; i < 240; i++) {
        const d = (await rpc(root).platform.demo.list()).find((x) => x.id === id)!;
        if (!d.building) return d;
        await new Promise((r) => setTimeout(r, 250));
      }
      throw new Error('демо не наполнилось за минуту');
    };
    const club = await rpc(root).platform.demo.create({ kind: 'game_club', days: 2 });
    const pc = await rpc(root).platform.demo.create({ kind: 'pc_club', days: 2 });
    assert.equal((await ready(club.id)).error, null);
    assert.equal((await ready(pc.id)).error, null);

    // Вход демо — сразу, без первой настройки и смены пароля
    const boss = await loginToken({ username: club.login, password: club.password });
    const me = await rpc(boss).auth.me();
    assert.equal(me.onboardingDone, true);
    assert.equal(me.mustChangePassword, false);
    // История — в прошлых днях: смены открыты в 12:00 и сданы в 23:55 своего дня, сессии и оплаты — в тех же днях
    const days = await pool.query<{ d: string; opened: string; closed: string }>(
      `SELECT (opened_at AT TIME ZONE 'Asia/Tashkent')::date::text AS d, to_char(opened_at AT TIME ZONE 'Asia/Tashkent', 'HH24:MI') AS opened,
              to_char(closed_at AT TIME ZONE 'Asia/Tashkent', 'HH24:MI') AS closed
       FROM shifts WHERE business_id = $1 AND closed_at IS NOT NULL ORDER BY opened_at`,
      [club.id],
    );
    assert.equal(days.rows.length, 2);
    assert.ok(days.rows.every((r) => r.opened === '12:00' && r.closed === '23:55'), JSON.stringify(days.rows));
    const byDay = await pool.query<{ n: number }>(
      `SELECT COUNT(DISTINCT (created_at AT TIME ZONE 'Asia/Tashkent')::date)::int AS n FROM payments WHERE business_id = $1 AND created_at < date_trunc('day', now() AT TIME ZONE 'Asia/Tashkent') AT TIME ZONE 'Asia/Tashkent'`,
      [club.id],
    );
    assert.equal(byDay.rows[0].n, 2, 'оплаты разошлись по прошлым дням');
    assert.ok((await rpc(boss).club.stations.list()).some((s) => s.activeSession), 'сейчас часть точек занята');
    assert.ok((await pool.query('SELECT COUNT(*)::int AS n FROM pc_sessions WHERE business_id = $1', [pc.id])).rows[0].n > 20, 'ПК-клуб получил сессии от «кассы»');
    // Защита журналов вернулась, права роли приложения — как были
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'O'")).rows[0].n, 0);

    // Удалить можно только демо — и только администратору системы
    assert.equal((await asApi(rpc(root).platform.demo.remove({ id: 1 }))).data.code, 'NOT_DEMO');
    assert.equal((await asApi(rpc(owner).platform.demo.remove({ id: club.id }))).status, 403);
    await rpc(root).platform.demo.remove({ id: club.id });
    await rpc(root).platform.demo.remove({ id: pc.id });
    const left = await pool.query<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM businesses WHERE id = ANY($1)) + (SELECT COUNT(*) FROM debt_ledger WHERE business_id = ANY($1))
            + (SELECT COUNT(*) FROM payments WHERE business_id = ANY($1)) + (SELECT COUNT(*) FROM pc_sessions WHERE business_id = ANY($1)) AS n`,
      [[club.id, pc.id]],
    );
    assert.equal(Number(left.rows[0].n), 0, 'от демо ничего не осталось');
    assert.equal((await pool.query("SELECT COUNT(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'O'")).rows[0].n, 0);
    assert.equal((await pool.query("SELECT has_table_privilege('tillo_app', 'bookings', 'DELETE') AS d")).rows[0].d, false, 'право удаления броней снова отозвано');
    const after = (await pool.query('SELECT (SELECT COUNT(*) FROM sessions WHERE business_id = 1) + (SELECT COUNT(*) FROM payments WHERE business_id = 1) AS n')).rows[0].n;
    assert.equal(after, before, 'настоящий бизнес не тронут');
  });
}
