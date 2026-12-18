import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';

/**
 * Бар в кассе зала: каталог с сайта, продажа за деньги и с баланса гостя, остаток, деньги в смене,
 * очередь на сайт и свежий каталог, который не «возвращает» уже проданное.
 */

describe('бар кассы', () => {
  const clock = { t: Date.UTC(2026, 10, 17, 14, 0) };
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: 300 });
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      return (err as HallError).code;
    }
    return 'OK';
  };
  const stock = (id: number) => hall.bar.products().find((p) => p.id === id)?.stock;

  test('без каталога с сайта продавать нечего; без смены не продают', () => {
    assert.deepEqual(hall.bar.products(), []);
    hall.bar.applyCatalog([
      { id: 11, name: 'Кола 0,5', price: 8000, category: 'Напитки', trackStock: true, stock: 5 },
      { id: 12, name: 'Чипсы', price: 12000, category: 'Снеки', trackStock: true, stock: 1 },
      { id: 13, name: 'Чай', price: 3000, category: 'Напитки', trackStock: false, stock: 0 },
    ]);
    assert.deepEqual(hall.bar.products().map((p) => p.name), ['Кола 0,5', 'Чай', 'Чипсы']);
    assert.equal(code(() => hall.bar.sell({ items: [{ productId: 11, qty: 1 }], payment: { cash: 8000 }, operator: 'Дильшод' })), 'NO_SHIFT');
  });

  test('продажа: цена из каталога, сумма оплаты сходится, остаток уменьшается, деньги — в смене', () => {
    hall.openShift({ cashStart: 0, operator: 'Дильшод' });
    assert.equal(code(() => hall.bar.sell({ items: [{ productId: 11, qty: 2 }], payment: { cash: 1000 }, operator: 'Дильшод' })), 'PAYMENT_MISMATCH');
    assert.equal(code(() => hall.bar.sell({ items: [{ productId: 12, qty: 2 }], payment: { cash: 24000 }, operator: 'Дильшод' })), 'OUT_OF_STOCK');
    assert.equal(code(() => hall.bar.sell({ items: [{ productId: 99, qty: 1 }], payment: { cash: 1 }, operator: 'Дильшод' })), 'NOT_FOUND');
    assert.equal(code(() => hall.bar.sell({ items: [], payment: {}, operator: 'Дильшод' })), 'VALIDATION');
    // Одинаковые строки складываются; товар без учёта остатка продаётся сколько угодно
    const s = hall.bar.sell({ items: [{ productId: 11, qty: 1 }, { productId: 11, qty: 1 }, { productId: 13, qty: 3 }], payment: { cash: 20000, card: 5000 }, operator: 'Дильшод' });
    assert.deepEqual([s.total, s.cash, s.card, s.items.map((i) => [i.name, i.qty, i.amount])], [25000, 20000, 5000, [['Кола 0,5', 2, 16000], ['Чай', 3, 9000]]]);
    assert.equal(stock(11), 3);
    const sh = hall.currentShift()!;
    assert.deepEqual([sh.cash.sales, sh.card.sales, sh.cashExpected, sh.bar], [20000, 5000, 20000, { count: 1, total: 25000 }]);
  });

  test('с баланса — только гость с аккаунтом и только деньгами (бонус — на время)', () => {
    const g = hall.guests.add({ name: 'Азиз' });
    hall.topUpGuest(g.id, { payment: { cash: 10000 }, operator: 'Дильшод' });
    assert.equal(code(() => hall.bar.sell({ items: [{ productId: 11, qty: 1 }], payment: { balance: 8000 }, operator: 'Дильшод' })), 'VALIDATION');
    assert.equal(code(() => hall.bar.sell({ items: [{ productId: 12, qty: 1 }], payment: { balance: 12000 }, guestId: g.id, operator: 'Дильшод' })), 'NO_BALANCE');
    const s = hall.bar.sell({ items: [{ productId: 11, qty: 1 }], payment: { balance: 8000 }, guestId: g.id, operator: 'Дильшод' });
    assert.deepEqual([s.balance, s.guestName, hall.guests.get(g.id).balance], [8000, 'Азиз', hall.guests.get(g.id).bonus + 2000]);
    // В кассу смены баланс не идёт: деньги приняты при пополнении
    assert.equal(hall.currentShift()!.cash.sales, 20000 + 10000);
  });

  test('очередь на сайт: одна продажа — один раз; свежий каталог учитывает ещё не дошедшее', () => {
    const q = hall.bar.uploadQueue(10);
    assert.equal(q.length, 2);
    assert.deepEqual(q[0].items, [{ productId: 11, name: 'Кола 0,5', price: 8000, qty: 2 }, { productId: 13, name: 'Чай', price: 3000, qty: 3 }]);
    assert.equal(q[1].guestName, 'Азиз');
    assert.ok(q[1].guestExtId);
    // Сайт ещё не знает о продажах: у него колы 5 — в кассе остаётся 5 − 3 = 2
    hall.bar.applyCatalog([{ id: 11, name: 'Кола 0,5', price: 9000, category: 'Напитки', trackStock: true, stock: 5 }]);
    assert.deepEqual(hall.bar.products().map((p) => [p.name, p.price, p.stock]), [['Кола 0,5', 9000, 2]], 'чипсы и чай ушли с сайта — не продаются');
    hall.bar.markUploaded([q[0].extId]);
    hall.bar.markRejected(q[1].extId, 'Товар удалён на сайте');
    assert.deepEqual(hall.bar.uploadCounts(), { pending: 0, rejected: 1 });
    assert.equal(hall.bar.retryRejected(), 1);
    assert.equal(hall.bar.uploadQueue(10).length, 1);
    // Старые чеки остаются с прежними названиями и ценами
    assert.equal(hall.bar.recent(5).at(-1)?.items[0].price, 8000);
  });
});
