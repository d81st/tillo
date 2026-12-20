import assert from 'node:assert/strict';
import { base, pool, appPool, owner, admin, rpc, report, asApi, setModules, test } from './kit.js';

/** Учебный центр */
export default function schoolTests() {
  test(860, 'учебный центр: курс и группа, ученик с родителем, начисления по доле занятий, оплата, посещаемость, учитель, должники, зарплата учителя', async () => {
    await setModules(['school', 'shifts', 'expenses']);
    const bill = await import('@modules/school/school.billing.js');
    const { todayInBusinessTz } = await import('../core/lib/clock.js');
    const today = todayInBusinessTz();
    const thisMonth = bill.monthBounds(today).first;
    const prevMonth = bill.monthBounds(new Date(Date.parse(`${thisMonth}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)).first;

    // Курс и учитель: справочник ведёт владелец, учитель — роль «master»
    assert.equal((await asApi(rpc().school.courses.save({ name: 'Английский A1', monthlyPrice: 400_000 }))).status < 300, true, 'администратор центра тоже заводит курсы');
    const course = await rpc(owner).school.courses.save({ name: 'IELTS', monthlyPrice: 600_000, description: 'Подготовка к экзамену' });
    const teacher = await rpc(admin).users.create({ username: 'teacher1', password: 'teacher-pass-1', fullName: 'Малика', role: 'master' });
    const tToken = (await rpc('').auth.login({ username: 'teacher1', password: 'teacher-pass-1' })).token;
    const MWF = [0, 2, 4];
    const group = await rpc(owner).school.groups.save({
      courseId: course.id, name: 'IELTS вечер', teacherId: teacher.id, room: '2', days: MWF, startsAt: '18:00', durationMin: 90,
      payKind: 'lesson', payValue: 50_000, startedOn: prevMonth,
    });
    assert.equal(group.monthlyPrice, 600_000, 'цена — от курса');
    const other = await rpc(owner).school.groups.save({ courseId: course.id, name: 'IELTS утро', days: [1, 3], startsAt: '09:00', durationMin: 60, monthlyPrice: 500_000, payKind: 'percent', payValue: 40, startedOn: prevMonth });
    assert.equal(other.monthlyPrice, 500_000);
    assert.equal((await asApi(rpc(owner).school.groups.save({ courseId: course.id, name: 'x', days: [], startsAt: '09:00', durationMin: 60, startedOn: prevMonth }))).status, 400);
    assert.equal((await asApi(rpc(owner).school.groups.save({ courseId: course.id, name: 'x', days: [1], startsAt: '09:00', durationMin: 60, payKind: 'percent', payValue: 150, startedOn: prevMonth }))).status, 400);
    // Накладки: учитель уже ведёт «IELTS вечер» в Пн 18:00–19:30; кабинет 2 занят тогда же
    const clash = await asApi(rpc(owner).school.groups.save({ courseId: course.id, name: 'Пересечение', teacherId: teacher.id, days: [0], startsAt: '19:00', durationMin: 60, startedOn: prevMonth }));
    assert.equal(clash.status, 409);
    assert.match(clash.data.error, /У учителя в это время уже группа «IELTS вечер»/);
    const roomClash = await asApi(rpc(owner).school.groups.save({ courseId: course.id, name: 'Кабинет', room: '2', days: [2], startsAt: '17:30', durationMin: 60, startedOn: prevMonth }));
    assert.equal(roomClash.status, 409);
    assert.match(roomClash.data.error, /Кабинет 2 в это время занят/);
    assert.equal((await asApi(rpc(owner).school.groups.save({ courseId: course.id, name: 'Позже', teacherId: teacher.id, room: '2', days: [0], startsAt: '19:30', durationMin: 60, startedOn: prevMonth }))).status < 300, true, 'сразу после — можно');

    // Ученик пришёл 15-го прошлого месяца: прошлый месяц — по доле занятий, текущий — полностью
    const joinedOn = `${prevMonth.slice(0, 7)}-15`;
    const en = await rpc().school.enrollments.create({ groupId: group.id, joinedOn, student: { name: 'Азиз', parentName: 'Дилноза', parentPhone: '+998 90 555 66 77' } });
    assert.equal((await asApi(rpc().school.enrollments.create({ groupId: group.id, joinedOn, customerId: en.customerId }))).status, 409, 'дважды в одну группу нельзя');
    const g = { days: MWF, startedOn: prevMonth };
    const prevCharge = bill.monthCharge(600_000, g, { joinedOn, leftOn: null }, prevMonth)!;
    const curCharge = bill.monthCharge(600_000, g, { joinedOn, leftOn: null }, thisMonth)!;
    assert.ok(prevCharge.amount < 600_000 && prevCharge.amount > 0);
    let card = await rpc().school.students.card({ id: en.customerId });
    assert.equal(card.parentPhone, '+998905556677');
    const e = card.enrollments[0];
    assert.deepEqual(e.charges.map((c: any) => c.amount).sort((a: number, b: number) => a - b), [prevCharge.amount, curCharge.amount].sort((a, b) => a - b));
    assert.equal(e.balance, -(prevCharge.amount + curCharge.amount));
    // Брат с тем же телефоном родителя — отдельный ученик
    const brother = await rpc().school.enrollments.create({ groupId: other.id, joinedOn: thisMonth, student: { name: 'Бек', parentPhone: '+998905556677' } });
    assert.notEqual(brother.customerId, en.customerId);
    assert.equal((await rpc().school.students.list({ q: '5556677' })).length, 2, 'поиск по телефону родителя');
    assert.deepEqual((await rpc().school.students.list({ q: 'азиз' })).map((x: any) => x.name), ['Азиз'], 'поиск по имени (без цифр)');
    assert.equal((await rpc().school.students.list({ q: 'дилноза' })).length, 1, 'поиск по имени родителя');
    assert.equal((await rpc().school.students.list({ q: '%' })).length, 0, '% в поиске — обычный символ');

    // Оплата — только при открытой смене, в долг не пишется
    if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
    const before = await report(owner, {});
    const paid = await rpc().school.enrollments.pay({ id: en.enrollmentId, payments: [{ method: 'cash', amount: curCharge.amount + 50_000 }] });
    assert.equal(paid.balance, 50_000 - prevCharge.amount);
    assert.equal((await asApi(rpc().school.enrollments.pay({ id: en.enrollmentId, payments: [] }))).status, 400);
    const after = await report(owner, {});
    assert.equal(after.cash.tuition - (before.cash.tuition ?? 0), curCharge.amount + 50_000, 'оплата обучения — в кассе и в выручке');
    assert.equal(after.directions.tuitionRevenue - (before.directions.tuitionRevenue ?? 0), curCharge.amount + 50_000);

    // Должники: Азиз должен за прошлый месяц, Бек — за текущий
    let debtors = await rpc().school.students.debtors();
    assert.equal(debtors.find((d: any) => d.enrollmentId === en.enrollmentId)!.debt, prevCharge.amount - 50_000);
    assert.equal(debtors.find((d: any) => d.enrollmentId === brother.enrollmentId)!.parentPhone, '+998905556677');
    // Болел полмесяца — прошлый месяц вручную в ноль: долга больше нет, переплата 50 000
    card = await rpc().school.students.card({ id: en.customerId });
    const prevRow = card.enrollments[0].charges.find((c: any) => c.month === prevMonth.slice(0, 7))!;
    assert.equal((await asApi(rpc().school.enrollments.editCharge({ id: prevRow.id, amount: 0, note: '' }))).status, 400, 'причина обязательна');
    assert.equal((await rpc().school.enrollments.editCharge({ id: prevRow.id, amount: 0, note: 'Болел' })).balance, 50_000);
    debtors = await rpc().school.students.debtors();
    assert.equal(debtors.some((d: any) => d.enrollmentId === en.enrollmentId), false);

    // Учитель: видит свою группу и занятия, денег и чужих групп не видит
    const groupsT = await rpc(tToken).school.groups.list({});
    assert.ok(groupsT.some((x: any) => x.id === group.id) && !groupsT.some((x: any) => x.id === other.id), 'только свои группы');
    assert.equal((await asApi(rpc(tToken).school.students.list({}))).status, 403);
    assert.equal((await asApi(rpc(tToken).school.groups.card({ id: other.id }))).status, 403);
    assert.equal((await asApi(rpc(tToken).school.enrollments.pay({ id: en.enrollmentId, payments: [{ method: 'cash', amount: 1000 }] }))).status, 403);
    // Последнее занятие по расписанию (Пн/Ср/Пт) не позже сегодняшнего дня
    let lessonDate = today;
    while (!MWF.includes(bill.weekday(lessonDate))) lessonDate = new Date(Date.parse(`${lessonDate}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const day = await rpc(tToken).school.lessons.day({ date: lessonDate });
    assert.ok(day.lessons.some((l: any) => l.groupId === group.id) && !day.lessons.some((l: any) => l.groupId === other.id));
    assert.equal(day.lessons[0].held, false);
    const sheet = await rpc(tToken).school.lessons.sheet({ id: group.id, date: lessonDate });
    assert.equal(sheet.roster.length, 1);
    assert.equal(sheet.roster[0].balance, null, 'учителю баланс ученика не показывается');

    // Пропуск — родителю в Telegram (родитель привязал свой номер в боте)
    const tgLib = await import('../core/telegram/index.js');
    const sent: any[] = [];
    tgLib.setTelegramSender(async (method, body) => {
      sent.push({ method, body });
      return { ok: true, result: {} };
    }, 'tillo_test_bot');
    try {
      await pool.query(`INSERT INTO telegram_links (chat_id, tg_user_id, phone, first_name) VALUES (9901, 9901, '+998905556677', 'Дилноза') ON CONFLICT DO NOTHING`);
      const future = new Date(Date.parse(`${today}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10);
      assert.equal((await asApi(rpc(tToken).school.lessons.mark({ id: group.id, date: future, marks: [] }))).status, 400, 'будущее не отметить');
      assert.equal((await asApi(rpc(tToken).school.lessons.mark({ id: other.id, date: lessonDate, marks: [] }))).status, 403, 'чужую группу не отметить');
      const marked = await rpc(tToken).school.lessons.mark({ id: group.id, date: lessonDate, topic: 'Reading', marks: [{ enrollmentId: en.enrollmentId, status: 'absent' }] });
      assert.equal(marked.notified, 1);
      assert.match(String(sent.find((x) => x.method === 'sendMessage')?.body.text), /Азиз не пришёл\(а\) на занятие «IELTS вечер»/);
      // Повторная отметка того же пропуска второй раз не пишет
      sent.length = 0;
      assert.equal((await rpc(tToken).school.lessons.mark({ id: group.id, date: lessonDate, topic: 'Reading', marks: [{ enrollmentId: en.enrollmentId, status: 'absent' }] })).notified, 0);

      // Напоминание об оплате раз в месяц: Бек должен за текущий месяц — родителю одно сообщение
      assert.deepEqual(await rpc(owner).school.settings.get(), { remindDay: 5, notifyAbsent: true, botUsername: 'tillo_test_bot' });
      assert.equal((await asApi(rpc(owner).school.settings.save({ remindDay: 31, notifyAbsent: true }))).status, 400);
      await rpc(owner).school.settings.save({ remindDay: 1, notifyAbsent: true });
      const noon = new Date(`${today}T07:00:00Z`);
      sent.length = 0;
      await tgLib.telegramTick(noon);
      const reminders = sent.filter((x) => x.method === 'sendMessage' && /Напоминаем об оплате/.test(String(x.body.text)));
      assert.equal(reminders.length, 1);
      assert.match(String(reminders[0].body.text), /Бек — «IELTS утро»/);
      sent.length = 0;
      await tgLib.telegramTick(noon);
      assert.equal(sent.filter((x) => /Напоминаем об оплате/.test(String(x.body?.text))).length, 0, 'второй раз за месяц не напоминает');

      // Родитель в боте: «📚 Учёба» — дети, расписание и сколько к оплате
      const hook = (text: string) =>
        fetch(base + '/telegram/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() },
          body: JSON.stringify({ update_id: 2, message: { message_id: 2, chat: { id: 9901, type: 'private' }, from: { id: 9901, first_name: 'Дилноза' }, text } }),
        });
      sent.length = 0;
      await hook('📚 Учёба');
      const screen = String(sent.find((x) => x.method === 'sendMessage')?.body.text);
      assert.match(screen, /Азиз<\/b> — «IELTS вечер»/);
      assert.match(screen, /Бек<\/b> — «IELTS утро»/);
      assert.match(screen, /пропустил\(а\) 1/);
      assert.match(screen, /К оплате: <b>/);

      // Сообщения о пропусках можно выключить
      await rpc(owner).school.settings.save({ remindDay: 0, notifyAbsent: false });
      sent.length = 0;
      assert.equal((await rpc(tToken).school.lessons.mark({ id: group.id, date: lessonDate, marks: [{ enrollmentId: en.enrollmentId, status: 'present' }] })).notified, 0);
      assert.equal((await rpc(tToken).school.lessons.mark({ id: group.id, date: lessonDate, marks: [{ enrollmentId: en.enrollmentId, status: 'absent' }] })).notified, 0, 'выключено — не пишет');
    } finally {
      tgLib.setTelegramSender(null, null);
    }
    const cardG = await rpc().school.groups.card({ id: group.id, month: lessonDate.slice(0, 7) });
    assert.equal(cardG.marks[en.enrollmentId][lessonDate], 'absent');
    assert.equal(cardG.dates.find((d: any) => d.date === lessonDate)!.held, true);
    assert.equal((await rpc().school.lessons.day({ date: lessonDate })).lessons.find((l: any) => l.groupId === group.id)!.marks.absent, 1);

    // Зарплата учителя: 50 000 за проведённое занятие
    const pay = await rpc(owner).payroll.list({ month: lessonDate.slice(0, 7) });
    const row = pay.rows.find((r) => r.userId === teacher.id)!;
    assert.equal(row.lessons, 1);
    assert.equal(row.commission, 50_000);

    // Ушёл сегодня: текущий месяц — по доле занятий, переплату вернули из кассы
    const left = await rpc().school.enrollments.leave({ id: en.enrollmentId, leftOn: today });
    const curLeft = bill.monthCharge(600_000, g, { joinedOn, leftOn: today }, thisMonth);
    assert.equal(left.balance, curCharge.amount + 50_000 - (curLeft?.amount ?? 0));
    assert.equal((await asApi(rpc(admin).school.enrollments.refund({ id: en.enrollmentId, amount: left.balance + 1000, method: 'cash' }))).status, 400);
    assert.equal((await asApi(rpc().school.enrollments.refund({ id: en.enrollmentId, amount: 1000, method: 'cash' }))).status, 403, 'кассир центра возврат не делает');
    assert.equal((await rpc(admin).school.enrollments.refund({ id: en.enrollmentId, amount: left.balance, method: 'cash' })).balance, 0);
    const summary = await rpc().school.summary({});
    assert.equal(summary.students, 1, 'остался только Бек');
    assert.ok(summary.debt >= 500_000 * 0 && summary.debtors >= 1);

    // Группу с учениками не закрыть; курс с группами — тоже
    assert.equal((await asApi(rpc(owner).school.groups.archive({ id: other.id }))).status, 409);
    assert.equal((await asApi(rpc(owner).school.courses.archive({ id: course.id }))).status, 409);
    // Таблицы центра не видны роли приложения вне бизнеса
    assert.equal((await appPool.query('SELECT * FROM school_groups')).rowCount, 0);
    // Без направления раздел закрыт
    await setModules(['stations', 'bar', 'shifts', 'expenses']);
    assert.equal((await asApi(rpc(owner).school.groups.list({}))).status, 403);
  });
}
