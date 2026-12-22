import assert from 'node:assert/strict';
import { base, pool, appPool, owner, admin, rpc, asApi, test, loginToken, authFn } from './kit.js';

/** Telegram: сообщения о сбоях и бот */
export default function telegramTests() {

  test(440, 'сообщения о сбоях: в группу Telegram, без повторов одной ошибки, без данных запроса; /chatid и пробное сообщение', async () => {
    const tgLib = await import('../core/telegram/index.js');
    const alerts = await import('../core/alerts/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      return { ok: true, result: {} };
    });
    alerts.resetAlerts();
    try {
      const err = new Error('нет связи <с базой>');
      await alerts.reportFailure('ошибка запроса', err, { method: 'POST', path: '/api/sales/15', businessId: 1, userId: 3 });
      // Та же ошибка на другом номере записи — та же самая, повторно не шлём
      await alerts.reportFailure('ошибка запроса', err, { method: 'POST', path: '/api/sales/16', businessId: 1, userId: 3 });
      assert.equal(calls.length, 1);
      const text = String(calls[0].body.text);
      assert.equal(calls[0].body.chat_id, '-100777');
      assert.match(text, /Сбой Tillo/);
      assert.match(text, /нет связи &lt;с базой&gt;/);
      assert.match(text, /POST \/api\/sales\/15/);
      assert.match(text, /бизнес #1, сотрудник #3/);
      // Другая ошибка — отдельное сообщение
      await alerts.reportFailure('очередь фискальных чеков', new TypeError('x is undefined'));
      assert.equal(calls.length, 2);

      // Администратор системы видит, что сообщения включены, и шлёт пробное
      const root = (await loginToken({ username: 'root', password: 'root-password-1' }));
      assert.deepEqual(await rpc(root).platform.alerts(), { enabled: true, bot: true, group: true });
      assert.deepEqual(await rpc(root).platform.testAlert(), { ok: true });
      assert.match(String(calls.at(-1)!.body.text), /Проверка/);
      assert.equal((await asApi(rpc(owner).platform.alerts())).status, 403);

      // В группе бот отвечает только на /chatid — номером группы
      const hook = (u: object) =>
        fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() }, body: JSON.stringify({ update_id: 1, ...u }) });
      const group = { id: -100555, type: 'supergroup' };
      const before = calls.length;
      await hook({ message: { message_id: 1, chat: group, from: { id: 1, first_name: 'А' }, text: '/start' } });
      assert.equal(calls.length, before);
      await hook({ message: { message_id: 2, chat: group, from: { id: 1, first_name: 'А' }, text: '/chatid@tillo_bot' } });
      assert.equal(calls.at(-1)!.body.chat_id, -100555);
      assert.match(String(calls.at(-1)!.body.text), /-100555/);
    } finally {
      tgLib.setTelegramSender(null);
      alerts.resetAlerts();
    }
  });

  test(450, 'telegram-бот: привязка по своему номеру, долги, история, уведомления без дублей', async () => {
    const tgLib = await import('../core/telegram/index.js');
    const { telegramTick } = await import('../core/telegram/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    let blockChat: number | null = null;
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      if (method === 'sendMessage' && body.chat_id == blockChat) return { ok: false, error_code: 403, description: 'blocked' };
      return { ok: true, result: {} };
    });
    const texts = () => calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.body.text));
    const lastText = () => texts().at(-1) ?? '';
    const hook = (u: object, secret = tgLib.webhookSecret()) =>
      fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': secret }, body: JSON.stringify({ update_id: 1, ...u }) });
    const chat = { id: 5551, type: 'private' };
    const from = { id: 5551, first_name: 'Тимур' };
    const msg = (extra: object) => hook({ message: { message_id: 1, chat, from, ...extra } });

    try {
      // Клиент клуба с долгом
      const cust = await rpc(owner).customers.create({ name: 'Тимур Бот', phone: '+998 93 777 66 55', consent: true });
      await rpc(admin).debts.create({ customerId: cust.id, amount: 12000, reason: 'Бар' });

      // Чужой секрет — отказ
      assert.equal((await hook({ message: { message_id: 1, chat, from, text: '/start' } }, 'wrong')).status, 401);

      // Без привязки — просим номер кнопкой
      await msg({ text: '/start' });
      assert.match(lastText(), /Поделиться номером/);
      assert.equal(calls.at(-1)!.body.reply_markup.keyboard[0][0].request_contact, true);

      // Чужой контакт не принимаем
      await msg({ contact: { phone_number: '998937776655', user_id: 999 } });
      assert.match(lastText(), /Чужой контакт/);
      assert.equal((await pool.query('SELECT 1 FROM telegram_links WHERE chat_id = $1', [chat.id])).rowCount, 0);

      // Свой номер — привязка и сразу долги
      calls.length = 0;
      await msg({ contact: { phone_number: '+998937776655', user_id: from.id, first_name: 'Тимур' } });
      assert.match(texts()[0], /Готово/);
      assert.match(texts()[0], /Тимур Бот/);
      assert.match(texts()[1], /Долг: <b>12\s000 сум<\/b>/);
      assert.match(texts()[1], /Вернуть до/);
      // Стандартные напоминания: по воскресеньям в 10:00
      const def = (await pool.query('SELECT weekly_dow, notify_hour FROM telegram_links WHERE chat_id = $1', [chat.id])).rows[0];
      assert.deepEqual([def.weekly_dow, def.notify_hour], [7, 10]);

      // История
      await msg({ text: '📜 История' });
      assert.match(lastText(), /Бар/);
      assert.match(lastText(), /\+12\s000 сум/);

      // Клуб выключил модуль «Telegram-бот» — его записи клиенту в боте не видны; включил — снова видны
      const mods1 = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
      await pool.query(`UPDATE business_settings SET modules = array_remove(modules, 'telegram') WHERE business_id = 1`);
      try {
        await msg({ text: '💰 Мои долги' });
        assert.match(lastText(), /записей в клубах пока нет/);
        assert.doesNotMatch(lastText(), /12\s000/);
      } finally {
        await pool.query(`UPDATE business_settings SET modules = $1 WHERE business_id = 1`, [mods1]);
      }
      await msg({ text: '💰 Мои долги' });
      assert.match(lastText(), /Долг: <b>12\s000 сум/);

      // Таблица привязок не видна роли приложения вне системного режима
      assert.equal((await appPool.query('SELECT * FROM telegram_links')).rowCount, 0);

      // Настройки уведомлений: выключить «каждую неделю»
      await msg({ text: '/notify' });
      assert.ok(calls.at(-1)!.body.reply_markup.inline_keyboard.length >= 5);
      await hook({ callback_query: { id: 'cb1', from, data: 'n:weekly', message: { message_id: 7, chat } } });
      assert.equal((await pool.query('SELECT notify_weekly FROM telegram_links WHERE chat_id = $1', [chat.id])).rows[0].notify_weekly, false);
      const edit = calls.find((c) => c.method === 'editMessageText');
      assert.match(edit!.body.reply_markup.inline_keyboard[0][0].text, /⬜️ Каждую неделю/);

      // Оплата — мгновенное уведомление, повторно не приходит
      await rpc(admin).debts.pay({ id: cust.id, amount: 5000, method: 'cash' });
      calls.length = 0;
      await telegramTick();
      assert.ok(texts().some((t) => /Принята оплата <b>5\s000 сум<\/b>/.test(t) && /Остаток долга: <b>7\s000 сум/.test(t)), texts().join('\n---\n'));
      calls.length = 0;
      await telegramTick();
      assert.ok(!texts().some((t) => /Принята оплата/.test(t)));

      // Еженедельное и «завтра срок» — в свой день и час, один раз
      const tz = process.env.BUSINESS_TIMEZONE || 'Asia/Tashkent';
      await pool.query(
        `UPDATE telegram_links SET notify_weekly = TRUE, notify_hour = 0, last_weekly_on = NULL, last_due_on = NULL,
           weekly_dow = EXTRACT(ISODOW FROM (now() AT TIME ZONE $2))::int WHERE chat_id = $1`,
        [chat.id, tz],
      );
      await pool.query(`UPDATE debts SET due_date = ((now() AT TIME ZONE $2)::date + 1) WHERE customer_id = $1`, [cust.id, tz]);
      calls.length = 0;
      await telegramTick();
      assert.ok(texts().some((t) => /Напоминание о долге|Итоги месяца/.test(t)), texts().join('\n---\n'));
      assert.ok(texts().some((t) => /Завтра срок возврата/.test(t)), texts().join('\n---\n'));
      calls.length = 0;
      await telegramTick();
      assert.equal(texts().length, 0);

      // Клиент заблокировал бота — помечаем и больше не пишем
      blockChat = chat.id;
      await rpc(admin).debts.create({ customerId: cust.id, amount: 1000, reason: 'Бар' });
      await telegramTick();
      assert.ok((await pool.query('SELECT blocked_at FROM telegram_links WHERE chat_id = $1', [chat.id])).rows[0].blocked_at);
      blockChat = null;

      // Отвязать
      await hook({ callback_query: { id: 'cb2', from, data: 'unlink:yes', message: { message_id: 8, chat } } });
      assert.equal((await pool.query('SELECT 1 FROM telegram_links WHERE chat_id = $1', [chat.id])).rowCount, 0);
    } finally {
      tgLib.setTelegramSender(null);
    }
  });

  test(985, 'вход в два шага: код в Telegram после пароля, «Это не я», попытки; напоминания о подписке без повторов', async () => {
    const tgLib = await import('../core/telegram/index.js');
    const calls: Array<{ method: string; body: any }> = [];
    let failSend = false;
    tgLib.setTelegramSender(async (method, body) => {
      calls.push({ method, body });
      if (failSend && method === 'sendMessage') return { ok: false, description: 'нет связи' };
      return { ok: true, result: { username: 'tillo_test_bot' } };
    }, 'tillo_test_bot');
    const hook = (u: object) =>
      fetch(base + '/telegram/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': tgLib.webhookSecret() }, body: JSON.stringify({ update_id: 1, ...u }) });
    const CHAT = 7771;
    // Свой адрес — свой счётчик неудачных попыток входа (их уже накопили тесты до этого)
    const IP = { 'X-Forwarded-For': '10.77.0.1' };
    try {
      // Отдельный бизнес со своим владельцем — состояние остальных тестов не трогаем
      const root = await loginToken({ username: 'root', password: 'root-password-1' });
      const biz = await rpc(root).platform.createBusiness({ name: 'Два шага', ownerUsername: 'twostep', ownerFullName: 'Владелец двух шагов' });
      const first = await loginToken({ username: 'twostep', password: biz.owner.tempPassword });
      await rpc(first).auth.changePassword({ currentPassword: biz.owner.tempPassword, newPassword: 'twostep-pass-1' });
      const login = async () => (await authFn('login', { username: 'twostep', password: 'twostep-pass-1' }, IP)).json();
      const boss = (await login()).token as string;
      assert.ok(boss, 'без кода — обычный вход');
      // Без привязанного Telegram включить вход с кодом нельзя — владелец закрыл бы себе вход
      const noLink = await asApi(rpc(boss).telegram.saveOwner({ daily: true, dailyHour: 23, loginCode: true }));
      assert.equal(noLink.data.code, 'TELEGRAM_NOT_LINKED');
      const link = await rpc(boss).telegram.ownerLink();
      await hook({ message: { message_id: 1, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, first_name: 'Босс' }, text: `/start u${/start=u([0-9a-f]{32})$/.exec(link.url)![1]}` } });
      const saved = await rpc(boss).telegram.saveOwner({ daily: true, dailyHour: 23, loginCode: true });
      assert.equal(saved.loginCode, true);

      // Пароль верный — билет, а код уходит в Telegram с кнопкой «Это не я»
      const codeOf = () => {
        const m = calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id == CHAT).at(-1)!;
        return { code: /<code>(\d{6})<\/code>/.exec(m.body.text)![1], button: m.body.reply_markup.inline_keyboard[0][0].callback_data as string, text: m.body.text as string };
      };
      const step1 = await login();
      assert.equal(step1.twoStep, true);
      assert.equal(step1.token, undefined, 'без кода токена нет');
      assert.match(step1.ticket, /^[0-9a-f]{64}$/);
      const sent = codeOf();
      assert.match(sent.text, /Код входа в Tillo/);
      assert.equal(sent.text.includes(step1.ticket), false, 'билет в Telegram не уходит');
      const wrong = await authFn('loginCode', { ticket: step1.ticket, code: sent.code === '000000' ? '111111' : '000000' }, IP);
      assert.equal(wrong.status, 400);
      assert.equal((await wrong.json()).code, 'CODE_WRONG');
      const done = await authFn('loginCode', { ticket: step1.ticket, code: sent.code }, IP);
      assert.equal(done.status, 200);
      const session = await done.json();
      assert.equal((await rpc(session.token).auth.me()).username, 'twostep');
      assert.equal((await authFn('loginCode', { ticket: step1.ticket, code: sent.code }, IP)).status, 401, 'билет одноразовый');

      // «Это не я»: вход отменён, код больше не действует
      const step2 = await login();
      const second = codeOf();
      await hook({ callback_query: { id: 'cq1', data: second.button, message: { message_id: 2, chat: { id: CHAT, type: 'private' } }, from: { id: CHAT } } });
      assert.match(calls.filter((c) => c.method === 'sendMessage').at(-1)!.body.text, /Вход отменён/);
      assert.equal((await authFn('loginCode', { ticket: step2.ticket, code: second.code }, IP)).status, 401);
      // Кнопка из чужого чата вход не отменяет
      const step3 = await login();
      const third = codeOf();
      await hook({ callback_query: { id: 'cq2', data: third.button, message: { message_id: 3, chat: { id: 999, type: 'private' } }, from: { id: 999 } } });
      // Пять неверных кодов — билет сгорает, верный код уже не поможет
      for (let i = 0; i < 5; i++) await authFn('loginCode', { ticket: step3.ticket, code: third.code === '000000' ? '111111' : '000000' }, IP);
      assert.equal((await authFn('loginCode', { ticket: step3.ticket, code: third.code }, IP)).status, 401);
      // Telegram не принял сообщение — вход не начинается, билета нет
      failSend = true;
      const down = await authFn('login', { username: 'twostep', password: 'twostep-pass-1' }, IP);
      assert.equal(down.status, 503);
      assert.equal((await down.json()).code, 'TELEGRAM_SEND');
      failSend = false;
      assert.equal((await pool.query('SELECT COUNT(*)::int AS n FROM login_codes')).rows[0].n, 0, 'просроченных и сгоревших билетов не осталось');
      // Неверный пароль кода не шлёт
      const before = calls.length;
      assert.equal((await authFn('login', { username: 'twostep', password: 'wrong-pass-1' }, IP)).status, 401);
      assert.equal(calls.length, before);

      // Напоминания о подписке: днём, по разу на срок, только владельцу с привязанным Telegram
      const { subscriptionRemindTick } = await import('../core/billing/billing.remind.js');
      const texts: string[] = [];
      const fake = async (chat: string, text: string) => (chat === String(CHAT) ? (texts.push(text), true) : false);
      const noon = new Date(Date.UTC(2027, 0, 10, 7, 0)); // 12:00 в Ташкенте
      const setTrial = (msFromNoon: number) => pool.query('UPDATE businesses SET trial_until = $1, paid_until = NULL WHERE id = $2', [new Date(noon.getTime() + msFromNoon), biz.id]);
      const DAY = 86_400_000;
      await setTrial(2 * DAY + 3600_000);
      await subscriptionRemindTick(fake, new Date(Date.UTC(2027, 0, 10, 20, 0))); // ночь — молчим
      assert.equal(texts.length, 0);
      await subscriptionRemindTick(fake, noon);
      assert.equal(texts.length, 1);
      assert.match(texts[0], /Пробный период заканчивается 12 января — через 3 дня/);
      assert.match(texts[0], /«Два шага»/);
      await subscriptionRemindTick(fake, noon);
      assert.equal(texts.length, 1, 'то же напоминание второй раз не уходит');
      await setTrial(DAY - 3600_000);
      await subscriptionRemindTick(fake, noon);
      assert.match(texts[1], /завтра/);
      await setTrial(-DAY);
      await subscriptionRemindTick(fake, noon);
      assert.match(texts[2], /Подписка закончилась 9 января/);
      await setTrial(-30 * DAY);
      await subscriptionRemindTick(fake, noon);
      assert.equal(texts.length, 3, 'давно закончившуюся подписку не будим');
      await setTrial(-5 * DAY);
      await subscriptionRemindTick(fake, noon);
      assert.match(texts[3], /только просмотр/);
      // Без ограничения — не напоминаем
      await pool.query('UPDATE businesses SET billing_free = TRUE, trial_until = $1 WHERE id = $2', [new Date(noon.getTime() + DAY), biz.id]);
      await subscriptionRemindTick(fake, noon);
      assert.equal(texts.length, 4);
      // Владелец потерял телефон: сброс пароля администратором системы выключает вход с кодом и сообщает в Telegram
      const reset = await rpc(root).platform.resetOwnerPassword({ id: biz.id });
      assert.match(calls.filter((c) => c.method === 'sendMessage' && c.body.chat_id == CHAT).at(-1)!.body.text, /сбросил ваш пароль/);
      const afterReset = await (await authFn('login', { username: 'twostep', password: reset.owner.tempPassword }, IP)).json();
      assert.ok(afterReset.token && !afterReset.twoStep, 'после сброса — вход без кода');
      assert.equal((await pool.query(`SELECT login_code FROM owner_telegram WHERE chat_id = $1`, [String(CHAT)])).rows[0].login_code, false);
      await pool.query('UPDATE owner_telegram SET chat_id = NULL, linked_at = NULL WHERE chat_id = $1', [String(CHAT)]);
    } finally {
      tgLib.setTelegramSender(null, null);
    }
  });
}
