import assert from 'node:assert/strict';
import { pool, owner, admin, rpc, summary, asApi, setModules, test } from './kit.js';

/** Долги и баллы доверия */
export default function debtsTests() {

  test(170, 'долг: оплата частями по старшим долгам и списание', async () => {
    const debtors = await rpc(owner).debts.debtors({});
    const rav = debtors.rows.find((d: any) => d.name === 'Равшан')!;
    assert.equal(rav.remaining, 7000);
    // Владелец не принимает оплату долга — это работа кассира или администратора
    assert.equal((await asApi(rpc(owner).debts.pay({ id: rav.customerId, amount: 5000, method: 'cash' }))).status, 403);
    const over = await asApi(rpc(admin).debts.pay({ id: rav.customerId, amount: 8000, method: 'cash' }));
    assert.equal(over.status, 400);
    const paid = await rpc(admin).debts.pay({ id: rav.customerId, amount: 5000, method: 'cash' });
    assert.equal(paid.remaining, 2000);
    await pool.query(`UPDATE users SET writeoff_limit = 100000 WHERE username = 'adm'`);
    const wo = await rpc(admin).debts.writeOff({ id: rav.customerId, reason: 'Уехал' });
    assert.equal(wo.writtenOff, 2000);
    const hist = await rpc(owner).debts.ledger({ id: rav.customerId });
    assert.equal(hist.remaining, 0);
    assert.equal(hist.events.length, 3);
    // Погашение ждёт утверждения владельцем; кто принял — видно
    const pay = hist.events.find((e: any) => e.type === 'payment')!;
    assert.equal(pay.review!.status, 'pending');
    assert.equal(pay.user, 'Админ');
    assert.equal((await summary(owner)).debts.unapprovedCount, 1);
    // Администратор утверждать не может, владелец — может
    assert.equal((await asApi(rpc(admin).debts.approve({ paymentIds: [pay.paymentId!] }))).status, 403);
    // Даже с правом утверждать своё погашение не утвердить и не оспорить — «четыре глаза»
    await pool.query(`UPDATE users SET permissions = '{"debts.approve": true}' WHERE username = 'adm'`);
    assert.equal((await asApi(rpc(admin).debts.approve({ paymentIds: [pay.paymentId!] }))).data.code, 'OWN_PAYMENT');
    assert.equal((await asApi(rpc(admin).debts.dispute({ id: pay.paymentId!, note: 'проверка' }))).data.code, 'OWN_PAYMENT');
    await pool.query(`UPDATE users SET permissions = '{}' WHERE username = 'adm'`);
    const list = await rpc(owner).debts.approvals({});
    assert.deepEqual(list.rows.map((r: any) => r.paymentId), [pay.paymentId]);
    assert.equal(list.rows[0].receivedBy, 'Админ');
    assert.equal((await rpc(owner).debts.approve({ paymentIds: [pay.paymentId!] })).approved, 1);
    const h2 = await rpc(owner).debts.ledger({ id: rav.customerId });
    const pay2 = h2.events.find((e: any) => e.type === 'payment')!;
    assert.equal(pay2.review!.status, 'approved');
    assert.equal(pay2.review!.by, 'Владелец');
    assert.equal(pay2.canVoid, false);
    // Утверждённое окончательно: ни отменить через API, ни изменить в базе
    assert.equal((await asApi(rpc(admin).debts.voidPayment({ id: pay.paymentId!, reason: 'тест' }))).status, 400);
    await assert.rejects(pool.query(`UPDATE payments SET review_status = 'pending' WHERE id = $1`, [pay.paymentId]), /утверждено/);
  });
  test(390, 'баллы доверия: по умолчанию выключены, порог закрывает долг, баллы по истории и вручную, веса, неизменяемый журнал', async () => {
    await rpc(owner).users.create({ username: 'opt', password: 'opt-password', fullName: 'Кассир Т', role: 'operator', permissions: ['session.start', 'bar.sell', 'debts.manage'] });
    const opt = (await rpc('').auth.login({ username: 'opt', password: 'opt-password' })).token;
    const tz = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
    const settings = await rpc(owner).trust.settings();
    assert.equal(settings.on, false);
    assert.ok(settings.rules.some((r: { key: string }) => r.key === 'debt_on_time'));
    const save = (patch: object) => asApi(rpc(owner).trust.saveSettings(({ ...Object.fromEntries(['on', 'debtMin', 'levels', 'presets', 'weights', 'longSessionMin', 'offpeakFrom', 'offpeakTo'].map((k) => [k, (settings as any)[k]])), ...patch }) as any));
    try {
      // Выключено — долг пишется как раньше
      const c1 = await rpc(owner).customers.create({ name: 'Доверов Новый', phone: '+998 90 700 00 01', consent: true });
      await rpc(opt).debts.create({ customerId: c1.id, amount: 1000, reason: 'Игра' });
      assert.equal((await rpc(owner).trust.customer({ id: c1.id })).on, false);

      // Настройки: уровни обязаны начинаться с 0, вес — в пределах, права — владелец и администратор
      assert.equal((await save({ levels: [{ name: 'А', min: 10 }, { name: 'Б', min: 50 }] })).status, 400);
      assert.equal((await save({ weights: { session_paid: 5000 } })).status, 400);
      assert.equal((await asApi(rpc(opt).trust.saveSettings(settings))).status, 403);
      const on = await save({ on: true, debtMin: 20 });
      assert.equal(on.status, 200, JSON.stringify(on.data));
      assert.equal(on.data.on, true);

      // Включено: 0 баллов — кассиру отказ, администратору — только с причиной, она уходит в аудит
      const c2 = await rpc(owner).customers.create({ name: 'Доверов Ноль', phone: '+998 90 700 00 02', consent: true });
      const denied = await asApi(rpc(opt).debts.create({ customerId: c2.id, amount: 1000 }));
      assert.equal(denied.status, 403);
      assert.equal(denied.data.code, 'DEBT_TRUST');
      assert.match(denied.data.error, /не хватает 20/);
      const needReason = await asApi(rpc(admin).debts.create({ customerId: c2.id, amount: 1000 }));
      assert.equal(needReason.data.code, 'DEBT_TRUST');
      assert.equal(needReason.data.field, 'overrideReason');
      await rpc(admin).debts.create({ customerId: c2.id, amount: 1000, overrideReason: 'Знакомый владельца' });
      const ov = await pool.query(`SELECT note FROM audit_log WHERE action = 'debt.trust_override' AND entity_id = $1`, [c2.id]);
      assert.equal(ov.rows[0]?.note, 'Знакомый владельца');

      // Ручная поправка: нужна причина, баллы растут, долг открывается; журнал не меняется и не удаляется
      const c3 = await rpc(owner).customers.create({ name: 'Доверов Друг', phone: '+998 90 700 00 03', consent: true });
      assert.equal((await asApi(rpc(opt).trust.adjust({ id: c3.id, delta: 25 } as never))).status, 400);
      assert.equal((await asApi(rpc().trust.adjust({ id: c3.id, delta: 25, reason: 'Привёл друга' }))).status, 403);
      const adj = await rpc(opt).trust.adjust({ id: c3.id, delta: 25, reason: 'Привёл друга' });
      assert.equal(adj.points, 25);
      assert.equal(adj.level, 'Новичок');
      assert.equal(adj.toNext, 25);
      assert.equal(adj.debtOpen, true);
      assert.equal(adj.entries[0].reason, 'Привёл друга');
      await rpc(opt).debts.create({ customerId: c3.id, amount: 1000, reason: 'Игра' });
      await assert.rejects(pool.query(`UPDATE trust_entries SET delta = 99 WHERE customer_id = $1`, [c3.id]), /не меняются/);
      await assert.rejects(pool.query(`DELETE FROM trust_entries WHERE customer_id = $1`, [c3.id]), /не меняются/);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'trust.adjust' AND entity_id = $1`, [c3.id])).rowCount);

      // Баллы по истории: оплаченная длинная сессия в непиковые часы даёт 2 + 3 + 5 + 2 + 3 = 15
      const c4 = await rpc(owner).customers.create({ name: 'Доверов Игрок', phone: '+998 90 700 00 04', consent: true });
      const ownerId = (await pool.query(`SELECT id FROM users WHERE username = 'owner'`)).rows[0].id;
      await pool.query(
        `INSERT INTO sessions (business_id, station_id, status, started_at, ended_at, hourly_rate, minutes, amount, amount_final, opened_by, customer_id)
         SELECT 1, (SELECT id FROM stations WHERE business_id = 1 ORDER BY id LIMIT 1), 'closed', t, t + interval '200 minutes', 30000, 200, 100000, 100000, $1, $2
         FROM (SELECT (date_trunc('day', now() AT TIME ZONE $3) + interval '10 hours') AT TIME ZONE $3 AS t) x`,
        [ownerId, c4.id, tz],
      );
      const hist = await rpc(owner).trust.customer({ id: c4.id });
      assert.equal(hist.points, 15);
      const byKey = Object.fromEntries(hist.parts.map((p: { key: string; points: number }) => [p.key, p.points]));
      assert.deepEqual([byKey.session_paid, byKey.session_hours, byKey.session_long, byKey.session_offpeak, byKey.visit_weeks], [2, 3, 5, 2, 3]);
      assert.equal(hist.debtOpen, false);

      // Свой вес условия меняет баллы; вес по умолчанию в базе не хранится
      assert.equal((await save({ on: true, debtMin: 20, weights: { session_paid: 10 } })).status, 200);
      assert.equal((await rpc(owner).trust.customer({ id: c4.id })).points, 23);
      assert.equal((await save({ on: true, debtMin: 20, weights: { session_paid: 2 } })).status, 200);
      assert.deepEqual((await pool.query(`SELECT weights FROM trust_config WHERE business_id = 1`)).rows[0].weights, {});

      // Сводка: у кого сколько баллов, кто с долгом ниже порога; кассиру без прав на долги — нельзя
      const ovw = await rpc(owner).trust.overview();
      const row = (id: number) => ovw.rows.find((r: { id: number }) => r.id === id)!;
      assert.equal(row(c2.id).debtOpen, false);
      assert.equal(row(c2.id).debt, 1000);
      assert.equal(row(c3.id).points, 25);
      assert.equal(row(c3.id).debtOpen, true);
      assert.equal(row(c4.id).points, 15);
      assert.ok(ovw.debtorsBelow >= 2 && ovw.below >= ovw.debtorsBelow && ovw.total >= 4);
      assert.equal(ovw.byLevel.reduce((a: number, l: { count: number }) => a + l.count, 0), ovw.total);
      assert.ok(ovw.rows[0].debt > 0, 'должники — первыми');
      assert.equal((await asApi(rpc().trust.overview())).status, 403);

      // Условия всех отраслей выполняются без ошибок; ПК-зал считает свои сессии и пополнения
      const mods0 = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
      await setModules([...mods0, 'bookings', 'pchall', 'stations']);
      try {
        await pool.query(
          `INSERT INTO pc_sessions (business_id, ext_id, started_at, ended_at, minutes, amount, cash, customer_id)
           VALUES (1, 'trust-1', now() - interval '3 hours', now() - interval '1 hour', 120, 20000, 20000, $1)`,
          [c4.id],
        );
        const all = await rpc(owner).trust.customer({ id: c4.id });
        const keys = all.parts.map((p: { key: string }) => p.key);
        for (const k of ['session_paid', 'membership', 'tournament', 'booking_arrived', 'booking_no_show', 'pc_session', 'pc_topup', 'bar_purchase', 'debt_on_time']) assert.ok(keys.includes(k), `нет условия ${k}`);
        assert.equal(all.parts.find((p: { key: string }) => p.key === 'pc_session')!.count, 1);
        assert.equal(all.parts.find((p: { key: string }) => p.key === 'pc_hour')!.count, 2);
      } finally {
        await setModules(mods0);
        await pool.query(`DELETE FROM pc_sessions WHERE ext_id = 'trust-1'`);
      }

      // Модуль «Долги» выключен — баллов доверия нет совсем
      const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
      await setModules(mods.filter((m) => m !== 'debts'));
      try {
        assert.equal((await asApi(rpc(owner).trust.settings())).data.code, 'MODULE_OFF');
      } finally {
        await setModules(mods);
      }
    } finally {
      await save({ on: false });
    }
  });
  test(400, 'долги: журнал неизменяем, балансы сходятся, лимиты, стоп-лист, исправление, «кому позвонить»', async () => {
    // Кассир с правом на долги
    await rpc(owner).users.create({ username: 'opd', password: 'opd-password', fullName: 'Кассир Д', role: 'operator', permissions: ['session.start', 'session.close', 'bar.sell', 'shift.open', 'shift.close', 'debts.manage'] });
    const opd = (await rpc('').auth.login({ username: 'opd', password: 'opd-password' })).token;
    await pool.query(`UPDATE business_settings SET credit_limit_normal = 30000, debt_term_days = 7 WHERE business_id = 1`);
    // Лимит «Надёжного» не меньше «Обычного»; срок — не больше года
    const bs = await rpc(owner).settings.business();
    const putBs = (patch: object) => asApi(rpc(owner).settings.saveBusiness({ name: bs.name, phone: '', address: '', openTime: bs.openTime, closeTime: bs.closeTime, ...patch }));
    assert.equal((await putBs({ creditLimitNormal: 50000, creditLimitReliable: 10000 })).data.field, 'creditLimitReliable');
    assert.equal((await putBs({ debtTermDays: 400 })).data.field, 'debtTermDays');
    const cust = await rpc(owner).customers.create({ name: 'Лимитов', phone: '+998 90 111 22 33', consent: true });

    // Лимит: кассир — до лимита, дальше нельзя; администратор — только с причиной (в аудит)
    // Срок возврата: настоящая дата, не в прошлом; кассир — не дальше срока клуба
    assert.equal((await asApi(rpc(opd).debts.create({ customerId: cust.id, amount: 1000, dueDate: '2026-13-45' }))).data.field, 'dueDate');
    assert.equal((await asApi(rpc(opd).debts.create({ customerId: cust.id, amount: 1000, dueDate: '2000-01-01' }))).data.field, 'dueDate');
    assert.equal((await asApi(rpc(opd).debts.create({ customerId: cust.id, amount: 1000, dueDate: '2099-01-01' }))).data.code, 'DUE_TOO_LONG');
    const d1 = await rpc(opd).debts.create({ customerId: cust.id, amount: 20000, reason: 'Игра' });
    // Сегодня — по часам клуба, а не сервера: иначе вечером по UTC тест «уезжает» на день
    const due = (await pool.query(`SELECT due_date::text AS d, ((now() AT TIME ZONE $2)::date + 7)::text AS expected FROM debts WHERE id = $1`, [d1.id, process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent'])).rows[0];
    assert.equal(due.d, due.expected);
    const over = await asApi(rpc(opd).debts.create({ customerId: cust.id, amount: 15000 }));
    assert.equal(over.status, 403);
    assert.equal(over.data.code, 'DEBT_LIMIT');
    const needReason = await asApi(rpc(admin).debts.create({ customerId: cust.id, amount: 15000 }));
    assert.equal(needReason.data.field, 'overrideReason');
    await rpc(admin).debts.create({ customerId: cust.id, amount: 15000, overrideReason: 'Постоянный клиент, вернёт в пятницу' });
    const ov = await pool.query(`SELECT note FROM audit_log WHERE action = 'debt.limit_override' AND entity_id = $1`, [cust.id]);
    assert.equal(ov.rows[0]?.note, 'Постоянный клиент, вернёт в пятницу');

    // Статус меняет только администратор и с причиной; стоп-лист закрывает долг кассиру
    const custBody = { name: 'Лимитов', phone: '+998 90 111 22 33' };
    assert.equal((await asApi(rpc(opd).customers.update({ id: cust.id, ...custBody, trustStatus: 'stop', statusReason: 'Не платит' }))).status, 403);
    assert.equal((await asApi(rpc(admin).customers.update({ id: cust.id, ...custBody, trustStatus: 'stop' }))).data.field, 'statusReason');
    await rpc(admin).customers.update({ id: cust.id, ...custBody, trustStatus: 'stop', statusReason: 'Не платит' });
    assert.equal((await asApi(rpc(opd).debts.create({ customerId: cust.id, amount: 1000 }))).data.code, 'DEBT_STOP_LIST');

    // Клиента с историей долгов нельзя скрыть — ни через API, ни напрямую в базе
    const hide = await asApi(rpc(owner).customers.update({ id: cust.id, ...custBody, isActive: false }));
    assert.equal(hide.status, 400);
    await assert.rejects(pool.query(`DELETE FROM customers WHERE id = $1`, [cust.id]));

    // Журнал нельзя изменить или удалить даже владельцу базы; долги и платежи не удаляются
    await assert.rejects(pool.query(`UPDATE debt_ledger SET amount = 1 WHERE customer_id = $1`, [cust.id]), /Журнал долгов/);
    await assert.rejects(pool.query(`DELETE FROM debt_ledger WHERE customer_id = $1`, [cust.id]), /Журнал долгов/);
    await assert.rejects(pool.query(`DELETE FROM debts WHERE id = $1`, [d1.id]), /нельзя удалить/);
    await assert.rejects(pool.query(`UPDATE debts SET amount = amount + 1 WHERE id = $1`, [d1.id]), /новой записью/);
    await assert.rejects(pool.query(`DELETE FROM payments WHERE debt_id IS NOT NULL`), /нельзя удалить/);

    // Исправление ошибки — встречной записью с причиной; кассиру нельзя
    assert.equal((await asApi(rpc(opd).debts.correct({ id: d1.id, amount: 5000, reason: 'Ошиблись в сумме' }))).status, 403);
    const fixed = await rpc(admin).debts.correct({ id: d1.id, amount: 5000, reason: 'Ошиблись в сумме' });
    assert.equal(fixed.remaining, 15000);
    // Старый долг уменьшается не больше лимита списаний — иначе «исправление» обходило бы лимит
    await pool.query(`ALTER TABLE debts DISABLE TRIGGER debts_guard`);
    await pool.query(`UPDATE debts SET created_at = created_at - interval '3 days' WHERE id = $1`, [d1.id]);
    await pool.query(`ALTER TABLE debts ENABLE TRIGGER debts_guard`);
    await pool.query(`UPDATE users SET writeoff_limit = 1000 WHERE username = 'adm'`);
    const overLimit = await asApi(rpc(admin).debts.correct({ id: d1.id, amount: 5000, reason: 'Ошиблись в сумме' }));
    assert.equal(overLimit.data.code, 'WRITEOFF_LIMIT');
    await pool.query(`UPDATE users SET writeoff_limit = 100000 WHERE username = 'adm'`);
    const hist = await rpc(admin).debts.ledger({ id: cust.id });
    const corr = hist.events.find((e: any) => e.type === 'correction')!;
    assert.equal(corr.amount, -5000);
    assert.equal(corr.title, 'Ошиблись в сумме');
    assert.equal(corr.user, 'Админ');
    assert.equal(hist.remaining, 30000);
    assert.equal(hist.events.at(-1)!.balance, 30000);
    assert.equal(hist.customer.trustStatus, 'stop');
    assert.ok(hist.customer.consentAt);

    // Оплата и её отмена тоже попадают в журнал
    await rpc(admin).debts.pay({ id: cust.id, amount: 10000, method: 'cash' });
    const h2 = await rpc(admin).debts.ledger({ id: cust.id });
    const pay = h2.events.find((e: any) => e.type === 'payment')!;
    await rpc(admin).debts.voidPayment({ id: pay.paymentId!, reason: 'Не та сумма' });
    const h3 = await rpc(admin).debts.ledger({ id: cust.id });
    assert.equal(h3.remaining, 30000);
    assert.ok(h3.events.some((e: any) => e.type === 'correction' && e.title === 'Оплата отменена: Не та сумма'));
    assert.equal(h3.events.find((e: any) => e.paymentId === pay.paymentId && e.type === 'payment')!.canVoid, false);

    // Баланс по журналу совпадает с расчётом по долгам и оплатам — для всех клиентов
    const mismatch = await pool.query(`
      SELECT c.id FROM customers c
      LEFT JOIN (SELECT customer_id, SUM(amount) AS s FROM debt_ledger GROUP BY customer_id) l ON l.customer_id = c.id
      LEFT JOIN (SELECT d.customer_id, SUM(d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0)) AS s
                 FROM debts d WHERE d.voided_at IS NULL GROUP BY d.customer_id) x ON x.customer_id = c.id
      WHERE COALESCE(l.s, 0) <> COALESCE(x.s, 0)`);
    assert.deepEqual(mismatch.rows, []);

    // «Кому позвонить»: срок прошёл — клиент в списке; отметка о напоминании
    await pool.query(`UPDATE debts SET due_date = (now() AT TIME ZONE $2)::date - 3 WHERE id = $1`, [d1.id, process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent']);
    const calls = await rpc(opd).debts.calls();
    const row = calls.rows.find((r: any) => r.customerId === cust.id)!;
    assert.equal(row.overdueDays, 3);
    assert.equal(row.balance, 30000);
    await rpc(opd).debts.remind({ id: cust.id, channel: 'sms' });
    const calls2 = await rpc(opd).debts.calls();
    assert.ok(calls2.rows.find((r: any) => r.customerId === cust.id)!.lastReminderAt);
    assert.equal((await asApi(rpc(opd).debts.remind({ id: cust.id, outcome: 'promised' }))).data.field, 'promiseDate');
    const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
    await rpc(opd).debts.remind({ id: cust.id, channel: 'call', outcome: 'promised', promiseDate: tomorrow });
    const calls3 = await rpc(opd).debts.calls();
    const reminded = calls3.rows.find((r: any) => r.customerId === cust.id)!;
    assert.equal(reminded.lastReminderOutcome, 'promised');
    assert.equal(reminded.lastReminderPromiseDate, tomorrow);

    // Кредитная история и подсказка статуса
    const card = await rpc(admin).customers.card({ id: cust.id });
    assert.equal(card.credit.currentOverdueDays, 3);
    assert.equal(card.credit.suggestedStatus, 'watch');
    assert.equal(card.limit, 30000);
  });
}
