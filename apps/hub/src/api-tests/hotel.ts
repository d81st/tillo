import assert from 'node:assert/strict';
import { pool, owner, admin, rpc, asApi, setModules, test } from './kit.js';

/** Гостиница */
export default function hotelTests() {

  test(680, 'гостиница: предоплата при отмене и раннем выезде не теряется, мини-бар можно убрать', async () => {
    const oldModules: string[] = (await rpc(owner).auth.me()).modules;
    await setModules([...new Set([...oldModules, 'hotel', 'bar'])]);
    try {
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 100000 });
      const room = await rpc(admin).hotel.rooms.create({ name: 'Т-1', nightlyRate: 200000 });
      const room2 = await rpc(admin).hotel.rooms.create({ name: 'Т-2', nightlyRate: 200000 });
      const board = await rpc(admin).hotel.board();
      const today: string = board.today;
      const plus = (n: number) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

      // Отмена брони с предоплатой: без решения — нельзя, с возвратом — платёж-возврат в кассе
      const b1 = await rpc(admin).hotel.stays.create({ roomId: room.id, guestName: 'Гость 1', arrivesOn: plus(5), departsOn: plus(7) });
      await rpc(admin).hotel.stays.prepay({ id: b1.id, method: 'cash', amount: 150000 });
      const noDecision = await asApi(rpc(admin).hotel.stays.cancel({ id: b1.id }));
      assert.equal(noDecision.status, 409);
      assert.equal(noDecision.data.code, 'PREPAID');
      await rpc(admin).hotel.stays.cancel({ id: b1.id, prepaid: 'cash' });
      const refunds = await pool.query(`SELECT amount FROM payments WHERE source = 'stay' AND kind = 'refund' AND note LIKE $1`, [`Гостиница #${b1.id}:%`]);
      assert.deepEqual(refunds.rows.map((r) => Number(r.amount)), [-150000]);

      // Ранний выезд: предоплата за 3 ночи, прожита 1 — разницу возвращаем
      const s2 = await rpc(admin).hotel.stays.create({ roomId: room2.id, guestName: 'Гость 2', arrivesOn: today, departsOn: plus(3), checkIn: true });
      await rpc(admin).hotel.stays.prepay({ id: s2.id, method: 'card', amount: 600000 });
      // Мини-бар: записали по ошибке — убрали
      const prod = (await pool.query(`SELECT id FROM products WHERE business_id = 1 AND is_active AND NOT by_weight ORDER BY id LIMIT 1`)).rows[0];
      await rpc(admin).hotel.stays.addCharge({ id: s2.id, productId: prod.id, qty: 1 });
      const charges = await rpc(admin).hotel.stays.charges({ id: s2.id });
      assert.equal(charges.length, 1);
      await rpc(admin).hotel.stays.removeCharge({ id: s2.id, chargeId: charges[0].id });
      assert.equal((await rpc(admin).hotel.stays.charges({ id: s2.id })).length, 0);
      const out = await rpc(admin).hotel.stays.checkout({ id: s2.id, method: 'card' });
      assert.equal(out.due, 0);
      assert.equal(out.refund, 400000);
      // После выезда номер ждёт уборки; закрытый номер не заселить
      const b3 = await rpc(admin).hotel.stays.create({ roomId: room2.id, guestName: 'Гость 3', arrivesOn: today, departsOn: plus(1) });
      await pool.query(`UPDATE hotel_rooms SET status = 'closed' WHERE id = $1`, [room2.id]);
      assert.equal((await asApi(rpc(admin).hotel.stays.checkIn({ id: b3.id }))).data.code, 'ROOM_CLOSED');
      await pool.query(`UPDATE hotel_rooms SET status = 'free' WHERE id = $1`, [room2.id]);
      await rpc(admin).hotel.stays.cancel({ id: b3.id });

      // Бонусы гостя при выезде: списание с остатка счёта и начисление за все деньги проживания
      await rpc(owner).loyalty.saveSettings({ on: true, earnPct: 5, maxRedeemPct: 50 });
      try {
        const guest = await rpc(owner).customers.create({ name: 'Гость бонусов', phone: '+998 90 777 11 22', consent: true });
        await rpc(owner).loyalty.adjust({ id: guest.id, delta: 50000, reason: 'Подарок' });
        const s4 = await rpc(admin).hotel.stays.create({ roomId: room2.id, guestName: 'Гость бонусов', arrivesOn: today, departsOn: plus(1), checkIn: true });
        const out4 = await rpc(admin).hotel.stays.checkout({ id: s4.id, method: 'cash', loyalty: { customerId: guest.id, redeem: 50000 } });
        assert.equal(out4.pointsUsed, 50000);
        assert.equal(out4.due, 150000, 'ночь 200 000 − 50 000 баллами');
        assert.equal(out4.pointsEarned, 7500);
        assert.equal((await rpc().loyalty.customer({ id: guest.id })).balance, 7500);
      } finally {
        await rpc(owner).loyalty.saveSettings({ on: false, earnPct: 5, maxRedeemPct: 50 });
      }
    } finally {
      await setModules(oldModules);
    }
  });

  test(750, 'гостиница: сезон фиксирует цену ночей, паспорт виден на доске', async () => {
    const oldModules: string[] = (await rpc(owner).auth.me()).modules;
    await setModules([...new Set([...oldModules, 'hotel'])]);
    const room = await rpc(admin).hotel.rooms.create({ name: 'Сезон-1', nightlyRate: 100000 });
    await rpc(admin).hotel.seasons.save({ name: 'Новый год', startsOn: '2027-01-01', endsOn: '2027-01-10', nightlyRate: 300000 });
    const stay = await rpc(admin).hotel.stays.create({
      roomId: room.id, guestName: 'Паспорт Гость', passport: 'AA1234567', arrivesOn: '2027-01-02', departsOn: '2027-01-04',
    });
    const plain = await rpc(admin).hotel.stays.create({
      roomId: room.id, guestName: 'Обычная ночь', arrivesOn: '2027-02-01', departsOn: '2027-02-02',
    });
    const board = await rpc(admin).hotel.board();
    const mine = board.rooms.flatMap((r) => r.stays);
    assert.equal(mine.find((s) => s.id === stay.id)?.amount, 600000);
    assert.equal(mine.find((s) => s.id === stay.id)?.passport, 'AA1234567');
    assert.equal(mine.find((s) => s.id === plain.id)?.amount, 100000);
  });

  test(910, 'гостиница: номера и сезонные цены заводят владелец и администратор, ресепшн (кассир) — нет', async () => {
    const oldModules: string[] = (await rpc(owner).auth.me()).modules;
    await setModules([...new Set([...oldModules, 'hotel'])]);
    try {
      const season = { name: 'Праздники', startsOn: '2027-03-20', endsOn: '2027-03-25', nightlyRate: 400000 };
      assert.equal((await asApi(rpc().hotel.rooms.create({ name: 'Права-К', nightlyRate: 100000 }))).status, 403, 'кассир не меняет номера и цены');
      assert.equal((await asApi(rpc().hotel.seasons.save(season))).status, 403);
      // Владелец, который сам открыл гостиницу, настраивает её без администратора
      const room = await rpc(owner).hotel.rooms.create({ name: 'Права-В', nightlyRate: 100000 });
      await rpc(owner).hotel.seasons.save(season);
      await rpc(admin).hotel.rooms.create({ name: 'Права-А', nightlyRate: 100000 });
      // Работа ресепшна у кассира осталась: бронь в новом номере
      const board = await rpc().hotel.board();
      await rpc().hotel.stays.create({ roomId: room.id, guestName: 'Проверка прав', arrivesOn: board.today, departsOn: new Date(Date.parse(`${board.today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) });
    } finally {
      await setModules(oldModules);
    }
  });
}
