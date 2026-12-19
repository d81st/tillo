// Сверка гостиницы (учебник, глава 17): те же экраны до и после переезда в modules/hotel и перевода на серверные функции.
// Только просмотр и окна без записи: номера с бронями и проживающим, шахматка, сезоны, окно выезда (счёт за ночи),
// мини-бар номера, телефон. Модуль «Гостиница» и проживающего сегодня сценарий заводит сам (PARITY_DB — суперпользователь
// тестовой базы): после тестов в номерах только брони, окна выезда и мини-бара на экране не было бы.
import pg from 'pg';

const DB = process.env.PARITY_DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';

async function prepare() {
  const db = new pg.Client({ connectionString: DB });
  await db.connect();
  await db.query(`UPDATE business_settings SET modules = array_append(modules, 'hotel') WHERE business_id = 1 AND NOT 'hotel' = ANY(modules)`);
  const inHouse = (await db.query(`SELECT count(*)::int AS n FROM hotel_stays WHERE business_id = 1 AND status = 'in_house'`)).rows[0].n;
  if (!inHouse) {
    // Свободный на эти даты номер: без броней, пересекающих «вчера — послезавтра»
    const room = (
      await db.query(
        `SELECT r.id, r.nightly_rate, r.weekend_rate FROM hotel_rooms r WHERE r.business_id = 1 AND r.is_active
           AND NOT EXISTS (SELECT 1 FROM hotel_stays s WHERE s.room_id = r.id AND s.status IN ('booked', 'in_house')
                           AND s.arrives_on < current_date + 2 AND s.departs_on > current_date - 1)
         ORDER BY r.sort_order, r.id LIMIT 1`,
      )
    ).rows[0];
    await db.query(
      `INSERT INTO hotel_stays (business_id, room_id, guest_name, phone, arrives_on, departs_on, nightly_rate, weekend_rate, status, prepaid, checked_in_at, passport)
       VALUES (1, $1, 'Гость сверки', '+998901234567', current_date - 1, current_date + 2, $2, $3, 'in_house', 100000, now() - interval '1 day', 'AB1234567')`,
      [room.id, room.nightly_rate, room.weekend_rate],
    );
    await db.query(`UPDATE hotel_rooms SET status = 'occupied' WHERE id = $1`, [room.id]);
  }
  await db.end();
}

export default async function hotel({ side, open, shot, settle, errors }) {
  await prepare();
  {
    const { ctx, page, base, errors: e } = await open(side, { user: 'adm' });
    const sheet = async (button, name) => {
      await page.getByRole('button', button).first().click();
      await page.getByRole('dialog').waitFor();
      await settle(page, 1500);
      await shot(page, side, name);
      await page.keyboard.press('Escape');
      await page.getByRole('dialog').waitFor({ state: 'detached' });
    };
    await page.goto(`${base}/hotel`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'h1-rooms');
    await sheet({ name: 'Выезд', exact: true }, 'h2-checkout');
    await sheet({ name: 'Мини-бар', exact: true }, 'h3-minibar');
    await sheet({ name: 'Сезоны', exact: true }, 'h4-seasons');
    await page.getByRole('button', { name: 'Шахматка', exact: true }).first().click();
    await settle(page, 1500);
    await shot(page, side, 'h5-chessboard');
    errors[`${side}-desk`] = e;
    await ctx.close();
  }
  {
    const { ctx, page, base, errors: e } = await open(side, { width: 390, height: 844, mobile: true, user: 'adm' });
    await page.goto(`${base}/hotel`);
    await page.waitForSelector('main');
    await settle(page, 2500);
    await shot(page, side, 'm1-rooms');
    errors[`${side}-phone`] = e;
    await ctx.close();
  }
}
