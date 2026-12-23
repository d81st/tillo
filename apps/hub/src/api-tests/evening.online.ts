import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { base, pool, type RpcFailure } from './kit.js';
import { random } from './evening.js';
import { newBusiness } from './money.kit.js';

/**
 * Случайный вечер с оплатой по QR (учебник, глава 70). Гость платит без кассира: сканирует и бросает, платит дважды, подтверждает, когда
 * QR уже отменили; Click и Payme повторяют запросы. Рядом — «банк»: у кого деньги списаны на самом деле. После каждого шага:
 * списано у гостей = проведено в расчётах + висит в «не проведённых». Ни один сум не может пропасть молча.
 */
export async function onlineEvening(seed: number, steps: number): Promise<Record<string, number>> {
  const r = random(seed);
  const provider = seed % 2 ? 'payme' : 'click';
  const t = await newBusiness(['bar', 'shifts', 'debts', 'stations']);
  const saved = provider === 'payme'
    ? await t.owner.payments.integrations.save({ kind: 'online', provider, settings: { merchantId: 'm-1', accountField: 'order_id' }, secrets: { key: 'key-1' } })
    : await t.owner.payments.integrations.save({ kind: 'online', provider, settings: { serviceId: '11', merchantId: '22' }, secrets: { secretKey: 'key-1' } });
  const hook = new URL(saved.hookUrl).pathname.replace(/^\/api/, '');
  const post = async (type: string, body: string, headers: Record<string, string> = {}) =>
    (await (await fetch(base + hook, { method: 'POST', headers: { 'Content-Type': type, ...headers }, body })).json()) as { result?: { state: number; allow?: boolean }; error?: { code: number } | number };
  const payme = (method: string, params: object) => post('application/json', JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), { Authorization: `Basic ${Buffer.from('Paycom:key-1').toString('base64')}` });
  const md5 = (x: string) => createHash('md5').update(x).digest('hex');
  const click = (id: number, amount: number, trans: string, action: '0' | '1') => {
    const f: Record<string, string> = { click_trans_id: trans, service_id: '11', click_paydoc_id: '9', merchant_trans_id: String(id), amount: `${amount}.00`, action, error: '0', error_note: 'ok', sign_time: 'now', ...(action === '1' ? { merchant_prepare_id: String(id) } : {}) };
    const sign = md5([f.click_trans_id, f.service_id, 'key-1', f.merchant_trans_id, ...(action === '1' ? [f.merchant_prepare_id] : []), f.amount, f.action, f.sign_time].join(''));
    return post('application/x-www-form-urlencoded', new URLSearchParams({ ...f, sign_string: sign }).toString());
  };

  /** Банк: заявка, попытки гостя (телефон — свой номер операции) и списаны ли деньги */
  interface Bill { id: number; amount: number; tries: Array<{ tx: string; ready: boolean }>; charged: string | null }
  const bills: Bill[] = [];
  let tx = 0;
  const price = 7_000;
  const product = (await t.owner.products.save({ name: 'Кола', price, category: '', costPrice: 0, trackStock: false })).id;
  const station = (await t.owner.club.stations.save({ name: 'Стол', zone: '', hourlyRate: 60_000 })).id;
  await t.a.shifts.open({ cashStart: 0 });
  let [cash, card, revenue] = [0, 0, 0];
  const checks: Array<{ id: number; bill: Bill }> = [];
  let table: { id: number; closed: Bill | null } | null = null;
  const done: Record<string, number> = {};
  const log: string[] = [];
  const unusedOf = async () => t.a.payments.online.list({ state: 'unused' });
  /** Кассир видит: оплачено и свободно */
  const free = async () => {
    const ids = new Set((await unusedOf()).map((o) => o.id));
    return bills.filter((b) => ids.has(b.id));
  };
  const show = async (amount: number) => {
    const o = await t.a.payments.online.create({ amount, purpose: 'other' });
    const b: Bill = { id: o.id, amount, tries: [], charged: null };
    bills.push(b);
    return b;
  };

  /** Гость со своего телефона: каждый запрос провайдер может повторить */
  const guest = async (b: Bill) => {
    let my = r.chance(0.3) || !b.tries.length ? null : r.pick(b.tries);
    if (!my) b.tries.push((my = { tx: `${provider}-${seed}-${++tx}`, ready: false }));
    for (let i = r.int(1, 3); i > 0; i--) {
      if (provider === 'payme') {
        const x = await payme('CreateTransaction', { id: my.tx, time: Date.now(), amount: b.amount * 100, account: { order_id: String(b.id) } });
        my.ready ||= x.result?.state === 1;
      } else my.ready ||= (await click(b.id, b.amount, my.tx.replace(/\D/g, ''), '0')).error === 0;
    }
    if (r.chance(0.35)) return; // отвлёкся: подтвердит потом или никогда
    await confirm(b, my);
  };
  const confirm = async (b: Bill, my: Bill['tries'][number]) => {
    for (let i = r.int(1, 2); i > 0; i--) {
      if (provider === 'payme') {
        const x = await payme('PerformTransaction', { id: my.tx });
        // Списано — только если сервер согласился; отказал — Payme деньги не берёт
        if (x.result?.state === 2) b.charged ??= my.tx;
      } else if ((await click(b.id, b.amount, my.tx.replace(/\D/g, ''), '1')).error === 0) {
        assert.equal(b.charged, null, `заявка ${b.id}: Click списал второй раз`);
        b.charged = my.tx;
      }
    }
  };

  const acts: Record<string, () => Promise<unknown>> = {
    'показать QR': () => show(price * r.int(1, 3)),
    'гость платит': async () => {
      const b = r.pick(bills.slice(-6));
      return b ? guest(b) : false;
    },
    'гость подтверждает позже': async () => {
      const b = r.pick(bills.filter((x) => x.tries.some((y) => y.ready)));
      return b ? confirm(b, r.pick(b.tries.filter((y) => y.ready))) : false;
    },
    'кассир отменил QR': async () => {
      const b = r.pick(bills.slice(-6));
      return b ? t.a.payments.online.cancel({ id: b.id }) : false;
    },
    'срок QR вышел': async () => {
      const b = r.pick(bills.slice(-6));
      if (!b) return false;
      await pool.query(`UPDATE online_payments SET expires_at = now() - interval '1 minute' WHERE id = $1`, [b.id]);
    },
    провести: async () => {
      // Чаще — то, что кассир видит оплаченным, иногда — что попало: сервер обязан отказать
      const b = r.pick((r.chance(0.8) ? await free() : bills).filter((x) => x.amount < 60_000));
      if (!b) return false;
      const x = await r.pick([t.a, t.b]).sales.create({ items: [{ productId: product, qty: b.amount / price }], settlement: { payments: [{ method: 'online', amount: b.amount, onlinePaymentId: b.id }] } });
      assert.ok(b.charged, `заявка ${b.id}: проведена, а деньги не списаны`);
      card += b.amount;
      revenue += b.amount;
      checks.push({ id: x.id, bill: b });
    },
    'удалить чек': async () => {
      const c = r.pick(checks);
      if (!c) return false;
      await t.admin.sales.remove({ id: c.id, reason: 'ошибка' });
      checks.splice(checks.indexOf(c), 1);
      card -= c.bill.amount;
      revenue -= c.bill.amount;
    },
    'возврат товара': async () => {
      const c = r.pick(checks);
      if (!c) return false;
      const info = await t.a.sales.returnInfo({ id: c.id });
      const x = await t.a.sales.createReturn({ id: c.id, items: [{ saleItemId: info.items[0].id, qty: 1, restock: false }], method: 'cash', reason: 'не то' });
      cash -= x.money;
      revenue -= x.total;
      if (info.items[0].returnedQty + 1 === info.items[0].qty) checks.splice(checks.indexOf(c), 1);
    },
    'стол по QR': async () => {
      table ??= { id: (await t.a.club.sessions.start({ stationId: station, mode: 'time', minutes: 60 })).id, closed: null };
      if (table.closed) {
        const x = await t.admin.club.sessions.unpay({ id: table.id, reason: 'проверка' });
        assert.deepEqual(x.refunded, { cash: 0, card: 0, online: 60_000 });
        card -= 60_000;
        revenue -= 60_000;
        table.closed = null;
        return;
      }
      // Есть свободная оплата на эту сумму (в том числе после отмены) — берём её, второй раз гостя не просим
      const b = (await free()).find((x) => x.amount === 60_000) ?? (await show(60_000));
      if (!b.charged) await guest(b);
      await t.a.club.sessions.close({ id: table.id, settlement: { payments: [{ method: 'online', amount: 60_000, onlinePaymentId: b.id }] } });
      assert.ok(b.charged);
      card += 60_000;
      revenue += 60_000;
      table.closed = b;
    },
    'вернули гостю': async () => {
      const b = r.pick(bills.filter((x) => x.charged));
      if (!b) return false;
      // Payme возвращает сам и сообщает об этом; у Click кассир возвращает в кабинете и отмечает
      if (provider === 'payme' && r.chance(0.6)) {
        const x = await payme('CancelTransaction', { id: b.charged, reason: 5 });
        if (x.result?.state !== -2) return assert.equal((x.error as { code: number }).code, -31007);
      } else await t.admin.payments.online.refunded({ id: b.id, note: 'в кабинете' });
      b.charged = null;
      b.tries = [];
    },
  };

  const often = ['показать QR', 'гость платит', 'гость платит', 'провести', 'провести', 'возврат товара'];
  const names = Object.keys(acts);
  for (let n = 0; n < steps; n++) {
    const name = r.pick([...names, ...often]);
    try {
      if ((await acts[name]()) === false) continue;
      done[name] = (done[name] ?? 0) + 1;
      log.push(`${n} ${name}`);
    } catch (e) {
      const f = e as RpcFailure;
      if (!f.status || f.status >= 500) throw new Error(`QR, ${name}: ${f.message}\nSEED=${seed}\n${log.slice(-25).join('\n')}`, { cause: e });
      log.push(`${n} ${name} — отказ ${f.body.error}`);
      done['отказ'] = (done['отказ'] ?? 0) + 1;
    }
    const same = (what: string, got: number, want: number) => assert.equal(got, want, `QR (${provider}), шаг ${n}: ${what} — сервер ${got}, на деле ${want}\nSEED=${seed}\n${log.slice(-25).join('\n')}`);
    const charged = bills.reduce((s, b) => s + (b.charged ? b.amount : 0), 0);
    const booked = Number((await pool.query(`SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE business_id = $1 AND method = 'online' AND voided_at IS NULL`, [t.id])).rows[0].n);
    const hanging = (await unusedOf()).reduce((s, o) => s + o.amount, 0);
    same('списано у гостей = проведено + не проведено', booked + hanging, charged);
    const s = (await t.admin.shifts.current()).shift!;
    same('наличные', s.expectedCash, cash);
    same('карта и онлайн', s.card.totalIn, card);
    same('выручка', s.revenue, revenue);
  }
  if (steps >= 150) for (const name of names) assert.ok(done[name], `QR: «${name}» ни разу не вышло`);
  return done;
}
