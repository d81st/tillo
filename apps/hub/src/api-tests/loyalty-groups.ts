import assert from 'node:assert/strict';
import { pool, owner, admin, rpc, report, asApi, authFn, setModules, age, test } from './kit.js';

/** Лояльность, группы бизнесов, модули */
export default function loyaltyGroupsTests() {

  test(650, 'лояльность: баллы за оплату деньгами, списание частью счёта как скидка, лимиты и поправка', async () => {
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const st = await rpc(owner).club.stations.save({ name: 'Стол бонусов', hourlyRate: 60000 });
    const cust = await rpc(owner).customers.create({ name: 'Бонусный Гость', phone: '+998 90 555 44 33', consent: true });
    // Выключено — баллы не копятся
    assert.equal((await asApi(rpc().loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 }))).status, 403, 'настройки — у владельца');
    const s0 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s0.id, 60);
    await rpc().club.sessions.close({ id: s0.id, payRest: 'cash' });
    assert.equal((await rpc().loyalty.customer({ id: cust.id })).balance, 0);

    await rpc(owner).loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
    // Час за 60 000 — 5% = 3 000 баллов
    const s1 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s1.id, 60);
    const c1 = await rpc().club.sessions.close({ id: s1.id, payRest: 'cash' });
    assert.equal(c1.pointsEarned, 3000);
    let card = await rpc().loyalty.customer({ id: cust.id, base: 60000 });
    assert.equal(card.balance, 3000);
    assert.equal(card.canRedeem, 3000);

    // Списать больше баланса или больше половины счёта — нельзя
    const s2 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s2.id, 60);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s2.id, payRest: 'cash', loyalty: { customerId: cust.id, redeem: 5000 } }))).data.field, 'loyalty');
    const before = await report(owner, {});
    const c2 = await rpc().club.sessions.close({ id: s2.id, payRest: 'cash', loyalty: { customerId: cust.id, redeem: 3000 } });
    assert.equal(c2.pointsUsed, 3000);
    assert.equal(c2.totalAmount, 57000);
    // Списание — скидка: выручка 57 000, в кассе 57 000; за деньги снова начислено 5%
    const after = await report(owner, {});
    assert.equal(after.kpi.revenue - before.kpi.revenue, 57000);
    assert.equal(after.cash.sessions - before.cash.sessions, 57000);
    assert.equal(c2.pointsEarned, 2850);
    card = await rpc().loyalty.customer({ id: cust.id });
    assert.equal(card.balance, 2850);
    assert.deepEqual(card.entries.slice(0, 2).map((e: any) => e.kind), ['earn', 'redeem']);

    // Поправка: кассир не может, владелец — да; в минус не уходит
    assert.equal((await asApi(rpc().loyalty.adjust({ id: cust.id, delta: 1000, reason: 'Подарок' }))).status, 403);
    assert.equal((await asApi(rpc(owner).loyalty.adjust({ id: cust.id, delta: -99999, reason: 'Ошибка' }))).data.field, 'delta');
    card = await rpc(owner).loyalty.adjust({ id: cust.id, delta: 1150, reason: 'День рождения' });
    assert.equal(card.balance, 4000);
    const set = await rpc(owner).loyalty.settings();
    assert.ok(set.outstanding >= 4000 && set.customers >= 1);
    // Быстрая продажа: начисление, списание частью чека, удаление чека откатывает баллы
    const pr = await rpc(owner).products.save({ name: 'Бонус-товар', price: 20000, costPrice: 5000, trackStock: false });
    const sale1 = await rpc().sales.create({ items: [{ productId: pr.id, qty: 2 }], settlement: { payments: [{ method: 'cash', amount: 40000 }] }, loyalty: { customerId: cust.id, redeem: 0 } });
    assert.equal(sale1.pointsEarned, 2000);
    assert.equal((await rpc().loyalty.customer({ id: cust.id })).balance, 6000);
    const sale2 = await rpc().sales.create({ items: [{ productId: pr.id, qty: 1 }], settlement: { payments: [{ method: 'cash', amount: 14000 }] }, loyalty: { customerId: cust.id, redeem: 6000 } });
    assert.equal(sale2.total, 14000);
    assert.equal(sale2.pointsUsed, 6000);
    assert.equal(sale2.pointsEarned, 700);
    assert.equal((await rpc().loyalty.customer({ id: cust.id })).balance, 700);
    const items2 = (await pool.query('SELECT SUM(amount)::int AS s FROM sale_items WHERE sale_id = $1', [sale2.id])).rows[0].s;
    assert.equal(items2, 14000, 'баллы распределены по позициям');
    await rpc(admin).sales.remove({ id: sale2.id, reason: 'Ошибка' });
    assert.equal((await rpc().loyalty.customer({ id: cust.id })).balance, 6000, 'удаление чека: списанные вернулись, начисленные сняты');
    // Возврат половины чека — снимаем половину начисленного
    const ret = await asApi(rpc(admin).sales.createReturn({ id: sale1.id, items: [{ saleItemId: (await pool.query('SELECT id FROM sale_items WHERE sale_id = $1', [sale1.id])).rows[0].id, qty: 1, restock: true }], method: 'cash', reason: 'Не подошло' }));
    assert.ok(ret.status === 200 || ret.status === 201, JSON.stringify(ret.data));
    assert.equal((await rpc().loyalty.customer({ id: cust.id })).balance, 5000, 'возврат половины чека — снята половина начисленного');

    await rpc(owner).loyalty.saveSettings({ on: false, earnPct: 5, maxRedeemPct: 50 });
    // Выключили — списать нельзя
    const s3 = await rpc().club.sessions.start({ stationId: st.id, customerId: cust.id });
    await age(s3.id, 30);
    assert.equal((await asApi(rpc().club.sessions.close({ id: s3.id, payRest: 'cash', loyalty: { customerId: cust.id, redeem: 100 } }))).data.code, 'LOYALTY_OFF');
    await rpc().club.sessions.close({ id: s3.id, payRest: 'cash' });
  });

  test(760, 'группы бизнесов: владелец объединяет свои бизнесы, общий отчёт; чужие и уже сгруппированные — нельзя', async () => {
    const login = async (username: string, password: string) => {
      const r = await authFn('login', { username, password });
      return (await r.json()) as any;
    };
    const root = (await login('root', 'root-password-1')).token;
    const c = await rpc(root).platform.createBusiness({ name: 'Клуб Группы', ownerUsername: 'grp', ownerFullName: 'Ислом' });
    const first = (await login('grp', c.owner.tempPassword)).token;
    await rpc(first).auth.changePassword({ currentPassword: c.owner.tempPassword, newPassword: 'grp-pass-12' });
    let tok = (await login('grp', 'grp-pass-12')).token;
    const A = c.id as number;
    const cafe = await rpc(tok).account.createBusiness({ name: 'Кафе Группы', industry: 'cafe' });
    await rpc(cafe.token).settings.onboarding({ name: 'Кафе Группы', modules: ['cafe', 'bar', 'shifts'] });
    const hotel = await rpc(cafe.token).account.createBusiness({ name: 'Отель Группы', industry: 'hotel' });
    await rpc(hotel.token).settings.onboarding({ name: 'Отель Группы', modules: ['hotel', 'shifts'] });
    const B = cafe.user.businessId as number;
    const C = hotel.user.businessId as number;
    tok = hotel.token;

    assert.equal((await asApi(rpc().groups.list())).status, 403, 'группы — у владельца');
    let g = await rpc(tok).groups.list();
    assert.deepEqual(g.candidates.map((x: any) => x.businessId).sort(), [A, B, C].sort());
    assert.equal(g.groups.length, 0);
    assert.equal((await asApi(rpc(tok).groups.create({ name: 'Одна', businessIds: [A] }))).data.field, 'businessIds');
    assert.equal((await asApi(rpc(tok).groups.create({ name: 'Чужой', businessIds: [A, 1] }))).status, 403, 'чужой бизнес не объединить');

    g = await rpc(tok).groups.create({ name: 'Группа Ислома', businessIds: [A, B] });
    const id = g.groups[0].id;
    assert.deepEqual(g.groups[0].businesses.map((x: any) => x.businessId).sort(), [A, B].sort());
    assert.deepEqual(g.candidates.map((x: any) => x.businessId), [C]);
    const share = (k: string) => g.groups[0].shares.find((x: any) => x.key === k)!;
    assert.equal(share('report').on, true, 'общий отчёт есть у любой группы');
    assert.equal(share('customers').on, false, 'остальное по умолчанию раздельно');
    assert.equal((await asApi(rpc(tok).groups.create({ name: 'Вторая', businessIds: [B, C] }))).data.code, 'IN_GROUP', 'бизнес — только в одной группе');

    g = await rpc(tok).groups.add({ id, businessId: C });
    assert.equal(g.groups[0].businesses.length, 3);
    assert.equal((await asApi(rpc(owner).groups.list())).data.groups.length, 0, 'другой владелец чужих групп не видит');
    assert.equal((await asApi(rpc(owner).groups.rename({ id, name: 'Взлом' }))).status, 404);

    // Общий отчёт: итог группы — сумма её бизнесов
    const ov = await rpc(tok).account.overview();
    const og = ov.groups.find((x: any) => x.id === id);
    const members = ov.businesses.filter((b: any) => b.groupId === id);
    assert.equal(members.length, 3);
    assert.equal(og!.total!.numbers.revenue, members.reduce((s: number, b: any) => s + b.numbers.revenue, 0));

    g = await rpc(tok).groups.rename({ id, name: 'Сеть Ислома' });
    assert.equal(g.groups[0].name, 'Сеть Ислома');
    g = await rpc(tok).groups.remove({ id, businessId: C });
    assert.equal(g.groups[0].businesses.length, 2);
    // Остался бы один бизнес — группа распускается
    g = await rpc(tok).groups.remove({ id, businessId: B });
    assert.equal(g.groups.length, 0);
    assert.equal(g.candidates.length, 3);
    g = await rpc(tok).groups.create({ name: 'Снова', businessIds: [A, B, C] });
    g = await rpc(tok).groups.dissolve({ id: g.groups[0].id });
    assert.equal(g.groups.length, 0);
  });

  test(770, 'группа: общие клиенты (поиск, карточка, общий стоп-лист) и общие баллы по телефону; выключили — баллы вернулись', async () => {
    const login = async (username: string, password: string) => {
      const r = await authFn('login', { username, password });
      return (await r.json()) as any;
    };
    const root = (await login('root', 'root-password-1')).token;
    const c = await rpc(root).platform.createBusiness({ name: 'Клуб Баллов', ownerUsername: 'grp2', ownerFullName: 'Бек' });
    const first = (await login('grp2', c.owner.tempPassword)).token;
    await rpc(first).auth.changePassword({ currentPassword: c.owner.tempPassword, newPassword: 'grp2-pass-12' });
    const A = c.id as number;
    const cafe = await rpc((await login('grp2', 'grp2-pass-12')).token).account.createBusiness({ name: 'Кафе Баллов', industry: 'cafe' });
    await rpc(cafe.token).settings.onboarding({ name: 'Кафе Баллов', modules: ['cafe', 'bar'] });
    const B = cafe.user.businessId as number;
    const tokB = cafe.token as string;
    const tokA = (await rpc(tokB).auth.switch({ businessId: A })).token as string;

    // В клубе: клиент с телефоном и 500 баллов
    await rpc(tokA).loyalty.saveSettings({ on: true, earnPct: 10, maxRedeemPct: 50 });
    const ali = await rpc(tokA).customers.create({ name: 'Али Группа', phone: '+998 90 111 22 33' });
    await rpc(tokA).loyalty.adjust({ id: ali.id, delta: 500, reason: 'Подарок' });
    assert.equal((await rpc(tokB).customers.list({ q: "Али Группа" })).length, 0, 'без группы бизнесы друг друга не видят');

    const g = await rpc(tokA).groups.create({ name: 'Бек Групп', businessIds: [A, B] });
    const gid = g.groups[0].id;
    assert.equal((await asApi(rpc(tokA).groups.setShares({ id: gid, shares: ['loyalty'] }))).data.code, 'INCOMPATIBLE', 'баллы — только с общими клиентами');
    await rpc(tokA).groups.setShares({ id: gid, shares: ['customers'] });

    // Общие клиенты: кафе находит клиента клуба и заводит у себя карточку (долги и лимиты — свои)
    const found = await rpc(tokB).customers.list({ q: "Али Группа" });
    assert.equal(found.length, 1);
    assert.equal(found[0].fromGroup, 'Клуб Баллов');
    const mine = await rpc(tokB).customers.adopt({ id: found[0].id });
    assert.notEqual(mine.id, ali.id);
    assert.equal((await rpc(tokB).customers.adopt({ id: found[0].id })).id, mine.id, 'повторно — та же карточка');
    assert.equal((await rpc(tokB).customers.list({ q: "Али Группа" })).filter((x: any) => !x.fromGroup).length, 1);
    assert.equal((await asApi(rpc(owner).customers.adopt({ id: ali.id }))).status, 403, 'чужой бизнес не забирает клиентов группы');

    // Стоп-лист общий: поставили в клубе — стоит и в кафе; сняли в кафе — снят и в клубе
    const card = (id: number, t: string) => rpc(t).customers.card({ id });
    const upd = async (id: number, t: string, trustStatus: string) => {
      const cur = await card(id, t);
      await rpc(t).customers.update({ id, name: cur.name, phone: cur.phone, note: cur.note ?? '', defaultDiscountPct: cur.defaultDiscountPct ?? 0, isActive: true, trustStatus: trustStatus as never, statusReason: 'Проверка группы' });
    };
    await upd(ali.id, tokA, 'stop');
    assert.equal((await card(mine.id, tokB)).trustStatus, 'stop');
    await upd(mine.id, tokB, 'normal');
    assert.equal((await card(ali.id, tokA)).trustStatus, 'normal');

    // Общие баллы: 500 баллов клуба — в копилке группы, правила — с клуба (10%)
    await rpc(tokA).groups.setShares({ id: gid, shares: ['customers', 'loyalty'] });
    const st = await rpc(tokB).loyalty.status();
    assert.deepEqual([st.on, st.earnPct, st.group], [true, 10, 'Бек Групп']);
    assert.equal((await rpc(tokB).loyalty.customer({ id: mine.id })).balance, 500);
    assert.equal((await rpc(tokA).loyalty.customer({ id: ali.id })).balance, 500);
    // Начисление в кафе — в общую копилку: клуб видит те же баллы
    await rpc(tokB).loyalty.adjust({ id: mine.id, delta: 1000, reason: 'Покупка в кафе' });
    assert.equal((await rpc(tokA).loyalty.customer({ id: ali.id })).balance, 1500, 'клуб видит баллы, заработанные в кафе');
    assert.equal((await asApi(rpc(tokA).loyalty.adjust({ id: ali.id, delta: -2000, reason: 'Слишком много' }))).data.field, 'delta', 'в минус не уходит');
    // Правила общих баллов меняет владелец (и они одни на группу)
    await rpc(tokB).loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
    assert.equal((await rpc(tokA).loyalty.status()).earnPct, 5);

    // Выключили общие баллы — баланс вернулся в бизнес, где клиент копил последним (кафе)
    await rpc(tokA).groups.setShares({ id: gid, shares: ['customers'] });
    assert.equal((await rpc(tokB).loyalty.customer({ id: mine.id })).balance, 1500);
    assert.equal((await rpc(tokA).loyalty.customer({ id: ali.id })).balance, 0);
    assert.equal((await rpc(tokB).loyalty.status()).group, null);
    await rpc(tokA).groups.dissolve({ id: gid });
    assert.equal((await rpc(tokB).customers.list({ q: "Али Группа" })).filter((x: any) => x.fromGroup).length, 0, 'группу распустили — поиск только свой');
  });

  test(780, 'группа: общий каталог — карточки общие (по штрихкоду и названию), своя цена, остатки у каждого свои', async () => {
    const login = async (username: string, password: string) => {
      const r = await authFn('login', { username, password });
      return (await r.json()) as any;
    };
    const root = (await login('root', 'root-password-1')).token;
    const c = await rpc(root).platform.createBusiness({ name: 'Клуб Каталога', ownerUsername: 'grp3', ownerFullName: 'Тимур' });
    const first = (await login('grp3', c.owner.tempPassword)).token;
    await rpc(first).auth.changePassword({ currentPassword: c.owner.tempPassword, newPassword: 'grp3-pass-12' });
    const A = c.id as number;
    const cafe = await rpc((await login('grp3', 'grp3-pass-12')).token).account.createBusiness({ name: 'Кафе Каталога', industry: 'cafe' });
    await rpc(cafe.token).settings.onboarding({ name: 'Кафе Каталога', modules: ['cafe', 'bar'] });
    const B = cafe.user.businessId as number;
    const tokB = cafe.token as string;
    const tokA = (await rpc(tokB).auth.switch({ businessId: A })).token as string;
    await rpc(tokA).settings.saveModules({ modules: [...new Set([...(await rpc(tokA).auth.me()).modules, 'bar'])] as never });

    await rpc(tokA).products.save({ name: 'Кола', price: 8000, barcode: '4780001', trackStock: true, stockQty: 10 });
    await rpc(tokA).products.save({ name: 'Чипсы', price: 5000 });
    await rpc(tokB).products.save({ name: 'Кола 0.5', price: 9000, barcode: '4780001' });
    await rpc(tokB).products.save({ name: 'Плов', price: 30000, trackStock: false });
    const list = async (t: string) => (await rpc(t).products.list()) as any[];
    const byName = async (t: string, n: string) => (await list(t)).find((x) => x.name === n);

    const g = await rpc(tokA).groups.create({ name: 'Тимур Групп', businessIds: [A, B] });
    const gid = g.groups[0].id;
    await rpc(tokA).groups.setShares({ id: gid, shares: ['catalog'] });

    // Кола по штрихкоду — одна карточка (название и цена — из первого бизнеса), у кафе своя цена осталась
    const colaB = (await list(tokB)).filter((x) => x.barcode === '4780001');
    assert.equal(colaB.length, 1);
    assert.deepEqual([colaB[0].name, colaB[0].price, colaB[0].ownPrice, colaB[0].groupPrice, colaB[0].inGroupCatalog], ['Кола', 9000, true, 8000, true]);
    // Чего не было — появилось с нулевым остатком; остатки у каждого свои
    const chipsB = await byName(tokB, 'Чипсы');
    assert.equal(chipsB.stockQty, 0);
    assert.equal((await byName(tokA, 'Плов')).price, 30000);
    assert.equal((await byName(tokA, 'Кола')).stockQty, 10);

    // Цена группы: клуб поменял — у кафе своя цена не тронута; кафе вернулось к цене группы
    const colaA = await byName(tokA, 'Кола');
    await rpc(tokA).products.save({ id: colaA.id, name: 'Кола', price: 10000, barcode: '4780001', trackStock: true });
    assert.equal((await list(tokB)).find((x) => x.barcode === '4780001').price, 9000);
    await rpc(tokB).products.save({ id: colaB[0].id, name: 'Кола', price: 9500, barcode: '4780001', ownPrice: false });
    assert.equal((await byName(tokA, 'Кола')).price, 9500, 'цена группы — у всех без своей цены');
    // Новый товар в одном бизнесе — появляется во всех
    await rpc(tokB).products.save({ name: 'Сок яблочный', price: 7000, ikpu: '02202001001000001' });
    const juiceA = await byName(tokA, 'Сок яблочный');
    assert.deepEqual([juiceA.price, juiceA.ikpu, juiceA.stockQty], [7000, '02202001001000001', 0]);
    // Удалили у себя — скрыт только у себя
    await rpc(tokA).products.remove({ id: juiceA.id });
    assert.equal((await byName(tokB, 'Сок яблочный')).isActive, true);

    // Выключили общий каталог — товары остались у каждого, связь снята
    await rpc(tokA).groups.setShares({ id: gid, shares: [] });
    const after = await byName(tokB, 'Чипсы');
    assert.deepEqual([after.inGroupCatalog, after.price], [false, 5000]);
    await rpc(tokB).products.save({ id: after.id, name: 'Чипсы', price: 6000 });
    assert.equal((await byName(tokA, 'Чипсы')).price, 5000, 'без общего каталога цены независимы');
    await rpc(tokA).groups.dissolve({ id: gid });
  });

  test(790, 'модули: в игровом клубе можно кухню (кафе), а салон и гостиница — отдельным бизнесом; включённое раньше остаётся', async () => {
    const me = await rpc(owner).auth.me();
    const base: string[] = me.modules.filter((m: string) => !['salon', 'hotel', 'cafe', 'shop', 'delivery'].includes(m));
    await setModules(base);
    const salon = await asApi(rpc(owner).settings.saveModules({ modules: [...base, 'salon'] as never }));
    assert.equal(salon.data.code, 'OWN_BUSINESS');
    assert.match(salon.data.error, /отдельный бизнес/);
    assert.equal((await asApi(rpc(owner).settings.saveModules({ modules: [...base, 'hotel'] as never }))).data.code, 'OWN_BUSINESS');
    assert.equal((await asApi(rpc(owner).settings.saveModules({ modules: [...new Set([...base, 'bar', 'shop'])] as never }))).data.code, 'OWN_BUSINESS');
    await rpc(owner).settings.saveModules({ modules: [...new Set([...base, 'cafe', 'bar'])] as never });
    // Салон, включённый до правила, не выключается сам и не мешает сохранять остальное
    await setModules([...base, 'salon']);
    await rpc(owner).settings.saveModules({ modules: [...new Set([...base, 'salon', 'cafe', 'bar'])] as never });
    await setModules(me.modules);
  });
}
