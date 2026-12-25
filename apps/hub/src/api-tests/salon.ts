import assert from 'node:assert/strict';
import { base, pool, owner, admin, rpc, report, asApi, rpcFails, setModules, test, loginToken } from './kit.js';

/** Салон */
export default function salonTests() {

  test(470, 'салон: услуги, мастера, запись и живая очередь, мастер со своего телефона, оплата и процент мастеру', async () => {
    // Включаем салон (вместе с тем, что уже было включено)
    const me = await rpc(owner).auth.me();
    await setModules([...new Set([...me.modules, 'salon', 'bar', 'shifts'])]);
    const biz = await rpc(owner).settings.business();
    await rpc(owner).settings.saveBusiness({ ...biz, industry: 'salon' });
    assert.equal((await rpc().settings.business()).industry, 'salon');

    // Услуги ведёт администратор, кассир — нет
    const cut = await rpc(admin).salon.services.save({ name: 'Стрижка', price: 50000, durationMin: 30 });
    const beard = await rpc(admin).salon.services.save({ name: 'Борода', price: 30000, durationMin: 20, commissionPct: 50 });
    assert.equal((await asApi(rpc().salon.services.save({ name: 'X', price: 1, durationMin: 10 }))).status, 403);

    // Мастер — отдельная роль со своим входом и процентом
    const m = await rpc(admin).users.create({ username: 'master1', password: 'master-pass-1', fullName: 'Азиз', role: 'master', commissionPct: 40 });
    const m2 = await rpc(admin).users.create({ username: 'master2', password: 'master-pass-2', fullName: 'Бек', role: 'master', commissionPct: 30 });
    const loginAs = async (u: string, pw: string) =>
      (await loginToken({ username: u, password: pw }));
    const master = await loginAs('master1', 'master-pass-1');
    const masters = await rpc().salon.masters.day({});
    assert.ok(masters.some((x: any) => x.id === m.id && x.commissionPct === 40));

    // Смена нужна для оплаты
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });

    // Запись к мастеру на время; на то же время к нему же — нельзя, к другому мастеру — можно
    // (force: время «через 2 часа» ночью выпадает за часы салона — тест не должен зависеть от времени суток)
    const at = new Date(Date.now() + 2 * 3600_000);
    at.setSeconds(0, 0);
    const b1 = await rpc().salon.visits.create({ kind: 'booking', force: true, masterId: m.id, startsAt: at.toISOString(), serviceIds: [cut.id, beard.id], customer: { customerName: 'Тимур', phone: '+998901112233' } });
    assert.equal(b1.status, 'booked');
    assert.equal(new Date(b1.endsAt!).getTime() - new Date(b1.startsAt!).getTime(), 50 * 60_000, 'длительность — сумма услуг');
    assert.equal((await asApi(rpc().salon.visits.create({ kind: 'booking', force: true, masterId: m.id, startsAt: new Date(at.getTime() + 20 * 60_000).toISOString(), serviceIds: [cut.id] }))).data.code, 'BUSY');
    await rpc().salon.visits.create({ kind: 'booking', force: true, masterId: m2.id, startsAt: at.toISOString(), serviceIds: [cut.id] });

    // Живая очередь «к любому мастеру»: мастер видит её и берёт клиента себе
    const q = await rpc().salon.visits.create({ kind: 'queue', serviceIds: [cut.id], customer: { customerName: 'Без записи' } });
    assert.equal(q.status, 'waiting');
    const mine = await rpc(master).salon.visits.day({});
    assert.ok(mine.visits.some((v: any) => v.id === q.id), 'мастер видит общую очередь');
    assert.ok(mine.visits.every((v: any) => v.masterId === m.id || v.masterId === null), 'мастер не видит чужие записи');
    // Мастер не может записать к другому мастеру и не принимает оплату без права
    assert.equal((await asApi(rpc(master).salon.visits.create({ kind: 'booking', masterId: m2.id, startsAt: at.toISOString(), serviceIds: [] }))).status, 403);
    const started = await rpc(master).salon.visits.start({ id: q.id });
    assert.equal(started.status, 'in_service');
    assert.equal(started.masterId, m.id);
    // Второго клиента параллельно не взять
    assert.equal((await asApi(rpc(master).salon.visits.start({ id: b1.id }))).data.code, 'MASTER_BUSY');
    // Мастер добавил бороду и воск из товаров, закончил
    await rpc(master).salon.visits.update({ id: q.id, serviceIds: [cut.id, beard.id] });
    const prod = (await rpc(admin).products.list()).find((p: any) => p.isActive && p.trackStock && p.stockQty > 0)
      ?? (await rpc(admin).products.save({ name: 'Воск', price: 20000, trackStock: true, stockQty: 5 }));
    const prodId = prod.id;
    if (!(prod as { stockQty?: number }).stockQty) await rpc().products.moveStock({ id: prodId, kind: 'in', qty: 5 });
    const prodPrice = (await rpc(admin).products.list()).find((p: any) => p.id === prodId)!.price;
    await rpc(master).sales.create({ items: [{ productId: prodId, qty: 1 }], visitId: q.id });
    assert.equal((await asApi(rpc(master).salon.visits.close({ id: q.id, payRest: 'cash' }))).status, 403, 'деньги принимает кассир');
    const fin = await rpc(master).salon.visits.finish({ id: q.id });
    assert.equal(fin.status, 'finished');

    // Смену не сдать, пока клиент не рассчитан
    await assert.rejects(rpc().shifts.close({ cashActual: 0 }), rpcFails(409, 'ACTIVE_VISITS'));

    // Кассир принимает оплату: услуги 80 000 + товар; мастеру 40% со стрижки и 50% с бороды
    const paid = await rpc().salon.visits.close({ id: q.id, payRest: 'cash' });
    assert.equal(paid.status, 'done');
    assert.equal(paid.servicesAmount, 80000);
    assert.equal(paid.productsAmount, prodPrice);
    assert.equal(paid.totalDue, 80000 + prodPrice);
    assert.equal(paid.commissionAmount, 20000 + 15000);
    const pay = await pool.query(`SELECT SUM(amount)::int AS s FROM payments WHERE ref_type = 'visit' AND ref_id = $1 AND source = 'visit'`, [q.id]);
    assert.equal(pay.rows[0].s, 80000 + prodPrice);
    assert.equal((await asApi(rpc().salon.visits.close({ id: q.id, payRest: 'cash' }))).data.code, 'NOT_ACTIVE', 'дважды не оплатить');

    // Заработок: мастер видит только себя, владелец — всех
    const myEarn = await rpc(master).salon.earnings({});
    assert.equal(myEarn.length, 1);
    assert.equal(myEarn[0].commission, 35000);
    assert.ok((await rpc(owner).salon.earnings({})).some((r: any) => r.masterId === m.id));

    // Выручка смены считает услуги салона и деньги в кассе
    const shift = (await rpc().shifts.current()).shift!;
    assert.ok(shift.servicesRevenue >= 80000);
    assert.ok(shift.cash.services >= 80000 + prodPrice);

    // Запись отменяется, «не пришёл» — отдельно
    assert.equal((await rpc().salon.visits.cancel({ id: b1.id, noShow: true })).status, 'no_show');

    // Выключили салон — его разделы закрыты
    await setModules(me.modules);
    assert.equal((await asApi(rpc().salon.visits.day({}))).data.code, 'MODULE_OFF');
    await rpc(owner).settings.saveBusiness({ ...biz });
  });

  test(500, 'салон: график мастеров, свободное время, запись через Telegram, напоминание и отмена', async () => {
    const tgLib = await import('../core/telegram/index.js');
    const { telegramTick } = await import('../core/telegram/index.js');
    const me = await rpc(owner).auth.me();
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'salon', 'telegram', 'shifts'])]);
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    });
    const hook = (u: object) =>
      fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() }, body: JSON.stringify({ update_id: 1, ...u }) });
    const chat = { id: 6661, type: 'private' };
    const from = { id: 6661, first_name: 'Мадина' };
    const msg = (extra: object) => hook({ message: { message_id: 1, chat, from, ...extra } });
    const press = (data: string) => hook({ callback_query: { id: 'cb', from, data, message: { message_id: 50, chat } } });
    /** Кнопки последнего экрана записи (сообщение или его правка) */
    const lastButtons = (): Array<{ text: string; callback_data: string }> => {
      const c = [...calls].reverse().find((x) => x.body.reply_markup?.inline_keyboard);
      return (c?.body.reply_markup.inline_keyboard ?? []).flat();
    };
    const lastText = () => String([...calls].reverse().find((x) => x.method !== 'answerCallbackQuery' && x.body.text)?.body.text ?? '');

    try {
      const svc = await rpc(admin).salon.services.save({ name: 'Маникюр', price: 80000, durationMin: 60 });
      const m = await rpc(admin).users.create({ username: 'nail1', password: 'nail-pass-1', fullName: 'Лола', role: 'master', commissionPct: 30 });
      const today = (await rpc(owner).settings.business()).timezone ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date()) : '';
      const addD = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
      const tomorrow = addD(today, 1);
      const dowOf = (d: string) => { const x = new Date(`${d}T12:00:00Z`).getUTCDay(); return x === 0 ? 7 : x; };
      const offDay = addD(today, 2);

      // Без графика мастер работает в часы салона
      let sch = await rpc(admin).salon.masters.schedules();
      assert.equal(sch.masters.find((x: any) => x.id === m.id)!.custom, false);
      // График: каждый день 09:00–18:00, кроме одного дня недели — выходной. Кассир график не меняет
      const week = [1, 2, 3, 4, 5, 6, 7].map((dow) => (dow === dowOf(offDay) ? { dow, from: null, to: null } : { dow, from: '09:00', to: '18:00' }));
      assert.equal((await asApi(rpc().salon.masters.saveSchedule({ userId: m.id, custom: true, week }))).status, 403);
      assert.equal((await asApi(rpc(admin).salon.masters.saveSchedule({ userId: m.id, custom: true, week: [{ dow: 1, from: '18:00', to: '09:00' }] }))).data.field, 'week');
      await rpc(admin).salon.masters.saveSchedule({ userId: m.id, custom: true, week });
      sch = await rpc(admin).salon.masters.schedules();
      assert.equal(sch.masters.find((x: any) => x.id === m.id)!.week.length, 7);

      // Свободное время: по графику, шаг 15 минут, последняя запись успевает до 18:00
      const slots = await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) });
      assert.equal(slots.slots[0].time, '09:00');
      assert.equal(slots.slots.at(-1)?.time, '17:00');
      assert.equal((await rpc(admin).salon.masters.slots({ date: offDay, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.length, 0, 'выходной по графику');
      const mastersOff = await rpc(admin).salon.masters.day({ date: offDay });
      assert.equal(mastersOff.find((x: any) => x.id === m.id)!.hours, null);

      // Запись вне графика — только с подтверждением
      const lateAt = new Date(`${tomorrow}T19:00:00+05:00`).toISOString();
      const late = await asApi(rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: lateAt, serviceIds: [svc.id] }));
      assert.equal(late.data.code, 'OUTSIDE_SCHEDULE');
      const forced = await rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: lateAt, serviceIds: [svc.id], force: true });
      await rpc(admin).salon.visits.cancel({ id: forced.id });
      // Занятое время пропадает из свободного
      const at10 = await rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: new Date(`${tomorrow}T10:00:00+05:00`).toISOString(), serviceIds: [svc.id] });
      const busySlots = (await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.map((x: any) => x.time);
      assert.ok(!busySlots.includes('10:00') && !busySlots.includes('09:15') && busySlots.includes('09:00') && busySlots.includes('11:00'));
      await rpc(admin).salon.visits.cancel({ id: at10.id });

      // Выходной на дату: в этот день мастер не принимает; на записи в этот день — предупреждение
      const off = await rpc(admin).salon.masters.addDayOff({ userId: m.id, day: tomorrow, note: 'Больничный' });
      assert.equal(off.days, 1);
      assert.equal((await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.length, 0);
      const offId = (await rpc(admin).salon.masters.schedules()).masters.find((x: any) => x.id === m.id)!.dayOffs[0].id;
      await rpc(admin).salon.masters.removeDayOff({ id: offId });
      assert.ok((await rpc(admin).salon.masters.slots({ date: tomorrow, masterId: m.id, serviceIds: String(svc.id).split(',').map(Number) })).slots.length > 10);

      // Запись через бота выключена — ссылка не открывает запись
      await msg({ text: '/start s1' });
      assert.doesNotMatch(lastText(), /записаться в/);
      // Владелец включает запись через Telegram и напоминание за 2 часа
      assert.equal((await asApi(rpc().salon.settings.save({ onlineBooking: true, remindMin: 120, daysAhead: 14 }))).status, 403);
      const st = await rpc(owner).salon.settings.save({ onlineBooking: true, remindMin: 120, daysAhead: 14 });
      assert.equal(st.onlineBooking, true);

      // Клиент по ссылке салона: номер → сразу выбор услуги
      calls.length = 0;
      await msg({ text: '/start s1' });
      assert.match(lastText(), /записаться в/);
      await msg({ contact: { phone_number: '+998901112233', user_id: from.id, first_name: 'Мадина' } });
      assert.ok(lastButtons().some((b) => b.callback_data === `bs:1:${svc.id}`), 'экран услуг');
      await press(`bs:1:${svc.id}`);
      assert.ok(lastButtons().some((b) => b.callback_data === `bm:1:${svc.id}:${m.id}`), 'экран мастеров');
      await press(`bm:1:${svc.id}:${m.id}`);
      // Завтра — полный рабочий день; «сегодня» к вечеру может не вместить четыре записи
      const dayBtn = lastButtons().find((b) => b.callback_data.startsWith('bd:') && b.callback_data.endsWith(`:${tomorrow.replace(/-/g, '')}`));
      assert.ok(dayBtn, 'есть свободный день');
      await press(dayBtn!.callback_data);
      const timeBtn = lastButtons().find((b) => b.callback_data.startsWith('bt:'));
      await press(timeBtn!.callback_data);
      assert.match(lastText(), /Проверьте запись/);
      assert.match(lastText(), /Маникюр/);
      await press(lastButtons().find((b) => b.callback_data.startsWith('bc:'))!.callback_data);
      assert.match(lastText(), /Вы записаны/);
      const v = (await pool.query(`SELECT v.*, c.phone FROM visits v JOIN customers c ON c.id = v.customer_id WHERE v.tg_chat_id = $1`, [chat.id])).rows[0];
      assert.equal(v.source, 'telegram');
      assert.equal(v.status, 'booked');
      assert.equal(v.master_id, m.id);
      assert.equal(v.phone, '+998901112233');
      // То же время второй раз не занять
      await press(lastButtons().length ? `bc:${timeBtn!.callback_data.slice(3)}` : '');
      assert.match(lastText(), /уже заняли/);
      // Один чат не забивает всё расписание: не больше 3 записей впереди
      for (let i = 0; i < 3; i++) {
        await press(dayBtn!.callback_data);
        const times = lastButtons().filter((b) => b.callback_data.startsWith('bt:'));
        await press(times[times.length - 1].callback_data);
        await press(lastButtons().find((b) => b.callback_data.startsWith('bc:'))!.callback_data);
      }
      assert.match(lastText(), /уже 3 записи впереди/);
      assert.equal((await pool.query(`SELECT COUNT(*)::int AS n FROM visits WHERE tg_chat_id = $1 AND status = 'booked'`, [chat.id])).rows[0].n, 3);
      await pool.query(`UPDATE visits SET status = 'cancelled' WHERE tg_chat_id = $1 AND id <> $2`, [chat.id, v.id]);
      // Запись видна салону, с пометкой «из Telegram»
      const board = await rpc(admin).salon.visits.day({ date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tashkent' }).format(new Date(v.starts_at)) });
      assert.equal(board.visits.find((x) => x.id === v.id)?.source, 'telegram');
      // и в ленте «Только что» на пульте
      const feed = await rpc(admin).reports.activity({ limit: 50 });
      assert.ok(feed.rows.some((r: any) => r.kind === 'visit_online' && r.by === 'Telegram'));

      // «Мои записи» и отмена клиентом
      await msg({ text: '📅 Мои записи' });
      assert.match(lastText(), /Маникюр/);
      await press(`bx:1:${v.id}`);
      assert.match(lastText(), /Отменить запись/);
      await press(`bxy:1:${v.id}`);
      assert.equal((await pool.query('SELECT status FROM visits WHERE id = $1', [v.id])).rows[0].status, 'cancelled');
      // Чужую запись не отменить
      const other = await rpc(admin).salon.visits.create({ kind: 'booking', masterId: m.id, startsAt: new Date(`${addD(today, 3)}T12:00:00+05:00`).toISOString(), serviceIds: [svc.id], force: true, customer: { customerName: 'Другой', phone: '+998905556677' } });
      await press(`bxy:1:${other.id}`);
      assert.equal((await pool.query('SELECT status FROM visits WHERE id = $1', [other.id])).rows[0].status, 'booked');

      // Напоминание: запись кассиром на клиента с этим номером, через час. Записали давно — напоминаем один раз
      const soon = await rpc(admin).salon.visits.create({
        kind: 'booking', masterId: m.id, startsAt: new Date(Date.now() + 60 * 60_000).toISOString(), serviceIds: [svc.id], force: true,
        customer: { phone: '+998901112233' },
      });
      await pool.query(`UPDATE visits SET created_at = now() - interval '1 day' WHERE id = $1`, [soon.id]);
      calls.length = 0;
      await telegramTick();
      const remind = calls.find((c) => c.method === 'sendMessage' && /Напоминаем о записи/.test(c.body.text));
      assert.ok(remind, 'напоминание отправлено');
      assert.equal(String(remind!.body.chat_id), String(chat.id));
      assert.deepEqual(remind!.body.reply_markup.inline_keyboard[0].map((b: any) => b.callback_data), [`rc:1:${soon.id}`, `bx:1:${soon.id}`]);
      calls.length = 0;
      await telegramTick();
      assert.ok(!calls.some((c) => /Напоминаем о записи/.test(String(c.body.text))), 'без повтора');
      await press(`rc:1:${soon.id}`);
      assert.ok((await pool.query('SELECT client_confirmed_at FROM visits WHERE id = $1', [soon.id])).rows[0].client_confirmed_at);
      assert.equal((await rpc(admin).salon.visits.get({ id: soon.id })).clientConfirmed, true);
      // Записались только что (внутри окна напоминания) — не напоминаем
      const otherMaster = (await rpc(admin).salon.masters.day({})).find((x: any) => x.id !== m.id)!.id;
      const fresh = await rpc(admin).salon.visits.create({
        kind: 'booking', masterId: otherMaster, startsAt: new Date(Date.now() + 90 * 60_000).toISOString(), serviceIds: [svc.id], force: true,
        customer: { phone: '+998901112233' },
      });
      calls.length = 0;
      await telegramTick();
      assert.ok(!calls.some((c) => /Напоминаем о записи/.test(String(c.body.text))));
      // Салон отменил запись — клиенту приходит сообщение
      calls.length = 0;
      await rpc(admin).salon.visits.cancel({ id: fresh.id });
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(calls.some((c) => /отменена салоном/.test(String(c.body.text))));
      await rpc(admin).salon.visits.cancel({ id: soon.id });
      await rpc(admin).salon.visits.cancel({ id: other.id });
    } finally {
      tgLib.setTelegramSender(null);
      await rpc(owner).salon.settings.save({ onlineBooking: false, remindMin: 120, daysAhead: 14 });
      await setModules(oldModules);
    }
  });

  test(570, 'салон: материалы услуги списываются при оплате визита, себестоимость в отчёте, мастер цены закупки не видит', async () => {
    const me = await rpc(owner).auth.me();
    const oldModules = me.modules;
    await setModules([...new Set([...me.modules, 'salon', 'bar', 'shifts'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const master = (await loginToken({ username: 'master1', password: 'master-pass-1' }));
      const stock = async (id: number) => {
        const p = (await rpc(owner).products.list()).find((x: any) => x.id === id)!;
        return p.stockQty + (p.warehouseQty ?? 0);
      };
      // Краска на вес (200 000 сум/кг), перчатки поштучно (1 000)
      const paint = await rpc(owner).products.save({ name: 'Краска 7.1', price: 0, costPrice: 200000, byWeight: true, trackStock: true, stockQty: 1000, forSale: false });
      const gloves = await rpc(owner).products.save({ name: 'Перчатки', price: 0, costPrice: 1000, trackStock: true, stockQty: 50, forSale: false });
      for (const id of [paint.id, gloves.id]) {
        const p = (await rpc(owner).products.list()).find((x: any) => x.id === id)!;
        if (p.warehouseQty) await rpc(admin).products.moveStock({ id, kind: 'to_bar', qty: p.warehouseQty });
      }
      const color = await rpc(admin).salon.services.save({ name: 'Окрашивание', price: 150000, durationMin: 90 });

      assert.equal((await asApi(rpc(master).salon.services.saveMaterials({ id: color.id, items: [{ ingredientId: paint.id, qty: 60 }] }))).status, 403, 'мастер материалы не настраивает');
      assert.equal((await asApi(rpc(admin).salon.services.saveMaterials({ id: color.id, items: [{ ingredientId: paint.id, qty: 60 }, { ingredientId: paint.id, qty: 10 }] }))).status, 400);
      const mat = await rpc(admin).salon.services.saveMaterials({ id: color.id, items: [{ ingredientId: paint.id, qty: 60 }, { ingredientId: gloves.id, qty: 1 }] });
      // 60 г × 200 000/кг + 1 × 1 000 = 13 000
      assert.equal(mat.cost, 13000);
      assert.equal((await rpc(admin).salon.services.list()).find((x: any) => x.id === color.id)!.materials?.cost, 13000);
      assert.equal((await rpc(master).salon.services.list()).find((x: any) => x.id === color.id)!.materials, null, 'цены закупки мастеру не видны');
      // Материал услуги — продукт; блюдом с техкартой стать не может
      assert.equal((await asApi(rpc(owner).products.saveRecipe({ id: paint.id, items: [{ ingredientId: gloves.id, qty: 1 }] }))).status, 400);

      // Визит: две услуги окрашивания → 120 г краски и 2 пары перчаток
      const before = await report(owner, {});
      const v = await rpc().salon.visits.create({ kind: 'queue', serviceIds: [color.id], customer: { customerName: 'Мадина' } });
      await rpc(master).salon.visits.start({ id: v.id });
      await rpc(master).salon.visits.update({ id: v.id, serviceIds: [color.id, color.id] });
      await rpc(master).salon.visits.finish({ id: v.id });
      const paid = await rpc().salon.visits.close({ id: v.id, payRest: 'cash' });
      assert.equal(paid.status, 'done');
      assert.deepEqual([await stock(paint.id), await stock(gloves.id)], [1000 - 120, 48]);
      const row = (await pool.query('SELECT materials_cost FROM visits WHERE id = $1', [v.id])).rows[0];
      assert.equal(row.materials_cost, 26000);
      const moves = (await pool.query('SELECT visit_id, comment FROM stock_moves WHERE product_id = $1 ORDER BY id DESC LIMIT 1', [paint.id])).rows[0];
      assert.equal(moves.visit_id, v.id);
      assert.match(moves.comment, /Услуга «Окрашивание»/);
      const after = await report(owner, {});
      assert.equal(after.directions.cogs - before.directions.cogs, 26000, 'материалы — в себестоимости');

      // Продукт из материалов не удаляется физически
      assert.equal((await rpc(owner).products.remove({ id: gloves.id })).hidden, true);
      await rpc(admin).salon.services.saveMaterials({ id: color.id, items: [] });
    } finally {
      await setModules(oldModules);
    }
  });

  test(710, 'салон: абонемент списывает визит и не берёт деньги за услугу второй раз', async () => {
    const me = await rpc(owner).auth.me();
    await setModules([...new Set([...me.modules, 'salon', 'shifts'])]);
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const users = await rpc(owner).users.list();
    const adm = users.users.find((u: { username: string }) => u.username === 'adm')!;
    await pool.query('UPDATE users SET is_master = TRUE WHERE id = $1', [adm.id]);
    const svc = await rpc(owner).salon.services.save({ name: 'Абонемент-стрижка', price: 80000, durationMin: 30 });
    const plan = await rpc(owner).salon.passes.savePlan({ name: '5 стрижек', visits: 5, price: 300000, serviceId: svc.id });
    const sold = await rpc(admin).salon.passes.sell({ planId: plan.id, customer: { customerName: 'Абонемент Салон' }, payRest: 'cash' });
    assert.equal(sold.visitsLeft, 5);
    const visit = await rpc(admin).salon.visits.create({ kind: 'queue', serviceIds: [svc.id], customer: { customerId: sold.customerId } });
    await rpc(admin).salon.visits.start({ id: visit.id, masterId: adm.id });
    await rpc(admin).salon.visits.finish({ id: visit.id });
    const paid = await rpc(admin).salon.visits.close({ id: visit.id, salonPassId: sold.id, settlement: { payments: [] } });
    assert.equal(paid.paymentMethod, 'membership');
    assert.equal(paid.passAmount, 80000);
    const left = await pool.query('SELECT visits_left FROM customer_salon_passes WHERE id = $1', [sold.id]);
    assert.equal(left.rows[0].visits_left, 4);
  });

  test(720, 'салон: сертификат закрывает визит на остаток и не берёт эти деньги второй раз', async () => {
    const me = await rpc(owner).auth.me();
    await setModules([...new Set([...me.modules, 'salon', 'shifts'])]);
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const users = await rpc(owner).users.list();
    const adm = users.users.find((u: { username: string }) => u.username === 'adm')!;
    await pool.query('UPDATE users SET is_master = TRUE WHERE id = $1', [adm.id]);
    const svc = await rpc(owner).salon.services.save({ name: 'Сертификат-укладка', price: 80000, durationMin: 30 });
    const card = await rpc(admin).salon.gifts.sell({ amount: 100000, recipientName: 'Маме', payRest: 'cash' });
    assert.equal(card.balance, 100000);
    assert.equal(String(card.code).length, 8);
    const found = await rpc(admin).salon.gifts.lookup({ code: card.code });
    assert.equal(found.id, card.id);
    const visit = await rpc(admin).salon.visits.create({ kind: 'queue', serviceIds: [svc.id] });
    await rpc(admin).salon.visits.start({ id: visit.id, masterId: adm.id });
    await rpc(admin).salon.visits.finish({ id: visit.id });
    const paid = await rpc(admin).salon.visits.close({ id: visit.id, giftCardId: card.id, settlement: { payments: [] } });
    assert.equal(paid.paymentMethod, 'certificate');
    assert.equal(paid.giftAmount, 80000);
    assert.equal((await pool.query(`SELECT count(*)::int AS n FROM payments WHERE ref_type = 'visit' AND ref_id = $1`, [visit.id])).rows[0].n, 0);
    assert.equal((await pool.query('SELECT balance FROM salon_gift_cards WHERE id = $1', [card.id])).rows[0].balance, '20000');
    const again = await rpc(admin).salon.visits.create({ kind: 'queue', serviceIds: [svc.id] });
    await rpc(admin).salon.visits.start({ id: again.id, masterId: adm.id });
    await rpc(admin).salon.visits.finish({ id: again.id });
    const rest = await rpc(admin).salon.visits.close({ id: again.id, giftCardId: card.id, payRest: 'cash', settlement: { payments: [] } });
    assert.equal(rest.paymentMethod, 'mixed');
    assert.equal(rest.giftAmount, 20000);
    const cash = await pool.query(`SELECT amount FROM payments WHERE ref_type = 'visit' AND ref_id = $1`, [again.id]);
    assert.equal(cash.rows.length, 1);
    assert.equal(Number(cash.rows[0].amount), 60000);
    assert.equal((await pool.query('SELECT balance FROM salon_gift_cards WHERE id = $1', [card.id])).rows[0].balance, '0');
  });

  test(725, 'салон: абонемент и сертификат отменяют с возвратом, а отмена оплаты визита после этого не съедает визит', async () => {
    const me = await rpc(owner).auth.me();
    await setModules([...new Set([...me.modules, 'salon', 'shifts'])]);
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const adm = (await rpc(owner).users.list()).users.find((u: { username: string }) => u.username === 'adm')!;
    await pool.query('UPDATE users SET is_master = TRUE WHERE id = $1', [adm.id]);
    const svc = await rpc(owner).salon.services.save({ name: 'Возврат-стрижка', price: 60000, durationMin: 30 });
    const plan = await rpc(owner).salon.passes.savePlan({ name: '4 стрижки', visits: 4, price: 200000 });
    const pass = await rpc(admin).salon.passes.sell({ planId: plan.id, customer: { customerName: 'Возврат Салон' }, payRest: 'cash' });
    const gift = await rpc(admin).salon.gifts.sell({ amount: 100000, recipientName: 'Возврат Подруге', payRest: 'card' });
    const pay = async (by: { salonPassId?: number; giftCardId?: number }) => {
      const v = await rpc(admin).salon.visits.create({ kind: 'queue', masterId: adm.id, serviceIds: [svc.id], customer: { customerId: pass.customerId } });
      if (v.status !== 'in_service') await rpc(admin).salon.visits.start({ id: v.id, masterId: adm.id });
      await rpc(admin).salon.visits.close({ id: v.id, ...by, settlement: { payments: [] } });
      return v.id;
    };
    const [byPass, byGift] = [await pay({ salonPassId: pass.id }), await pay({ giftCardId: gift.id })];
    const passNow = async () => (await rpc(admin).salon.passes.list({ q: 'Возврат Салон' }))[0];
    const giftNow = async () => (await rpc(admin).salon.gifts.list({ q: 'возврат подруге' }))[0];
    assert.deepEqual([(await passNow()).visitsLeft, (await passNow()).state], [3, 'active']);
    assert.deepEqual([(await giftNow()).balance, (await giftNow()).state], [40000, 'active']);
    assert.equal('code' in (await giftNow()), false, 'код сертификата в списке целиком не виден');
    assert.equal((await rpc(admin).salon.gifts.list({ q: gift.code.toLowerCase() })).length, 1, 'по коду целиком — находится');
    // Деньги за остаток отдаёт тот, кому можно отменять оплату: кассир — нет
    await assert.rejects(rpc().salon.passes.cancel({ id: pass.id, reason: 'уехал' }), rpcFails(403));
    await assert.rejects(rpc().salon.gifts.cancel({ id: gift.id, reason: 'не нужен' }), rpcFails(403));
    await rpc(admin).salon.passes.cancel({ id: pass.id, reason: 'уехал', refundMethod: 'cash' });
    await rpc(admin).salon.gifts.cancel({ id: gift.id, reason: 'не нужен', refundMethod: 'card' });
    const back = await pool.query(`SELECT ref_type, method, amount::int AS n FROM payments WHERE kind = 'refund' AND ((ref_type = 'salon_pass' AND ref_id = $1) OR (ref_type = 'salon_gift' AND ref_id = $2)) ORDER BY ref_type`, [pass.id, gift.id]);
    assert.deepEqual(back.rows, [{ ref_type: 'salon_gift', method: 'card', n: -40000 }, { ref_type: 'salon_pass', method: 'cash', n: -150000 }]);
    assert.deepEqual([(await passNow()).state, (await passNow()).refundAmount, (await giftNow()).state], ['cancelled', 150000, 'cancelled']);
    // Визиты отменили уже после возврата: вернулся ровно один визит и ровно те деньги, что были на них потрачены
    await rpc(admin).salon.visits.unpay({ id: byPass, reason: 'ошиблись' });
    await rpc(admin).salon.visits.unpay({ id: byGift, reason: 'ошиблись' });
    assert.deepEqual([(await passNow()).visitsLeft, (await passNow()).state], [1, 'active']);
    assert.deepEqual([(await giftNow()).balance, (await giftNow()).state], [60000, 'active']);
    for (const id of [byPass, byGift]) await rpc(admin).salon.visits.cancel({ id, reason: 'проверка' });
  });

  test(730, 'салон: формула краски и фото остаются у клиента', async () => {
    const me = await rpc(owner).auth.me();
    await setModules([...new Set([...me.modules, 'salon'])]);
    const customer = await rpc(admin).customers.create({ name: 'Краска Клиент' });
    const note = await rpc(admin).salon.history.addColor({ id: customer.id, formula: '7/1 + оксид 6% 1:1, 35 мин' });
    assert.equal(note.formula.startsWith('7/1'), true);
    const visit = await rpc(admin).salon.visits.create({ kind: 'queue', customer: { customerId: customer.id } });
    const linked = await rpc(admin).salon.history.addColor({ id: customer.id, formula: 'корни 6/0', visitId: visit.id });
    assert.equal(linked.visitId, visit.id);
    const stranger = await rpc(admin).salon.visits.create({ kind: 'queue' });
    assert.equal((await asApi(rpc(admin).salon.history.addColor({ id: customer.id, formula: 'чужой визит', visitId: stranger.id }))).status, 400);
    const jpeg = Buffer.from(
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAGf/9k=',
      'base64',
    );
    // Фото — файл во входе функции (multipart) и файл в ответе
    const photo = await rpc(admin).salon.history.addPhoto({ id: customer.id, visitId: visit.id, photo: new File([jpeg], 'p.jpg', { type: 'image/jpeg' }) });
    assert.equal(photo.visitId, visit.id);
    const got = await rpc(admin).salon.history.photo({ id: photo.id });
    assert.equal(got.type, 'image/jpeg');
    assert.equal(Buffer.from(await got.arrayBuffer()).equals(jpeg), true, 'фото возвращается байт в байт');
    // Не JPEG и слишком большое — отказ с понятным текстом; запрос больше 1 МБ — 413 до чтения тела
    const png = await asApi(rpc(admin).salon.history.addPhoto({ id: customer.id, photo: new File([jpeg], 'p.png', { type: 'image/png' }) }));
    assert.deepEqual([png.status, png.data.error], [400, 'Пришлите фото JPEG']);
    const big = await asApi(rpc(admin).salon.history.addPhoto({ id: customer.id, photo: new File([Buffer.alloc(600 * 1024)], 'b.jpg', { type: 'image/jpeg' }) }));
    assert.deepEqual([big.status, big.data.error], [400, 'Фото больше 500 КБ']);
    const huge = await asApi(rpc(admin).salon.history.addPhoto({ id: customer.id, photo: new File([Buffer.alloc(1100 * 1024)], 'h.jpg', { type: 'image/jpeg' }) }));
    assert.equal(huge.status, 413, 'больше 1 МБ — отказ до чтения тела (лимит Fastify и свой — одинаковые)');
    const hist = await rpc(admin).salon.history.get({ id: customer.id });
    assert.equal(hist.colors.length, 2);
    assert.equal(hist.photos[0].id, photo.id);
    assert.equal(hist.photos[0].canHide, true);
    await rpc(admin).salon.history.hidePhoto({ id: photo.id });
    assert.equal((await asApi(rpc(admin).salon.history.photo({ id: photo.id }))).status, 404);
    assert.equal((await rpc(admin).salon.history.get({ id: customer.id })).photos.length, 0);
  });
}
