import assert from 'node:assert/strict';
import { base, pool, appPool, owner, admin, operator, productIds, rpc, report, summary, rpcError, asApi, rpcFails, authFn, nearMidnight, age, setOperator, test } from './kit.js';

/** Клуб: брони, план зала, абонементы, устройства, точки, турниры */
export default function clubTests() {

  test(420, 'брони: пересечения запрещены, стол держится под бронь, «пришёл» превращает бронь в сессию, неявки', { skip: nearMidnight }, async () => {
    // Модуль включает владелец; бронируют кассир и администратор, владелец только смотрит
    const mods = (await rpc(owner).auth.me()).modules as string[];
    const bk = (t = operator) => rpc(t).club.bookings;
    await assert.rejects(bk(owner).day({}), rpcFails(403, 'MODULE_OFF'));
    assert.equal((await asApi(rpc(owner).settings.saveModules({ modules: ['bar', 'bookings'] }))).data.field, 'modules');
    await rpc(owner).settings.saveModules({ modules: [...mods, 'bookings'] as never });
    const stA = await rpc(owner).club.stations.save({ name: 'Бронь A', zone: 'B', hourlyRate: 60000, sortOrder: 50 });
    const stB = await rpc(owner).club.stations.save({ name: 'Бронь B', zone: 'B', hourlyRate: 60000, sortOrder: 51 });
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });

    const inMin = (m: number) => ({ startsAt: new Date(Date.now() + m * 60_000).toISOString() });
    const booking = { stationId: stA.id, customerName: 'Бронь Клиент', phone: '+998 90 777 88 99', ...inMin(60), minutes: 60 };
    await assert.rejects(bk(owner).save(booking), rpcFails(403));
    const b1 = await bk().save(booking);
    assert.equal(b1.status, 'booked');
    assert.equal(b1.minutes, 60);
    // Пересечение и прошлое время
    await assert.rejects(bk().save({ ...booking, ...inMin(90) }), rpcFails(409, 'BOOKING_OVERLAP'));
    assert.equal((await rpcError(bk().save({ ...booking, ...inMin(-60) })))?.body.field, 'startsAt');
    assert.equal((await rpcError(bk().save({ ...booking, ...inMin(60 * 24 * 400) })))?.body.field, 'startsAt');
    assert.equal((await rpcError(bk().save({ ...booking, minutes: 5 })))?.body.field, 'minutes');

    // Клиент без брони: «без лимита» за 2 часа до брони — нельзя; «по времени» — только до её начала
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stA.id }))).data.code, 'BOOKING_SOON');
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stA.id, mode: 'time', minutes: 90 }))).data.code, 'BOOKING_SOON');
    const walk = await rpc().club.sessions.start({ stationId: stA.id, mode: 'time', minutes: 30 });
    // Продлить за начало брони нельзя
    assert.equal((await asApi(rpc().club.sessions.extend({ id: walk.id, minutes: 60 }))).data.code, 'BOOKING_SOON');
    await rpc().club.sessions.cancel({ id: walk.id });

    // Бронь началась — стол держится для клиента; «Пришёл» — старт по брони
    const b2 = await bk().save({ ...booking, stationId: stB.id, ...inMin(0), minutes: 120 });
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stB.id, mode: 'time', minutes: 30 }))).data.code, 'BOOKED_NOW');
    const sum = await summary(owner);
    assert.ok(sum.bookings.upcoming.some((x: any) => x.id === b2.id && x.waiting));
    const s2 = await rpc().club.sessions.start({ stationId: stB.id, mode: 'time', minutes: 120, bookingId: b2.id });
    assert.equal(s2.customerName, 'Бронь Клиент');
    const day = await bk(owner).day({});
    assert.equal(day.rows.find((x) => x.id === b2.id)?.status, 'arrived');
    assert.equal((await asApi(rpc().club.sessions.start({ stationId: stB.id, bookingId: b2.id }))).data.code, 'BOOKING_CLOSED');
    await rpc().club.sessions.cancel({ id: s2.id });

    // Точку с бронями не выключить
    assert.equal((await rpcError(rpc(owner).club.stations.save({ id: stA.id, name: 'Бронь A', zone: 'B', hourlyRate: 60000, groupEnabled: false, isActive: false, sortOrder: 50, icon: 'station' })))?.body.code, 'HAS_BOOKINGS');

    // Неявка: прошло «не пришёл» минут — бронь закрывается сама, стол свободен
    const b3 = await bk().save({ ...booking, stationId: stB.id, ...inMin(5), minutes: 30 });
    await pool.query(`UPDATE bookings SET starts_at = now() - interval '40 minutes', ends_at = now() - interval '10 minutes' WHERE id = $1`, [b3.id]);
    const after = await bk(owner).day({});
    assert.equal(after.rows.find((x) => x.id === b3.id)?.status, 'no_show');

    // Отмена — с причиной; изменить закрытую бронь нельзя
    await assert.rejects(bk().cancel({ id: b1.id, reason: 'x' }), rpcFails(400, 'VALIDATION', 'reason'));
    await bk().cancel({ id: b1.id, reason: 'Клиент перенёс' });
    assert.equal((await rpcError(bk().save({ ...booking, id: b1.id })))?.body.code, 'BOOKING_CLOSED');

    // История клиента и отчёт
    const hist = await bk(owner).ofCustomer({ customerId: b1.customerId! });
    assert.deepEqual([hist.total, hist.arrived, hist.noShow, hist.cancelled], [3, 1, 1, 1]);
    const rep = await report(owner, {});
    assert.equal(rep.bookings.total >= 2, true);
    // Журнал
    const log = await pool.query(`SELECT action FROM audit_log WHERE entity = 'booking' ORDER BY id`);
    for (const a of ['booking.create', 'booking.arrive', 'booking.no_show', 'booking.cancel']) assert.ok(log.rows.some((r) => r.action === a), a);
    // «Без лимита» (VIP): стол держится до закрытия клуба, старт по брони — без лимита, оплата по факту
    const tzName = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
    const closeBefore = (await pool.query(`SELECT close_time FROM business_settings WHERE business_id = 1`)).rows[0].close_time;
    await pool.query(`UPDATE business_settings SET close_time = ((now() + interval '6 hours') AT TIME ZONE $1)::time WHERE business_id = 1`, [tzName]);
    const vip = await bk().save({ stationId: stB.id, customerName: 'VIP Гость', ...inMin(10), unlimited: true });
    assert.equal(vip.unlimited, true);
    assert.ok(vip.minutes > 300 && vip.minutes <= 360, String(vip.minutes));
    assert.equal((await rpcError(bk().save({ ...booking, stationId: stB.id, ...inMin(180) })))?.body.code, 'BOOKING_OVERLAP');
    assert.equal((await rpcError(bk().save({ ...booking, stationId: stB.id, ...inMin(30), minutes: undefined })))?.body.field, 'minutes');
    const vipSession = await rpc().club.sessions.start({ stationId: stB.id, bookingId: vip.id });
    assert.equal(vipSession.mode, 'unlimited');
    await rpc().club.sessions.cancel({ id: vipSession.id });
    await pool.query(`UPDATE business_settings SET close_time = $1 WHERE business_id = 1`, [closeBefore]);

    // Мини-календарь: брони по дням месяца, отменённые не считаются; месяц — строго YYYY-MM
    const tz = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).format(new Date()).slice(0, 7);
    const cal = await bk(owner).month({ month });
    const calTotal = cal.days.reduce((n, d) => n + d.booked + d.done, 0);
    const dbTotal = (
      await pool.query(
        `SELECT COUNT(*)::int AS n FROM bookings WHERE business_id = 1 AND status <> 'cancelled' AND to_char(starts_at AT TIME ZONE $1, 'YYYY-MM') = $2`,
        [tz, month],
      )
    ).rows[0].n;
    assert.equal(calTotal, dbTotal);
    for (const bad of ['2026-13', '2026-1', "2026-01'--", '', '2026-01-01']) {
      await assert.rejects(bk(owner).month({ month: bad }), rpcFails(400), bad);
    }

    // Выключить модуль, пока есть ожидаемые брони, нельзя
    await bk().save({ ...booking, ...inMin(300) });
    assert.equal((await asApi(rpc(owner).settings.saveModules({ modules: mods as never }))).data.code, 'MODULE_BUSY');
  });
  test(430, 'план зала: этажи, комнаты и место точек сохраняются целиком, с проверками', async () => {
    const plan = (token = operator) => rpc(token).club.plan;
    assert.deepEqual(await plan().get(), { floors: [], placements: [] });
    const floor = (key: string, extra: object = {}): any => ({
      key,
      name: '2 этаж',
      hint: 'PlayStation',
      w: 24,
      h: 16,
      rooms: [{ id: 'r1', name: 'PS 1', type: 'ps', x: 0, y: 11, w: 8.5, h: 5 }],
      items: [{ id: 'd1', kind: 'door', label: 'Вход', x: 23.6, y: 8, w: 0.4, h: 2 }],
      ...extra,
    });
    const place = (stationId: number, floorKey: string, x = 2, y = 12) => ({ stationId, floorKey, x, y, w: 4, h: 3, rot: 2 });

    // Кассир смотрит план, но не меняет его
    await assert.rejects(plan().save({ floors: [floor('new-a')], placements: [] }), rpcFails(403));

    const saved = await plan(owner).save({ floors: [floor('new-a')], placements: [place(1, 'new-a')] });
    assert.equal(saved.floors.length, 1);
    const f1 = saved.floors[0];
    assert.deepEqual([f1.name, f1.w, f1.h, f1.rooms[0].name, f1.items[0].kind], ['2 этаж', 24, 16, 'PS 1', 'door']);
    assert.deepEqual(saved.placements, [{ stationId: 1, floorId: f1.id, x: 2, y: 12, w: 4, h: 3, rot: 2 }]);
    assert.deepEqual(await plan().get(), saved);
    assert.equal((await pool.query('SELECT business_id FROM floors WHERE id = $1', [f1.id])).rows[0].business_id, 1);

    // Проверки: за стенами этажа, несуществующий этаж, чужая точка, повтор, кривой id
    const bad = async (body: object, field: string) => {
      const e = await rpcError(plan(owner).save(body as never));
      assert.equal(e?.status, 400, JSON.stringify(e?.body));
      assert.equal(e?.body.field, field, JSON.stringify(e?.body));
    };
    // Свой текст схемы — как есть; без русского текста у схемы (ширина строкой) — текст функции «Неверный план» (meta.invalid)
    assert.equal((await rpcError(plan(owner).save({ floors: [floor('new-a', { items: [{ id: '<script>', kind: 'door', x: 1, y: 1, w: 1, h: 1 }] })], placements: [] })))?.message, 'Неверный id элемента плана');
    assert.equal((await rpcError(plan(owner).save({ floors: [floor('new-a', { w: 'широкий' })], placements: [] })))?.message, 'Неверный план');
    await bad({ floors: [floor('new-a', { rooms: [{ id: 'r1', name: 'Х', type: 'ps', x: 20, y: 0, w: 8, h: 4 }] })], placements: [] }, 'rooms');
    await bad({ floors: [floor('new-a')], placements: [place(1, 'new-a', 22, 2)] }, 'placements');
    await bad({ floors: [floor('new-a')], placements: [place(1, 'new-b')] }, 'placements');
    await bad({ floors: [floor('new-a')], placements: [place(999999, 'new-a')] }, 'placements');
    await bad({ floors: [floor('new-a')], placements: [place(1, 'new-a'), place(1, 'new-a', 10)] }, 'placements');
    await bad({ floors: [floor('new-a', { items: [{ id: '<script>', kind: 'door', x: 1, y: 1, w: 1, h: 1 }] })], placements: [] }, 'floors');
    assert.deepEqual(await plan().get(), saved, 'неудачное сохранение ничего не меняет');

    // Старый этаж по id + новый; точка переезжает на новый этаж
    const two = await plan(owner).save({ floors: [floor(String(f1.id)), floor('new-b', { name: 'Подвал', rooms: [], items: [] })], placements: [place(1, 'new-b'), place(2, String(f1.id))] });
    assert.equal(two.floors[0].id, f1.id);
    const basement = two.floors[1].id;
    assert.deepEqual(two.placements.map((p) => [p.stationId, p.floorId]), [[1, basement], [2, f1.id]]);

    // Удалили этаж — его точки уходят «не на план», сами точки остаются
    const one = await plan(owner).save({ floors: [floor(String(f1.id))], placements: [place(2, String(f1.id))] });
    assert.equal(one.floors.length, 1);
    assert.deepEqual(one.placements.map((p) => p.stationId), [2]);
    assert.equal((await pool.query('SELECT floor_id FROM stations WHERE id = 1')).rows[0].floor_id, null);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM floors')).rows[0].n, 1);
    assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'plan.update'`)).rowCount! >= 3);

    // План больше не нужен — пустой план
    await plan(owner).save({ floors: [], placements: [] });
    assert.deepEqual(await plan().get(), { floors: [], placements: [] });
  });

  test(630, 'абонементы: продажа предоплатой, сессия списывает минуты, доплата за нехватку, зона и срок, отмена с возвратом', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const ps = await rpc(owner).club.stations.save({ name: 'PS абонемент', zone: 'PlayStation', hourlyRate: 30000 });
    const vr = await rpc(owner).club.stations.save({ name: 'VR абонемент', zone: 'VR', hourlyRate: 60000 });
    const mem = (t = operator) => rpc(t).club.memberships;
    await assert.rejects(mem().savePlan({ name: 'X', minutes: 600, price: 1 }), rpcFails(403), 'тарифы абонементов ведёт владелец/админ');
    const plan = await mem(owner).savePlan({ name: '10 часов PS', minutes: 600, price: 250000, validDays: 30, zone: 'PlayStation' });
    const small = await mem(owner).savePlan({ name: '1 час', minutes: 60, price: 30000 });

    // Продажа: только за деньги, сумма должна сойтись; деньги — предоплата
    const before = await report(owner, {});
    assert.equal((await rpcError(mem().sell({ planId: plan.id, customer: { customerName: 'Абонент', phone: '+998907770011' }, settlement: { payments: [{ method: 'cash', amount: 1000 }] } })))?.body.field, 'payments');
    assert.equal((await rpcError(mem().sell({ planId: plan.id, customer: { customerName: 'Абонент', phone: '+998907770011' }, settlement: { payments: [], debt: { reason: 'x' } } } as never)))?.body.field, 'debt');
    const m = await mem().sell({ planId: plan.id, customer: { customerName: 'Абонент', phone: '+998907770011' }, payRest: 'cash' });
    assert.ok(m.soldAt instanceof Date, 'даты — датами');
    assert.equal(m.minutesLeft, 600);
    assert.equal(m.state, 'active');
    assert.ok(m.expiresAt);
    const after = await report(owner, {});
    assert.equal(after.cash.prepaid - before.cash.prepaid, 250000, 'деньги абонемента — предоплата в кассе');
    assert.equal(after.kpi.revenue, before.kpi.revenue, 'в выручку — когда минуты сыграны');

    // Сессия 90 минут на PS: время оплачено абонементом, бар — деньгами
    const s1 = await rpc().club.sessions.start({ stationId: ps.id, customerId: m.customerId });
    await age(s1.id, 90);
    await rpc().sales.create({ items: [{ productId: productIds[2], qty: 1 }], sessionId: s1.id });
    // Оплата бара на сессии меняет чеки дня — «Бар» узнаёт об этом сразу (живые данные)
    const liveLib = await import('../core/live/index.js');
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe((await rpc().auth.me()).businessId!, undefined, (ev) => liveTopics.push(...ev.topics));
    const c1 = await rpc().club.sessions.close({ id: s1.id, membershipId: m.id, payRest: 'cash' });
    await new Promise((r) => setTimeout(r, 300));
    liveSub.unsubscribe();
    assert.ok(liveTopics.includes('sales'), `темы: ${liveTopics.join(', ')}`);
    assert.equal(c1.membershipMinutes, 90);
    assert.equal(c1.membershipAmount, 45000, '90 минут × 30 000/ч');
    assert.equal(c1.paidNow, 5000, 'бар — деньгами');
    assert.equal(c1.paymentMethod, 'mixed');
    const left = (await mem().ofCustomer({ customerId: m.customerId })).find((x) => x.id === m.id);
    assert.equal(left?.minutesLeft, 510);
    const rev = await report(owner, {});
    assert.equal(rev.kpi.revenue - after.kpi.revenue, 45000 + 5000, 'выручка сессии — как обычно');

    // Зона: абонемент PlayStation на VR не работает
    const s2 = await rpc().club.sessions.start({ stationId: vr.id, customerId: m.customerId });
    await age(s2.id, 30);
    assert.match((await asApi(rpc().club.sessions.close({ id: s2.id, membershipId: m.id, payRest: 'cash' }))).data.error, /зоны «PlayStation»/);
    await rpc().club.sessions.close({ id: s2.id, payRest: 'cash' });

    // Нехватка: на абонементе 60 минут, сыграли 90 — 60 минут абонементом, 30 доплатой
    const m2 = await mem().sell({ planId: small.id, customer: { customerId: m.customerId }, payRest: 'card' });
    const s3 = await rpc().club.sessions.start({ stationId: ps.id, customerId: m.customerId });
    await age(s3.id, 90);
    const c3 = await rpc().club.sessions.close({ id: s3.id, membershipId: m2.id, payRest: 'cash' });
    assert.equal(c3.membershipMinutes, 60);
    assert.equal(c3.membershipAmount, 30000);
    assert.equal(c3.paidNow, 15000);
    // Пустой абонемент и чужой клиент — нельзя
    const s4 = await rpc().club.sessions.start({ stationId: ps.id, customerName: 'Другой гость' });
    await age(s4.id, 10);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s4.id, membershipId: m.id, payRest: 'cash' }))).data.field, 'membershipId', 'чужой абонемент');
    assert.equal((await asApi(rpc().club.sessions.close({ id: s4.id, membershipId: m2.id, payRest: 'cash' }))).data.field, 'membershipId');
    await rpc().club.sessions.close({ id: s4.id, payRest: 'cash' });
    // Просроченный — нельзя
    await pool.query(`UPDATE customer_memberships SET expires_at = now() - interval '1 day' WHERE id = $1`, [m.id]);
    const s5 = await rpc().club.sessions.start({ stationId: ps.id, customerId: m.customerId });
    await age(s5.id, 10);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s5.id, membershipId: m.id, payRest: 'cash' }))).data.code, 'MEMBERSHIP_EXPIRED');
    await rpc().club.sessions.close({ id: s5.id, payRest: 'cash' });
    await pool.query(`UPDATE customer_memberships SET expires_at = now() + interval '20 days' WHERE id = $1`, [m.id]);

    // Отмена: кассир не может; админ — с возвратом за остаток 510 из 600 минут
    await assert.rejects(mem().cancel({ id: m.id, reason: 'Переезд' }), rpcFails(403));
    const cancelled = await mem(admin).cancel({ id: m.id, reason: 'Переезд' });
    assert.equal(cancelled.state, 'cancelled');
    assert.equal(cancelled.refundAmount, Math.round((250000 * 510) / 600));
    await assert.rejects(mem(admin).cancel({ id: m.id, reason: 'Ещё раз' }), rpcFails(409, 'NOT_ACTIVE'));
    const list = await mem().list({ q: 'Абонент' });
    assert.ok(list.some((x) => x.id === m.id && x.state === 'cancelled'));
  });

  test(640, 'устройства кассы: подключение кодом, вход только с касс для сотрудников смены, отключение закрывает вход', async () => {
    const login = (username: string, device?: string, password = 'secret1') =>
      authFn('login', { username, password }, device ? { 'X-Device-Token': device } : {});
    const cookieOf = (r: { headers: Headers }) => (r.headers.getSetCookie?.() ?? []).find((c) => c.startsWith('gc_refresh='))?.split(';')[0] ?? '';

    assert.equal((await asApi(rpc().devices.create({ name: 'Касса 1' }))).status, 403, 'кассир устройства не заводит');
    const d = await rpc(owner).devices.create({ name: 'Касса 1' });
    assert.match(d.code, /^\d{6}$/);
    const pair = (code: string) => fetch(base + '/devices/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
    const wrong = d.code === '000000' ? '111111' : '000000';
    assert.equal((await pair(wrong)).status, 400);
    // Планшет вводит код без входа сотрудника — открытые «Настройки → Устройства» всё равно узнают (живые данные)
    const liveLib = await import('../core/live/index.js');
    const bizId = (await rpc(owner).auth.me()).businessId;
    const liveTopics: string[] = [];
    const liveSub = liveLib.subscribe(bizId!, undefined, (ev) => liveTopics.push(...ev.topics));
    const pr = await pair(d.code);
    assert.equal(pr.status, 200);
    await new Promise((r) => setTimeout(r, 300));
    liveSub.unsubscribe();
    assert.ok(liveTopics.includes('devices'), `темы: ${liveTopics.join(', ')}`);
    const { token, device } = await pr.json();
    assert.equal(device.name, 'Касса 1');
    assert.equal((await pair(d.code)).status, 400, 'код одноразовый');
    // Экран входа кассы: сотрудники бизнеса плитками
    const me = await (await fetch(base + '/devices/me', { headers: { 'X-Device-Token': token } })).json();
    assert.ok(me.staff.some((x: any) => x.username === 'op'));
    assert.equal((await fetch(base + '/devices/me', { headers: { 'X-Device-Token': 'nope' } })).status, 401);
    const list = await rpc(owner).devices.list();
    assert.equal(list.devices.find((x: any) => x.id === d.id)!.status, 'active');

    try {
      // Правило «только с касс»: личный телефон кассира больше не входит, касса — входит; админ — откуда угодно
      const oldCookie = cookieOf(await login('op'));
      await rpc(owner).devices.setPolicy({ devicesOnly: true });
      assert.equal((await authFn('refresh', {}, { Cookie: oldCookie })).status, 401, 'вход с телефона закрыт сразу');
      const denied = await login('op');
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).code, 'DEVICE_REQUIRED');
      const onDevice = await login('op', token);
      assert.equal(onDevice.status, 200);
      const devCookie = cookieOf(onDevice);
      assert.equal((await login('adm', undefined, 'other-pass-1')).status, 200, 'администратор входит откуда угодно');
      const refreshed = await authFn('refresh', {}, { Cookie: devCookie });
      assert.equal(refreshed.status, 200, 'вход на кассе обновляется');
      const devCookie2 = cookieOf(refreshed);
      assert.equal((await rpc(owner).devices.list()).devices.find((x: any) => x.id === d.id)!.lastUser, 'Кассир');

      // Отключили устройство — вход на нём закрыт, ключ не действует
      await rpc(owner).devices.revoke({ id: d.id });
      const after = await authFn('refresh', {}, { Cookie: devCookie2 });
      assert.equal(after.status, 401);
      const again = await login('op', token);
      assert.equal(again.status, 401);
      assert.equal((await again.json()).code, 'DEVICE_REVOKED');
    } finally {
      await rpc(owner).devices.setPolicy({ devicesOnly: false });
      // Правило сбросило токены кассира — остальные тесты работают со свежим входом
      setOperator((await (await login('op')).json()).token);
    }
  });

  test(660, 'Точки пачкой с характеристиками (ПК — не точка сайта); итоги дня владельцу в Telegram — привязка по одноразовой ссылке', async () => {
    // Сразу 3 приставки в зоне VIP
    const made = await rpc(owner).club.stations.createMany({ prefix: 'VIP PS', from: 1, count: 3, zone: 'VIP', hourlyRate: 15000, specs: 'PS 5 · 2 джойстика' });
    assert.deepEqual(made.names, ['VIP PS 1', 'VIP PS 2', 'VIP PS 3']);
    assert.equal((await rpcError(rpc(owner).club.stations.createMany({ prefix: 'vip ps', from: 3, count: 2, hourlyRate: 15000 })))?.body.code, 'DUPLICATE');
    assert.equal((await rpcError(rpc().club.stations.createMany({ prefix: 'VIP PS', from: 10, count: 2, hourlyRate: 15000 })))?.status, 403, 'точки заводит владелец/админ');
    const consoles = (await rpc().club.stations.list()).filter((x) => made.ids.includes(x.id));
    assert.ok(consoles.every((x) => x.icon === 'gamepad' && x.zone === 'VIP' && x.specs === 'PS 5 · 2 джойстика'));
    // Компьютеры клуба — через отдельное приложение: на сайте такого вида точки нет
    const pc = { hourlyRate: 15000, icon: 'pc' } as unknown as { hourlyRate: number };
    assert.equal((await rpcError(rpc(owner).club.stations.createMany({ prefix: 'ПК', from: 1, count: 2, ...pc })))?.status, 400);
    assert.equal((await rpcError(rpc(owner).club.stations.save({ name: 'ПК 1', ...pc })))?.status, 400);

    const tgLib = await import('../core/telegram/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    }, 'tillo_test_bot');
    const texts = () => calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.body.text));
    const hook = (text: string, chatId = 7701) =>
      fetch(base + '/telegram/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() },
        body: JSON.stringify({ update_id: 1, message: { message_id: 1, chat: { id: chatId, type: 'private' }, from: { id: chatId, first_name: 'Босс' }, text } }),
      });
    try {
      assert.equal((await asApi(rpc().telegram.owner())).status, 403, 'кассиру итоги бизнеса не положены');
      assert.equal((await rpc(owner).telegram.owner()).linked, false);
      const link = await rpc(owner).telegram.ownerLink();
      const m = /start=u([0-9a-f]{32})$/.exec(link.url);
      assert.ok(m, link.url);
      // Чужой или выдуманный код — не привязывает
      await hook(`/start u${'0'.repeat(32)}`, 7702);
      assert.match(texts().at(-1)!, /устарела/);
      await hook(`/start u${m![1]}`);
      assert.match(texts().at(-1)!, /Готово/);
      assert.equal((await rpc(owner).telegram.owner()).linked, true);
      // Код одноразовый
      await hook(`/start u${m![1]}`, 7703);
      assert.match(texts().at(-1)!, /устарела/);
      // «Итоги сегодня» — по кнопке
      await hook('📊 Итоги сегодня');
      assert.match(texts().at(-1)!, /Сегодня, на сейчас/);
      assert.match(texts().at(-1)!, /Выручка: <b>/);
      // Чужой чат кнопкой итоги не получит
      calls.length = 0;
      await hook('📊 Итоги сегодня', 7704);
      assert.doesNotMatch(texts().join('\n'), /Выручка/);

      // Вечерняя рассылка — один раз в день после выбранного часа
      await rpc(owner).telegram.saveOwner({ daily: true, dailyHour: 0 });
      calls.length = 0;
      await tgLib.telegramTick();
      assert.equal(texts().filter((x) => /Итоги дня/.test(x)).length, 1);
      await tgLib.telegramTick();
      assert.equal(texts().filter((x) => /Итоги дня/.test(x)).length, 1, 'без повтора');
      // Таблица не видна роли приложения вне системного режима
      assert.equal((await appPool.query('SELECT * FROM owner_telegram')).rowCount, 0);

      // Сессию забыли закрыть: предупреждение после выбранного числа часов и ещё одно — после суток
      assert.equal((await rpc(owner).telegram.owner()).longHours, 6, 'по умолчанию — через 6 часов');
      assert.equal((await asApi(rpc(owner).telegram.saveOwner({ daily: true, dailyHour: 0, longHours: 1 }))).status, 400);
      const free = (await rpc().club.stations.list()).find((x) => x.isActive && !x.activeSession)!;
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const long = await rpc().club.sessions.start({ stationId: free.id });
      const longTexts = () => texts().filter((x) => x.startsWith('⏰'));
      calls.length = 0;
      await age(long.id, 5 * 60);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 0, 'пять часов — ещё рано');
      await age(long.id, 6 * 60 + 10);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 1);
      assert.match(longTexts()[0], /сессия идёт <b>6 ч 9 мин<\/b>/);
      assert.match(longTexts()[0], new RegExp(free.name));
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 1, 'без повтора');
      await age(long.id, 25 * 60);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 2);
      assert.match(longTexts()[1], /Больше суток/);
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 2, 'после «больше суток» — тишина');
      // Выключено — не пишет и о новых
      await rpc(owner).telegram.saveOwner({ daily: true, dailyHour: 0, longHours: 0 });
      assert.equal((await rpc(owner).telegram.owner()).longHours, 0);
      await pool.query('DELETE FROM session_alerts');
      await tgLib.telegramTick();
      assert.equal(longTexts().length, 2);
      // Настройки без longHours (старая страница) порог не сбрасывают
      await rpc(owner).telegram.saveOwner({ daily: true, dailyHour: 0 });
      assert.equal((await rpc(owner).telegram.owner()).longHours, 0);
      assert.equal((await appPool.query('SELECT * FROM session_alerts')).rowCount, 0);
      await rpc(admin).club.sessions.cancel({ id: long.id, reason: 'Тест' });
      await rpc(owner).telegram.unlinkOwner();
      assert.equal((await rpc(owner).telegram.owner()).linked, false);
    } finally {
      tgLib.setTelegramSender(null, null);
    }
  });

  test(670, 'турниры: запись и взносы, сетка с проходами, результаты и сброс, финал и места, приз, отмена с возвратом', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const tn = (token = operator) => rpc(token).club.tournaments;
    const before = await report(owner, {});
    const startsAt = new Date(Date.now() + 3600_000).toISOString();
    const t = await tn(owner).save({ name: 'Кубок FIFA', game: 'FIFA 25', entryFee: 50000, prizeFund: 150000, prizes: '1 место — 100 000', startsAt });
    assert.equal(t.status, 'registration');
    // Владелец ведёт турнир, но взносы в кассу не принимает
    assert.equal((await rpcError(tn(owner).saveTeam({ id: t.id, name: 'Игрок владельца', fee: { payRest: 'cash' } })))?.status, 403);

    let d: any;
    for (const n of ['Али', 'Бек', 'Сардор', 'Тимур']) d = await tn().saveTeam({ id: t.id, name: n, customer: { customerName: `Турнир ${n}` }, fee: { payRest: 'cash' } });
    d = await tn().saveTeam({ id: t.id, name: 'Жасур' });
    assert.equal((await rpcError(tn().saveTeam({ id: t.id, name: 'али' })))?.body.code, 'DUPLICATE');
    assert.equal((await rpcError(tn().start({ id: t.id })))?.body.code, 'FEES_UNPAID', 'без взноса сетку не строим');
    const jas = d.teams.find((x: any) => x.name === 'Жасур');
    d = await tn().payFee({ id: t.id, teamId: jas.id, settlement: { payments: [{ method: 'card', amount: 50000 }] } });
    assert.equal((await rpcError(tn().payFee({ id: t.id, teamId: jas.id, payRest: 'cash' })))?.body.code, 'FEE_PAID');
    assert.equal(d.feesCollected, 250000);
    assert.equal((await rpcError(tn(owner).save({ id: t.id, name: 'Кубок FIFA', entryFee: 60000, startsAt })))?.body.code, 'FEES_PAID');
    d = await tn().saveTeam({ id: t.id, name: 'Лишний', fee: { payRest: 'cash' } });
    const extra = d.teams.find((x: any) => x.name === 'Лишний');
    d = await tn().withdraw({ id: t.id, teamId: extra.id, reason: 'Не пришёл' });
    assert.equal(d.feesCollected, 250000, 'снятому вернули взнос');

    // 5 участников → сетка на 8: три прохода без соперника, 7 матчей, 3 раунда
    d = await tn().start({ id: t.id, shuffle: false });
    assert.equal(d.status, 'running');
    assert.equal(d.rounds, 3);
    assert.equal(d.matches.length, 7);
    assert.equal(d.matches.filter((m: any) => m.bye).length, 3);
    assert.equal((await rpcError(tn().saveTeam({ id: t.id, name: 'Поздно' })))?.body.code, 'TOURNAMENT_STARTED');
    const play = (m: any, s1: number, s2: number, extra: object = {}) => tn().saveResult({ id: t.id, matchId: m.id, score1: s1, score2: s2, ...extra });

    const r1 = d.matches.find((m: any) => m.round === 1 && !m.bye);
    assert.equal((await rpcError(tn().saveResult({ id: t.id, matchId: r1.id, score1: 1, score2: 1 })))?.body.field, 'winnerId', 'ничья — нужен прошедший');
    d = await play(r1, 1, 1, { winnerId: r1.team2Id, note: 'серия пенальти' });
    const semis = d.matches.filter((m: any) => m.round === 2);
    assert.ok(semis.every((m: any) => m.team1Id && m.team2Id), 'полуфиналы собраны');
    assert.equal(semis[0].team2Id, r1.team2Id);
    d = await play(semis[0], 3, 1, { mvp: 'Али' });
    assert.equal((await rpcError(tn().resetResult({ id: t.id, matchId: r1.id })))?.body.code, 'NEXT_PLAYED');
    d = await play(semis[1], 0, 2);
    const fin = d.matches.find((m: any) => m.round === 3);
    const station = (await rpc().club.stations.list())[0];
    const me = await rpc(owner).auth.me();
    if (!me.modules.includes('bookings')) await rpc(owner).settings.saveModules({ modules: [...me.modules, 'bookings'] });
    const at = new Date(Date.now() + 7200_000).toISOString();
    d = await tn().schedule({ id: t.id, matchId: fin.id, scheduledAt: at, stationIds: [station.id], minutes: 90 });
    assert.deepEqual(d.matches.find((m: any) => m.id === fin.id).stations, [station.name]);
    const hold = await pool.query(`SELECT status, customer_id, note FROM bookings WHERE tournament_match_id = $1 AND status = 'booked'`, [fin.id]);
    assert.equal(hold.rows.length, 1);
    assert.equal(hold.rows[0].customer_id, null);
    assert.match(hold.rows[0].note, /Турнир/);
    assert.equal((await rpcError(rpc().club.bookings.save({ stationId: station.id, customerName: 'Другой гость', startsAt: at, minutes: 30 })))?.body.code, 'BOOKING_OVERLAP');
    d = await play(fin, 2, 0);
    const released = await pool.query(`SELECT status FROM bookings WHERE tournament_match_id = $1`, [fin.id]);
    assert.ok(released.rows.length === 1 && released.rows[0].status === 'cancelled');
    assert.equal(d.status, 'finished');
    assert.equal(d.winnerTeamId, fin.team1Id);
    const place = (id: number) => d.teams.find((x: any) => x.id === id).place;
    assert.equal(place(fin.team1Id), 1);
    assert.equal(place(fin.team2Id), 2);
    assert.equal(d.teams.filter((x: any) => x.place === 3).length, 2);
    // Ошиблись в финале — сброс возвращает турнир в игру
    d = await tn().resetResult({ id: t.id, matchId: fin.id });
    assert.equal(d.status, 'running');
    assert.equal(d.winnerTeamId, null);
    d = await play(fin, 1, 3);
    assert.equal(d.winnerTeamId, fin.team2Id);

    // Приз деньгами — расход «Призы» из кассы; владелец не выдаёт
    assert.equal((await rpcError(tn(owner).payPrize({ id: t.id, teamId: d.winnerTeamId, amount: 100000, method: 'cash' })))?.status, 403);
    d = await tn().payPrize({ id: t.id, teamId: d.winnerTeamId, amount: 100000, method: 'cash', note: '1 место' });
    assert.equal(d.prizesPaid, 100000);
    const after = await report(owner, {});
    assert.equal(after.directions.tournamentRevenue - before.directions.tournamentRevenue, 250000);
    assert.equal(after.kpi.revenue - before.kpi.revenue, 250000, 'взносы — выручка');
    assert.equal(after.cash.tournaments - before.cash.tournaments, 250000);
    assert.equal(after.card.tournaments - before.card.tournaments, 50000);
    assert.ok(after.expensesByCategory.some((x: any) => x.category === 'prize' && x.total >= 100000));

    // Отмена турнира возвращает внесённые взносы
    const t2 = await tn(owner).save({ name: 'Отменённый', entryFee: 30000, startsAt });
    await tn().saveTeam({ id: t2.id, name: 'Один', fee: { payRest: 'cash' } });
    assert.equal((await rpcError(tn(owner).cancel({ id: t2.id, reason: 'Мало участников' })))?.status, 403);
    const c2 = await tn().cancel({ id: t2.id, reason: 'Мало участников' });
    assert.equal(c2.status, 'cancelled');
    assert.equal(c2.feesCollected, 0);
    const list = await tn().list();
    assert.ok(list.some((x: any) => x.id === t.id && x.status === 'finished' && x.winnerName));
  });
}
