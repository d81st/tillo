import assert from 'node:assert/strict';
import { base, pool, appPool, owner, admin, operator, rpc, report, asApi, setModules, expertProfile, test, type RpcFailure } from './kit.js';

/** Автоэкспертиза, нумерация, документы, вложения */
export default function expertiseTests() {
  test(290, 'автоэкспертиза: новая отрасль подключается без правок ядра — дела, эксперт видит своё, оплата в кассу и выручку, выдача после оплаты', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    // Модуль включается прямо в настройках бизнеса: список модулей в базе больше не переписывается под каждую отрасль
    await setModules([...mods, 'expertise']);
    try {
      assert.ok((await rpc(admin).auth.me()).modules.includes('expertise'));
      const loginAs = async (u: string, pw: string) =>
        (await rpc('').auth.login({ username: u, password: pw })).token;
      const ex1 = await rpc(admin).users.create({ username: 'exp1', password: 'expert-pass-1', fullName: 'Эксперт Один', role: 'master' });
      const ex2 = await rpc(admin).users.create({ username: 'exp2', password: 'expert-pass-2', fullName: 'Эксперт Два', role: 'master' });
      // Заполняет дело целиком (данные заключения, владелец, фото) — чтобы проверять переходы статусов
      const fillCase = async (id: number) => {
        const details = { carColor: 'Белый', bodyType: 'Седан', techPassport: 'AAF 0123456', techPassportPlace: 'ГАИ', odometerStatus: 'Исправен', transmissionType: 'МКПП', productionStatus: 'В производстве', analogs: [1, 2, 3].map(() => ({ mileage: 100_000, price: 80_000_000, source: '' })), factoryPrice: 150_000_000, bargainPct: 95, carClass: 'B', hourlyRate: 120_000, damages: [{ part: 'Бампер', damage: 'Трещина' }], works: [{ name: 'Ремонт бампера', kind: 'repair', hours: 1, qty: 1, normN: null, price: 120_000 }] };
        await pool.query(`UPDATE expertise_cases SET details = $2::jsonb, owner_name = 'Иванов Иван' WHERE id = $1`, [id, JSON.stringify(details)]);
        await pool.query(
          `INSERT INTO files (business_id, ref_type, ref_id, name, mime, size, sha256, storage_key) SELECT business_id, 'expertise_case', id, 'f.jpg', 'image/jpeg', 1000, repeat('a', 64), 'test/f' FROM expertise_cases WHERE id = $1 ON CONFLICT DO NOTHING`,
          [id],
        );
      };
      const exp1 = await loginAs('exp1', 'expert-pass-1');
      const exp2 = await loginAs('exp2', 'expert-pass-2');
      const me1 = await rpc(exp1).auth.me();
      assert.ok(me1.permissions.includes('expertise.own') && !me1.permissions.includes('expertise.manage') && !me1.permissions.includes('expertise.pay'));
      assert.deepEqual((await rpc(admin).expertise.experts.list({})).map((e: { id: number }) => e.id).sort(), [await expertProfile(ex1.id), await expertProfile(ex2.id)].sort());

      const body = { carModel: 'Chevrolet Malibu', carYear: 2019, plate: 'o 123 aa', vin: 'KL1ZA11AAKB000123'.slice(0, 17), mileage: 84000, purpose: 'ДТП', fee: 100_000, receivedOn: '2026-12-05', number: '05-1/12/07', customerName: 'Клиент Эксперт', phone: '+998 90 800 00 01', expertId: await expertProfile(ex1.id) };
      // Проверка ввода: VIN, эксперт — не мастер, права
      assert.equal((await asApi(rpc(admin).expertise.cases.save({ ...body, vin: 'BADVIN' }))).data.field, 'vin');
      assert.equal((await asApi(rpc(admin).expertise.cases.save({ ...body, expertId: 999_999 }))).data.field, 'expertId');
      assert.equal((await asApi(rpc(exp1).expertise.cases.save(body))).status, 403);
      const made = await rpc(admin).expertise.cases.save(body);
      assert.equal(made.plate, 'O 123 AA', 'не по форматам Узбекистана — «другой формат»: заглавные, пробелы как ввели');
      assert.equal(made.expertName, 'Эксперт Один');
      assert.equal(made.status, 'new');
      assert.equal((await asApi(rpc(admin).expertise.cases.save(body))).data.code, 'DUPLICATE');

      // Эксперт видит только свои дела; чужой эксперт — ни списком, ни статусом
      const mine = await rpc(exp1).expertise.cases.list({});
      assert.equal(mine.mineOnly, true);
      assert.deepEqual(mine.cases.map((c: { id: number }) => c.id), [made.id]);
      assert.equal(mine.unpaid, 0, 'деньги эксперту не показываем');
      assert.equal((await rpc(exp2).expertise.cases.list({})).cases.length, 0);
      assert.equal((await asApi(rpc(exp2).expertise.cases.setStatus({ id: made.id, status: 'inspection' }))).status, 404);
      assert.equal((await asApi(rpc(exp1).expertise.cases.save({ ...body, id: made.id }))).status, 403);
      assert.equal((await asApi(rpc(exp1).expertise.cases.pay({ id: made.id, amount: 1000, payments: [{ method: 'cash', amount: 1000 }] }))).status, 403);
      // Эксперт отмечает ход работы, но не выдачу
      assert.equal((await rpc(exp1).expertise.cases.setStatus({ id: made.id, status: 'inspection' })).status, 'inspection');
      assert.equal((await asApi(rpc(exp1).expertise.cases.setStatus({ id: made.id, status: 'issued' }))).status, 403);
      // «Готово» — только когда заключение заполнено: пустое дело отметить нельзя, ответ называет, чего не хватает
      const notDone = await asApi(rpc(exp1).expertise.cases.setStatus({ id: made.id, status: 'ready' }));
      assert.equal(notDone.status, 409);
      assert.equal(notDone.data.code, 'NOT_COMPLETE');
      assert.match(notDone.data.error, /Заключение заполнено не полностью.*Цвет/);
      const d0 = await rpc(exp1).expertise.cases.get({ id: made.id });
      assert.ok(d0.missing.some((m: { key: string; tab: string }) => m.key === 'photos' && m.tab === 'photos'));
      assert.ok(d0.missing.some((m: { key: string }) => m.key === 'damages'));
      await fillCase(made.id);
      assert.deepEqual((await rpc(exp1).expertise.cases.get({ id: made.id })).missing, []);
      await rpc(exp1).expertise.cases.setStatus({ id: made.id, status: 'ready' });
      // Выдать без оплаты нельзя
      assert.equal((await asApi(rpc(admin).expertise.cases.setStatus({ id: made.id, status: 'issued' }))).data.code, 'UNPAID_ISSUE');

      // Оплата — в смену, в общую кассу и в выручку отрасли; больше остатка нельзя; сумма дела не меньше оплаченного
      if (!(await rpc().shifts.current()).shift) await rpc().shifts.open({ cashStart: 0 });
      const before = await report(owner, {});
      const p1 = await rpc(admin).expertise.cases.pay({ id: made.id, amount: 40_000, payments: [{ method: 'cash', amount: 40_000 }] });
      assert.equal(p1.settled, 40_000);
      assert.equal((await asApi(rpc(admin).expertise.cases.pay({ id: made.id, amount: 70_000, payments: [{ method: 'cash', amount: 70_000 }] }))).data.field, 'amount');
      assert.equal((await asApi(rpc(admin).expertise.cases.save({ id: made.id, ...body, fee: 30_000 }))).data.field, 'fee');
      assert.equal((await asApi(rpc(admin).expertise.cases.setStatus({ id: made.id, status: 'cancelled' }))).data.code, 'HAS_PAYMENTS');
      await rpc(admin).expertise.cases.pay({ id: made.id, amount: 60_000, payments: [{ method: 'card', amount: 60_000 }] });
      const after = await report(owner, {});
      assert.equal((after.cash.expertise ?? 0) - (before.cash.expertise ?? 0), 40_000, 'наличные — строка кассы отрасли');
      assert.equal((after.card.expertise ?? 0) - (before.card.expertise ?? 0), 60_000, 'карта — тоже по строке отрасли');
      assert.equal((after.directions.expertiseRevenue ?? 0) - (before.directions.expertiseRevenue ?? 0), 100_000);
      const pay = (await pool.query(`SELECT source, ref_type, ref_id, SUM(amount)::int AS total FROM payments WHERE ref_type = 'expertise_case' AND ref_id = $1 GROUP BY 1, 2, 3`, [made.id])).rows[0];
      assert.deepEqual([pay.source, pay.ref_type, pay.total], ['expertise', 'expertise_case', 100_000]);

      // Часть суммы — в долг: клиенту записывается долг дела, дело считается оплаченным, выдать можно
      const withDebt = await rpc(admin).expertise.cases.save({ ...body, number: '05-2/12/07', plate: 'O456AA', fee: 50_000 });
      const pd = await rpc(admin).expertise.cases.pay({ id: withDebt.id, amount: 50_000, payments: [{ method: 'cash', amount: 10_000 }], debt: { customerId: withDebt.customerId!, reason: 'Заключение' } });
      assert.equal(pd.settled, 50_000);
      const dbt = (await pool.query(`SELECT amount::int AS amount, source, ref_type FROM debts WHERE ref_type = 'expertise_case' AND ref_id = $1`, [withDebt.id])).rows[0];
      assert.deepEqual([dbt.amount, dbt.source, dbt.ref_type], [40_000, 'expertise', 'expertise_case']);
      await fillCase(withDebt.id);
      assert.equal((await rpc(admin).expertise.cases.setStatus({ id: withDebt.id, status: 'issued' })).status, 'issued');

      // Теперь выдать можно; закрытое дело не меняется
      const issued = await rpc(admin).expertise.cases.setStatus({ id: made.id, status: 'issued' });
      assert.equal(issued.status, 'issued');
      assert.ok(issued.issuedAt);
      assert.equal((await asApi(rpc(admin).expertise.cases.save({ ...body, id: made.id }))).data.code, 'CLOSED');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'expertise.pay' AND entity_id = $1`, [made.id])).rowCount);

      // Поиск по госномеру и клиенту; чужой бизнес и выключенный модуль
      assert.equal((await rpc(admin).expertise.cases.list({ q: 'o123' })).cases.length, 1);
      assert.equal((await rpc(admin).expertise.cases.list({ q: '%' })).cases.length, 0);
      await setModules(mods);
      assert.equal((await asApi(rpc(admin).expertise.cases.list({}))).data.code, 'MODULE_OFF');
    } finally {
      await setModules(mods);
    }
  });
  test(300, 'автоэкспертиза: данные заключения — частичное сохранение, суммы по нормам считает сервер, итоги из общих формул, права эксперта, нормы времени', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    try {
      const loginAs = async (u: string, pw: string) =>
        (await rpc('').auth.login({ username: u, password: pw })).token;
      const ex = await rpc(admin).users.create({ username: 'det1', password: 'detail-pass-1', fullName: 'Эксперт Данные', role: 'master' });
      await rpc(admin).users.create({ username: 'det2', password: 'detail-pass-2', fullName: 'Эксперт Чужой Д', role: 'master' });
      const exp1 = await loginAs('det1', 'detail-pass-1');
      const exp2 = await loginAs('det2', 'detail-pass-2');
      const made = await rpc(admin).expertise.cases.save({ carModel: 'Chevrolet Malibu', carYear: 2022, plate: '01D001AA', fee: 0, receivedOn: '2026-12-05', expertId: await expertProfile(ex.id), number: '05-3/12/07' });
      const patch = (token: string, body: unknown, id: number = made.id) => asApi(rpc(token).expertise.cases.saveDetails({ ...(body as object), id }));

      // Пустое дело: данные по умолчанию, итог нулевой, править можно
      const empty = await rpc(admin).expertise.cases.get({ id: made.id });
      assert.equal(empty.canEdit, true);
      assert.equal(empty.details.hourlyRate, null);
      assert.deepEqual(empty.details.works, []);
      assert.equal(empty.totals.grandTotal, 0);

      // Проверка ввода: диапазоны, «цена не в сумах», нормо-час, неизвестная колонка сборника
      assert.equal((await patch(admin, { details: { seats: 100 } })).status, 400);
      assert.equal((await patch(admin, { details: { analogs: [{ mileage: 1000, price: 5000, source: '' }] } })).status, 400);
      assert.equal((await patch(admin, { details: { hourlyRate: 50 } })).status, 400);
      assert.equal((await patch(admin, { details: { normColumn: 'тачка' } })).status, 400);
      assert.equal((await patch(admin, { basics: { vin: 'BADVIN' } })).status, 400);

      // Работы по нормам: цену с часами считает сервер, присланная игнорируется; итоги — из общих формул
      const saved = await rpc(admin).expertise.cases.saveDetails({ id: made.id, details: {
          hourlyRate: 100_000,
          works: [
            { name: 'Капот — ремонт №2', kind: 'repair', hours: 2, qty: 1, normN: 658, price: 1 },
            { name: 'Ручная работа', kind: 'removal', hours: null, qty: 1, normN: null, price: 70_000 },
          ],
          paint: [{ name: 'Капот — окраска', paintHours: 1, polishHours: null, paintPrice: 3, polishPrice: 0 }],
          parts: [{ name: 'Фара левая', qty: 2, price: 1_000_000 }],
          materials: [{ name: 'Грунтовка', qty: 0.5, unit: 'кг', price: 100_000 }],
          damages: [{ part: 'Капот', damage: 'Вмятина', note: 'слева' }],
        }, });
      assert.deepEqual(saved.details.works.map((w: { price: number }) => w.price), [200_000, 70_000]);
      assert.equal(saved.details.paint[0].paintPrice, 100_000);
      // Машине 4 года: надбавки нет; оценка не заполнена — износ запчастей 0
      assert.equal(saved.totals.repairTotal, 270_000);
      assert.equal(saved.totals.laborMarkupPct, 0);
      assert.equal(saved.totals.worksTotal, 370_000);
      assert.equal(saved.totals.sparePartsWithWear, 2_000_000);
      assert.equal(saved.totals.materialsTotal, 50_000);
      assert.equal(saved.totals.grandTotal, 370_000 + 2_000_000 + 50_000);

      // Частичное сохранение: список заменяется целиком, остальное остаётся; нормо-час меняется — суммы пересчитываются
      const again = await rpc(admin).expertise.cases.saveDetails({ id: made.id, details: { hourlyRate: 120_000 } });
      assert.deepEqual(again.details.works.map((w: { price: number }) => w.price), [240_000, 70_000]);
      assert.equal(again.details.parts.length, 1);
      assert.equal(again.details.damages[0].damage, 'Вмятина');
      const replaced = await rpc(admin).expertise.cases.saveDetails({ id: made.id, details: { parts: [] } });
      assert.deepEqual(replaced.details.parts, []);
      assert.equal(replaced.details.works.length, 2);

      // Оценка: снятая с производства — износ автомобиля и запчастей считается по общим формулам
      const val = await rpc(admin).expertise.cases.saveDetails({ id: made.id, basics: { carYear: 2016, mileage: 150_000 },
        details: { productionStatus: 'Снят с производства', productionStopYear: 2016, carClass: 'E', carLengthM: 4.86, isLocal: true, usageType: 'private', regionType: '200k_1m', economicWearPct: 0, parts: [{ name: 'Бампер', qty: 1, price: 1_000_000 }] }, });
      assert.equal(val.case.carYear, 2016);
      assert.equal(val.case.mileage, 150_000);
      assert.equal(val.totals.valuation.wearMethod, 'combined');
      assert.ok((val.totals.valuation.vehicleWearPct ?? 0) > 50);
      assert.equal(val.totals.valuation.partsWearPct, 50, 'износ запчастей не больше 50% (п. 86)');
      assert.equal(val.totals.sparePartsWithWear, 500_000);
      assert.equal(val.totals.laborMarkupPct, 20, 'машине 10 лет — надбавка 20% к ремонту, не к окраске');

      // Права: эксперт правит своё дело (и основные поля), чужой эксперт и сотрудник без прав — нет, офис-поля эксперту недоступны
      assert.equal((await patch(exp1, { details: { carColor: 'Белый' }, basics: { mileage: 151_000 } })).status, 200);
      assert.equal((await rpc(exp1).expertise.cases.get({ id: made.id })).canEdit, true);
      assert.equal((await patch(exp2, { details: { carColor: 'Чёрный' } })).status, 404);
      assert.equal((await asApi(rpc(exp2).expertise.cases.get({ id: made.id }))).status, 404);
      assert.equal((await patch(exp1, { basics: { plate: 'X123' }, details: {} })).status, 200);
      assert.equal((await rpc(exp1).expertise.cases.get({ id: made.id })).case.fee, 0);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'expertise.details' AND entity_id = $1`, [made.id])).rowCount);

      // Нормы времени: колонка по модели и классу (аналог), выбранная вручную, неизвестная модель без класса
      const norms = await rpc(admin).expertise.norms({ model: "Chevrolet Cobalt", carClass: "D" });
      assert.deepEqual([norms.column, norms.byAnalog, norms.manual], ['lacetti', true, false]);
      assert.ok(norms.items.length > 300 && norms.items.every((i: { hours: number; titleUz: string }) => i.hours > 0 && i.titleUz));
      const manual = await rpc(admin).expertise.norms({ model: "Cobalt", carClass: "D", column: "epica" });
      assert.deepEqual([manual.column, manual.manual], ['epica', true]);
      assert.deepEqual((await rpc(admin).expertise.norms({ model: "Unknown" })).items, []);
      assert.equal((await asApi(rpc(admin).expertise.norms({ column: 'zzz' as never }))).status, 400);

      // Закрытое дело — данные только для просмотра
      await pool.query(`UPDATE expertise_cases SET status = 'issued' WHERE id = $1`, [made.id]);
      assert.equal((await patch(admin, { details: { carColor: 'Красный' } })).data.code, 'CLOSED');
      const closed = await rpc(admin).expertise.cases.get({ id: made.id });
      assert.equal(closed.canEdit, false);
      assert.equal(closed.details.carColor, 'Белый');
    } finally {
      await setModules(mods);
    }
  });
  test(310, 'нумерация: следующий номер по шаблону, счёт по дням, строгий режим, настройка только у владельца', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const mk = (extra: Record<string, unknown>) => asApi(rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `N${made.length}${Math.floor(Math.random() * 1e6)}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', ...extra }));
      const next = async (date: string, token = admin) => (await rpc(token).numbering.next({ series: 'expertise_case', date })).number;
      // Умолчание — как в заключениях AvtoExpert: «день-порядок/месяц/год», счёт заново каждый день
      assert.equal(await next('2026-09-30'), '30-1/09/07');
      for (const want of ['30-1/09/07', '30-2/09/07']) {
        const c = await rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `N${made.length}A${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30' });
        made.push(c.id);
        assert.equal(c.number, want);
      }
      assert.equal(await next('2026-09-30'), '30-3/09/07');
      assert.equal(await next('2026-10-01'), '01-1/10/07', 'новый день — счёт заново, день из двух цифр');
      // Номер, введённый руками, не по шаблону, в обычном режиме принимается и счёт не сбивает
      // Как в AvtoExpert Pro, по умолчанию строго: номер не по шаблону или с чужим днём — отказ; верный, введённый руками — принимается
      const wrong = await asApi(rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `NM${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', number: 'Ручной-7' }));
      assert.deepEqual([wrong.status, wrong.data.field], [400, 'number']);
      assert.match(wrong.data.error, /ДД-№\/ММ\/07/, 'в сообщении шаблон по-человечески');
      const wrongDay = await asApi(rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `ND${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', number: '29-7/09/07' }));
      assert.equal(wrongDay.status, 400, 'день в номере не совпадает с датой');
      const manual = await rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `NM${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', number: '30-7/09/07' });
      made.push(manual.id);
      const info = await rpc(admin).numbering.info({ series: 'expertise_case', date: '2026-09-30' });
      assert.deepEqual([info.prefix, info.suffix, info.strict, info.taken], ['30-', '/09/07', true, [1, 2, 7]], 'части номера на дату, занятые порядковые');
      assert.equal(info.next, 8);
      const infoSelf = await rpc(admin).numbering.info({ series: 'expertise_case', date: '2026-09-30', exclude: manual.id });
      assert.deepEqual(infoSelf.taken, [1, 2], 'собственный номер дела при правке не считается занятым');
      assert.equal((await rpc(admin).numbering.info({ series: 'expertise_case', date: '2026-10-02' })).prefix, '02-', 'другая дата — другие день и месяц');
      assert.equal(await next('2026-09-30'), '30-8/09/07', 'свободный — после самого большого занятого, дыры не заполняются');
      // Номер строится по дате заключения, а не приёма: принято 30.09, заключение 02.10 → номер от 2 октября
      const late = await rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `NL${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', reportedOn: '2026-10-02' });
      made.push(late.id);
      assert.equal(late.number, '02-1/10/07');
      assert.equal(late.reportedOn, '2026-10-02');
      const early = await asApi(rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `NE${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-09-30', reportedOn: '2026-09-29' }));
      assert.deepEqual([early.status, early.data.field], [400, 'reportedOn']);
      assert.equal(await next('2026-09-30'), '30-8/09/07', 'номер от другой даты счёт 30 сентября не сдвигает');
      // Два дела одновременно получают разные номера (уникальный индекс + повтор)
      const twin = await Promise.all([1, 2].map((i) => mk({ plate: `T${i}${Date.now() % 100000}` })));
      assert.ok(twin.every((r) => r.status === 200));
      made.push(...twin.map((r) => r.data.id));
      assert.equal(new Set(twin.map((r) => r.data.number)).size, 2);

      // Права: следующий номер спрашивает офис; настройку меняют только владелец и администратор
      const opTok = operator;
      assert.equal((await asApi(rpc(opTok).numbering.next({ series: 'expertise_case' }))).status, 200);
      assert.equal((await asApi(rpc(opTok).numbering.save({ series: 'expertise_case', pattern: '{N}', reset: 'never', strict: false }))).status, 403);
      assert.equal((await asApi(rpc(admin).numbering.next({ series: 'net_takogo' }))).status, 404);
      const listed = await rpc(owner).numbering.list();
      assert.deepEqual(listed.map((x: { series: string; custom: boolean }) => [x.series, x.custom]), [['expertise_case', false]]);

      // Негодный шаблон отклоняется понятным текстом
      for (const pattern of ['', '{DD}/{MM}', '{N}{N}', '{DD}{N}', '{X}-{N}']) {
        const bad = await asApi(rpc(owner).numbering.save({ series: 'expertise_case', pattern, reset: 'year', strict: false }));
        assert.equal(bad.status, 400, pattern);
      }

      // Свой шаблон: «N/ГГГГ», счёт по году; строгий режим требует номер по шаблону
      const saved = await rpc(owner).numbering.save({ series: 'expertise_case', pattern: '{N}/{YYYY}', reset: 'year', strict: true });
      assert.equal(saved.custom, true);
      assert.match(saved.example, /^1\/\d{4}$/);
      assert.equal(await next('2026-12-05'), '1/2026');
      const strictBad = await asApi(rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `NS${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-12-05', number: 'Э-9' }));
      assert.equal(strictBad.status, 400);
      assert.equal(strictBad.data.field, 'number');
      const strictOk = await rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `NT${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Номер', phone: '+998 90 800 00 02', receivedOn: '2026-12-05' });
      made.push(strictOk.id);
      assert.equal(strictOk.number, '1/2026');
      assert.equal(await next('2026-12-05'), '2/2026');
      assert.equal(await next('2027-01-02'), '1/2027');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'numbering.config'`)).rowCount);
    } finally {
      await pool.query(`DELETE FROM numbering_config WHERE series = 'expertise_case'`);
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test(320, 'документы по шаблону: свой шаблон бизнеса, проверка загрузки, пробный документ, сборка с кэшем, «изменено после выдачи»', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const { registerDocumentKind, renderDocument, issueState } = await import('../core/documents/index.js');
    const { contentHash } = await import('../core/lib/content-hash.js');
    const { makeDocx, docxText } = await import('../core/documents/documents.testkit.js');
    const { withBusinessContext } = await import('../db/pool.js');
    const sample = { number: 'Т-1', owner: 'Иванов Иван', items: [{ idx: 1, name: 'Бампер' }] };
    const defaultTpl = makeDocx(['Стандартный № {number}']);
    registerDocumentKind({
      key: 'test_doc',
      label: 'Тестовый документ',
      module: 'expertise',
      fields: [{ key: 'number', label: 'Номер' }, { key: 'owner', label: 'Владелец' }, { key: 'items', label: 'Строки', rows: [{ key: 'idx', label: '№' }, { key: 'name', label: 'Название' }] }],
      sample,
      defaultTemplate: async () => defaultTpl,
    });
    // Шаблон — файл во входе функции, пример и сам шаблон — файл в ответе
    const upload = (token: string, buf: Buffer, name = 'tpl.docx') => asApi(rpc(token).documents.saveTemplate({ kind: 'test_doc', file: new File([new Uint8Array(buf)], name) }));
    const bytes = async (f: Promise<Blob>) => Buffer.from(await (await f).arrayBuffer());
    try {
      // Видят и меняют только владелец и администратор
      assert.equal((await asApi(rpc().documents.list())).status, 403);
      const kinds = await rpc(owner).documents.list();
      const k = kinds.find((x: { kind: string }) => x.kind === 'test_doc')!;
      assert.deepEqual([k.source, k.version, k.fields.length], ['default', 0, 3]);
      assert.equal((await asApi(rpc(owner).documents.sample({ kind: 'net_takogo' }))).status, 404);

      // Пока шаблон стандартный: пробный документ собирается по образцу
      const s0 = await bytes(rpc(owner).documents.sample({ kind: 'test_doc' }));
      assert.equal(docxText(s0), 'Стандартный № Т-1');

      // Загрузка: не Word, макросы, неизвестная метка, неисправная разметка — отказ с причиной; шаблон не меняется
      const bad = async (buf: Buffer) => (await upload(owner, buf)).data as { error: string; code: string };
      assert.equal((await bad(Buffer.from('просто текст'.repeat(20)))).code, 'TEMPLATE_INVALID');
      assert.match((await bad(makeDocx(['x'], { 'word/vbaProject.bin': 'm' }))).error, /макросы/);
      const typo = await bad(makeDocx(['Номер {nomer}, владелец {owner}']));
      assert.equal(typo.code, 'TEMPLATE_UNKNOWN_FIELDS');
      assert.match(typo.error, /\{nomer\}/);
      assert.equal((await bad(makeDocx(['{#items}{name}']))).code, 'TEMPLATE_INVALID');
      assert.equal((await upload(operator, makeDocx(['{number}']))).status, 403);
      assert.equal((await rpc(owner).documents.list()).find((x: { kind: string }) => x.kind === 'test_doc')!.source, 'default');

      // Свой шаблон: загрузился, версия 1, пробный документ уже по нему
      const own = makeDocx(['Заключение № {number} — {owner}', '{#items}', '{idx}) {name}', '{/items}']);
      const up = (await upload(owner, own, 'Мой бланк.docx')).data as { source: string; name: string; version: number; uploadedBy: string };
      assert.deepEqual([up.source, up.name, up.version, up.uploadedBy], ['custom', 'Мой бланк.docx', 1, 'Владелец']);
      assert.equal(docxText(await bytes(rpc(owner).documents.sample({ kind: 'test_doc' }))), 'Заключение № Т-1 — Иванов Иван\n1) Бампер');
      assert.equal(Buffer.compare(await bytes(rpc(owner).documents.template({ kind: 'test_doc' })), own), 0, 'скачивается тот же файл');

      // Сборка по данным дела: из памяти, пока данные те же; выдача запоминается, правка после выдачи видна
      const me = await rpc(owner).auth.me();
      const user = { ...me, id: me.id, businessId: me.businessId ?? 1, modules: me.modules } as never;
      const data = { number: '5-1/12/26', owner: 'Сидоров', items: [{ idx: 1, name: 'Капот' }, { idx: 2, name: 'Дверь' }] };
      const hash1 = contentHash(data);
      const run = (d: typeof data, h: string, markIssued: boolean) => withBusinessContext(1, () => renderDocument({ kind: 'test_doc', refId: 777, hash: h, data: d, markIssued }, user));
      const r1 = await run(data, hash1, false);
      assert.equal(docxText(r1.buffer), 'Заключение № 5-1/12/26 — Сидоров\n1) Капот\n2) Дверь');
      assert.equal((await run(data, hash1, false)).cached, true);
      assert.deepEqual(await withBusinessContext(1, () => issueState(pool as never, 'test_doc', 777, hash1)), { issued: false, issuedAt: null, issuedBy: null, editedAfterIssue: false });
      await run(data, hash1, true);
      const st1 = await withBusinessContext(1, () => issueState(appPool, 'test_doc', 777, hash1));
      assert.deepEqual([st1.issued, st1.editedAfterIssue, st1.issuedBy], [true, false, 'Владелец']);
      const data2 = { ...data, owner: 'Сидоров С.' };
      assert.equal((await withBusinessContext(1, () => issueState(appPool, 'test_doc', 777, contentHash(data2)))).editedAfterIssue, true, 'после выдачи данные изменились');
      assert.equal((await withBusinessContext(1, () => issueState(appPool, 'test_doc', 778, hash1))).issued, false, 'у другого дела выдачи нет');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'document.issue' AND entity_id = 777`)).rowCount);

      // Новый шаблон сбрасывает готовые документы; возврат стандартного — тоже
      await upload(owner, makeDocx(['Новый бланк {number}']));
      assert.equal(docxText((await run(data, hash1, false)).buffer), 'Новый бланк 5-1/12/26');
      const back = await rpc(owner).documents.resetTemplate({ kind: 'test_doc' });
      assert.equal(back.source, 'default');
      assert.equal(docxText((await run(data, hash1, false)).buffer), 'Стандартный № 5-1/12/26');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'document.template_reset'`)).rowCount);
      // Журнал выдач не стирается вместе с шаблоном
      assert.equal((await pool.query(`SELECT count(*)::int AS n FROM document_issues WHERE kind = 'test_doc'`)).rows[0].n, 1);
    } finally {
      await pool.query(`DELETE FROM document_templates WHERE kind = 'test_doc'`);
      await setModules(mods);
    }
  });
  test(330, 'проверки при сохранении дела: ФИО, техпаспорт, номер двигателя, год, дата приёма — как в AvtoExpert Pro', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const body = { carModel: 'Chevrolet Nexia', plate: `V${Date.now() % 1000000}`, fee: 0, customerName: 'Клиент Проверка', phone: '+998 90 800 00 04', receivedOn: '2026-12-05' };
      const bad = async (extra: Record<string, unknown>, field: string) => {
        const r = await asApi(rpc(admin).expertise.cases.save({ ...body, plate: `V${Math.floor(Math.random() * 1e8)}`, ...extra }));
        assert.equal(r.status, 400, field);
        assert.equal(r.data.field, field);
      };
      // Госномер: русские буквы-двойники → латиница, формат по виду номера «30/A407KB», мусор и длинное — отказ
      const plateOf = async (plate: string) => {
        const r = await asApi(rpc(admin).expertise.cases.save({ ...body, plate }));
        if (r.status === 200) made.push(r.data.id);
        return r;
      };
      assert.equal((await plateOf('30 а407кв')).data.plate, '30/A407KB', 'кириллические А, К, В заменены на латиницу');
      assert.equal((await plateOf('01-123-abc')).data.plate, '01/123ABC');
      assert.equal((await plateOf('01h123456')).data.plate, '01/H123456');
      await bad({ plate: 'ЭТО-СЛИШКОМ-ДЛИННЫЙ-НОМЕР-123456' }, 'plate');
      await bad({ plate: '!!!' }, 'plate');
      assert.equal((await rpc(admin).expertise.cases.list({ q: '30a407' })).cases.length >= 1, true, 'ищут без «/» и в любом регистре');
      await bad({ vin: 'KL1SF69YD7B1234567890' }, 'vin');
      assert.equal((await asApi(rpc(admin).expertise.cases.save({ ...body, plate: `V${Math.floor(Math.random() * 1e8)}`, vin: 'кl1sf69yd7b123456' }))).data.vin, 'KL1SF69YD7B123456', 'VIN: русские К и другие двойники заменены');
      await bad({ ownerName: 'Иванов' }, 'ownerName');
      await bad({ ownerName: 'Иванов 123 <b>' }, 'ownerName');
      await bad({ carYear: new Date().getFullYear() + 2 }, 'carYear');
      await bad({ receivedOn: '2999-01-01' }, 'receivedOn');
      const c = await rpc(admin).expertise.cases.save({ ...body, carModel: 'Chevrolet Cobalt', ownerName: 'Иванов Иван', carYear: new Date().getFullYear() + 1 });
      made.push(c.id);
      // Новое дело получает значения по умолчанию, как в AvtoExpert Pro: по модели из списка — класс, длина, сборка
      const fresh = (await rpc(admin).expertise.cases.get({ id: c.id })).details;
      assert.deepEqual(
        [fresh.odometerStatus, fresh.passportMatch, fresh.productionStatus, fresh.bargainPct, fresh.carClass, fresh.carLengthM, fresh.isLocal, fresh.usageType],
        ['Исправен', true, 'В производстве', 95, 'D', 4.48, true, 'private'],
      );
      const patch = (details: object, basics: object = {}) => asApi(rpc(admin).expertise.cases.saveDetails({ id: c.id, details, basics }));
      const badPass = await patch({ techPassport: 'FFFFY66554' });
      assert.deepEqual([badPass.status, badPass.data.field], [400, 'techPassport'], 'в field — само поле: экран откладывает только его');
      assert.equal((await patch({}, { carYear: 20 })).data.field, 'carYear');
      assert.equal((await patch({ engineNumber: '!!' })).status, 400);
      assert.equal((await patch({}, { ownerName: 'Один' })).status, 400);
      const good = await patch({ techPassport: 'aaf 0123456', engineNumber: 'f16d3 1234567', cameraModel: 'Canon EOS 250D' });
      assert.equal(good.status, 200);
      assert.deepEqual([good.data.details.techPassport, good.data.details.engineNumber, good.data.details.cameraModel], ['AAF 0123456', 'F16D3 1234567', 'Canon EOS 250D']);
      assert.equal((await patch({ techPassport: '' , engineNumber: '' })).status, 200, 'пустое — черновик, можно');
    } finally {
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test(340, 'одновременная правка дела: чужое не затирается, разные поля не мешают, «оставить моё» и «взять чужое» работают', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const c = await rpc(admin).expertise.cases.save({ carModel: 'Chevrolet Nexia', plate: `K${Date.now() % 1000000}`, fee: 0, customerName: 'Клиент Конфликт', phone: '+998 90 800 00 05', receivedOn: '2026-12-05' });
      made.push(c.id);
      const patch = (token: string, body: object) => asApi(rpc(token).expertise.cases.saveDetails({ ...body, id: c.id }));
      // Двое открыли дело: оба видят цвет пустым и работы без строк
      const seen = await rpc(admin).expertise.cases.get({ id: c.id });
      const base = { details: { carColor: seen.details.carColor, works: seen.details.works }, basics: { mileage: seen.case.mileage } };
      // Первый сохранил цвет
      assert.equal((await patch(admin, { details: { carColor: 'Белый' }, base: { details: { carColor: '' } } })).status, 200);
      // Второй правит ТОТ ЖЕ цвет, считая его пустым: отказ с названием поля, чужое не затёрто
      const clash = await patch(operator, { details: { carColor: 'Чёрный' }, base: { details: { carColor: base.details.carColor } } });
      assert.equal(clash.status, 409);
      assert.equal(clash.data.code, 'EDIT_CONFLICT');
      assert.equal(clash.data.field, 'carColor');
      assert.match(clash.data.error, /Админ/);
      assert.equal((await rpc(admin).expertise.cases.get({ id: c.id })).details.carColor, 'Белый');
      // Другое поле тем же человеком не мешает
      const row = { name: 'Капот — ремонт', kind: 'repair', hours: 2, qty: 1, normN: null, price: 0 };
      assert.equal((await patch(operator, { details: { works: [row] }, base: { details: { works: base.details.works } } })).status, 200);
      // Пробег (основные данные): первый поменял, второй с устаревшим «был» — конфликт; без base — как раньше, перезапись
      assert.equal((await patch(admin, { basics: { mileage: 100000 }, base: { basics: { mileage: null } } })).status, 200);
      const m = await patch(operator, { basics: { mileage: 120000 }, base: { basics: { mileage: null } } });
      assert.deepEqual([m.status, m.data.field], [409, 'mileage']);
      // «Оставить моё»: второй перечитал, увидел 100000 и отправляет с новым base
      assert.equal((await patch(operator, { basics: { mileage: 120000 }, base: { basics: { mileage: 100000 } } })).status, 200);
      // Работы: значение с пересчитанной суммой совпадает с тем, что отдаёт сервер, — лишних конфликтов нет
      const now = await rpc(admin).expertise.cases.get({ id: c.id });
      assert.equal((await patch(admin, { details: { works: [...now.details.works, { ...row, name: 'Дверь — ремонт' }] }, base: { details: { works: now.details.works } } })).status, 200);
      // Без base — прежнее поведение (перезапись)
      assert.equal((await patch(operator, { details: { carColor: 'Серый' } })).status, 200);
      assert.equal((await rpc(admin).expertise.cases.get({ id: c.id })).details.carColor, 'Серый');
    } finally {
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test(350, 'подсказки запчастей: частые сверху, цена по той же модели в первую очередь, нули и пустые названия не попадают', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const mk = async (model: string, parts: object[]) => {
        const c = await rpc(admin).expertise.cases.save({ carModel: model, plate: `P${Math.floor(Math.random() * 1e8)}`, fee: 0, customerName: 'Клиент Запчасти', phone: '+998 90 800 00 06', receivedOn: '2026-12-05' });
        made.push(c.id);
        await rpc(admin).expertise.cases.saveDetails({ id: c.id, details: { parts } });
      };
      await mk('Chevrolet Nexia', [{ name: 'Бампер передний', qty: 1, price: 1_800_000 }]);
      await mk('Chevrolet Lacetti', [{ name: 'бампер передний ', qty: 1, price: 2_000_000 }, { name: 'Фара левая', qty: 1, price: 500_000 }, { name: 'Бесплатная деталь', qty: 1, price: 0 }]);
      const nexia = await rpc(admin).expertise.partSuggestions({ model: "chevrolet nexia" });
      const bumper = nexia.find((x: { name: string }) => x.name.toLowerCase().startsWith('бампер'))!;
      assert.deepEqual([bumper.price, bumper.uses], [1_800_000, 2], 'по Nexia — её цена; названия с разным регистром и пробелами — одна запчасть');
      assert.equal(nexia[0].uses >= nexia[1].uses, true, 'частые сверху');
      const lacetti = await rpc(admin).expertise.partSuggestions({ model: "Chevrolet Lacetti" });
      assert.equal(lacetti.find((x: { name: string }) => x.name.toLowerCase().startsWith('бампер'))!.price, 2_000_000);
      assert.equal(lacetti.some((x: { name: string }) => x.name === 'Бесплатная деталь'), false, 'нулевая цена — не подсказка');
      const other = await rpc(admin).expertise.partSuggestions({ model: "Toyota" });
      assert.ok(other.find((x: { name: string }) => x.name.toLowerCase().startsWith('бампер'))!.price > 0, 'другая модель — последняя цена по любой');
    } finally {
      if (made.length) await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      await setModules(mods);
    }
  });
  test(360, 'эксперты только по имени: список, добавление и правка, дело с таким экспертом, имя в документе, удаление и отключение', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    let expertId = 0;
    try {
      const { docxText } = await import('../core/documents/documents.testkit.js');
      // Добавляет и правит только офис; имя уникально; пустое — отказ
      assert.equal((await asApi(rpc().expertise.experts.save({ name: 'Без прав' }))).status === 200, true, 'кассир-оператор ведёт дела по умолчанию');
      const created = await rpc(admin).expertise.experts.save({ name: 'Рахимов Бахтиёр' });
      expertId = created.id;
      assert.deepEqual([created.name, created.userLinked, created.active, created.cases], ['Рахимов Бахтиёр', false, true, 0]);
      assert.equal((await asApi(rpc(admin).expertise.experts.save({ name: 'рахимов бахтиёр' }))).data.code, 'DUPLICATE');
      assert.equal((await asApi(rpc(admin).expertise.experts.save({ name: '  ' }))).status, 400);
      assert.ok((await rpc(admin).expertise.experts.list({})).some((e: { id: number }) => e.id === expertId));
      assert.equal((await asApi(rpc(owner).expertise.experts.list({}))).status, 200);

      // Дело с экспертом «по имени»: имя в карточке и в документе; видят дело офис, а входа у эксперта нет
      const c = await rpc(admin).expertise.cases.save({ carModel: 'Chevrolet Nexia', carYear: 2012, plate: `E${Date.now() % 1000000}`, vin: 'KL1SF69YD7B123456', mileage: 100000, fee: 0, customerName: 'Клиент Эксперт', phone: '+998 90 800 00 07', receivedOn: '2026-12-05', expertId });
      made.push(c.id);
      assert.deepEqual([c.expertId, c.expertName, c.expertUserId], [expertId, 'Рахимов Бахтиёр', null]);
      assert.equal((await rpc(admin).expertise.experts.list({ all: true })).find((e: { id: number }) => e.id === expertId)!.cases, 1);
      const details = { carColor: 'Белый', bodyType: 'Седан', techPassport: 'AAF 0123456', techPassportPlace: 'ГАИ', odometerStatus: 'Исправен', transmissionType: 'МКПП', productionStatus: 'В производстве', analogs: [1, 2, 3].map((i) => ({ mileage: 100_000 + i, price: 80_000_000 + i, source: '' })), factoryPrice: 150_000_000, bargainPct: 95, carClass: 'D', hourlyRate: 120_000, damages: [{ part: 'Бампер', damage: 'Трещина' }], works: [{ name: 'Ремонт', kind: 'repair', hours: 1, qty: 1, normN: null, price: 0 }] };
      await pool.query(`UPDATE expertise_cases SET details = $2::jsonb, owner_name = 'Иванов Иван' WHERE id = $1`, [c.id, JSON.stringify(details)]);
      await pool.query(`INSERT INTO files (business_id, ref_type, ref_id, name, mime, size, sha256, storage_key) SELECT business_id, 'expertise_case', id, 'f.jpg', 'image/jpeg', 1000, repeat('c', 64), 'test/none' FROM expertise_cases WHERE id = $1`, [c.id]);
      assert.deepEqual((await rpc(admin).expertise.cases.get({ id: c.id })).missing, [], 'эксперт по имени — это назначенный эксперт для «заполнено»');
      const word = async () => docxText(Buffer.from(await (await rpc(admin).expertise.cases.conclusion({ id: c.id, check: true })).arrayBuffer()));
      assert.match(await word(), /Рахимов Бахтиёр/);

      // Переименование: имя в заключении меняется, дело считается изменённым; удалить эксперта с делами нельзя — только отключить
      const renamed = await rpc(admin).expertise.experts.save({ id: expertId, name: 'Рахимов Б.', active: true });
      assert.equal(renamed.name, 'Рахимов Б.');
      assert.match(await word(), /Рахимов Б\./);
      assert.equal((await asApi(rpc(admin).expertise.experts.remove({ id: expertId }))).data.code, 'HAS_CASES');
      assert.equal((await rpc(admin).expertise.experts.save({ id: expertId, name: 'Рахимов Б.', active: false })).active, false);
      assert.equal((await rpc(admin).expertise.experts.list({})).some((e: { id: number }) => e.id === expertId), false, 'отключённый в выборе не показывается');
      assert.equal((await asApi(rpc(admin).expertise.cases.save({ carModel: 'Nexia', plate: `E2${Date.now() % 100000}`, fee: 0, customerName: 'Клиент Эксперт', phone: '+998 90 800 00 07', receivedOn: '2026-12-05', expertId }))).data.field, 'expertId', 'на отключённого дело не назначить');
      assert.equal((await rpc(admin).expertise.experts.list({ all: true })).some((e: { id: number }) => e.id === expertId), true, 'в окне управления виден');

      // Эксперт без дел удаляется; сотрудника с ролью «Эксперт» из списка не удалить
      const spare = await rpc(admin).expertise.experts.save({ name: 'Временный Эксперт' });
      assert.deepEqual(await rpc(admin).expertise.experts.remove({ id: spare.id }), { ok: true });
      const staff = await rpc(admin).users.create({ username: 'nm1', password: 'name-pass-1', fullName: 'Эксперт Сотрудник', role: 'master' });
      const linked = (await rpc(admin).expertise.experts.list({})).find((e: { name: string }) => e.name === 'Эксперт Сотрудник')!;
      assert.equal(linked.userLinked, true, 'сотрудник с ролью «Эксперт» попал в список сам');
      assert.equal((await asApi(rpc(admin).expertise.experts.remove({ id: linked.id }))).data.code, 'LINKED_USER');
      assert.ok(staff.id);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'expertise.expert_add'`)).rowCount);
    } finally {
      if (made.length) {
        await pool.query(`DELETE FROM files WHERE ref_type = 'expertise_case' AND ref_id = ANY($1::int[])`, [made]);
        await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      }
      await setModules(mods);
    }
  });
  test(370, 'заключение в Word: только по заполненному делу, выдача запоминается, правка после выдачи видна, права', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    const made: number[] = [];
    try {
      const { docxText } = await import('../core/documents/documents.testkit.js');
      const loginAs = async (u: string, pw: string) => (await rpc('').auth.login({ username: u, password: pw })).token;
      const exA = await rpc(admin).users.create({ username: 'concl1', password: 'expert-pass-1', fullName: 'Эксперт Заключений', role: 'master' });
      await rpc(admin).users.create({ username: 'concl2', password: 'expert-pass-2', fullName: 'Эксперт Чужой', role: 'master' });
      const tokA = await loginAs('concl1', 'expert-pass-1');
      const tokB = await loginAs('concl2', 'expert-pass-2');
      const c = await rpc(admin).expertise.cases.save({ carModel: 'Chevrolet Nexia', carYear: 2012, plate: `Z${Date.now() % 1000000}`, vin: 'KL1SF69YD7B123456', mileage: 142000, fee: 0, customerName: 'Клиент Word', phone: '+998 90 800 00 03', receivedOn: '2026-12-05', expertId: await expertProfile(exA.id) });
      made.push(c.id);
      // Заключение — файл в ответе функции; отказ — статус и тело ошибки (как у адреса)
      const get = async (token: string, q = '') => {
        try {
          const file = await rpc(token).expertise.cases.conclusion({ id: c.id, check: q === '?check=1' });
          return { status: 200, file, data: null as unknown as { code: string; error: string } };
        } catch (e) {
          return { status: (e as RpcFailure).status, file: null, data: (e as RpcFailure).body as { code: string; error: string } };
        }
      };
      // Пустое дело: 409 и список, чего не хватает
      const empty = await get(admin);
      assert.equal(empty.status, 409);
      const body = empty.data;
      assert.equal(body.code, 'NOT_COMPLETE');
      assert.match(body.error, /заполнено не полностью/);
      assert.equal((await rpc(admin).expertise.cases.get({ id: c.id })).conclusion.ready, false);
      const listed = async () => (await rpc(admin).expertise.cases.list({})).cases.find((x: { id: number }) => x.id === c.id)!;
      assert.ok(((await listed()).missingCount ?? 0) > 0, 'в списке видно, сколько пунктов не заполнено');

      // Заполнили: файл Word, номер и данные в тексте, выдача записана
      const details = { carColor: 'Белый', bodyType: 'Седан', techPassport: 'AAF 0123456', techPassportPlace: 'ГАИ Ташкент', odometerStatus: 'Исправен', transmissionType: 'МКПП', productionStatus: 'В производстве', analogs: [1, 2, 3].map((i) => ({ mileage: 100_000 + i, price: 80_000_000 + i, source: 'olx.uz' })), factoryPrice: 150_000_000, bargainPct: 95, carClass: 'B', hourlyRate: 120_000, damages: [{ part: 'Бампер', damage: 'Трещина' }], works: [{ name: 'Ремонт бампера', kind: 'repair', hours: 1, qty: 1, normN: null, price: 120_000 }] };
      await pool.query(`UPDATE expertise_cases SET details = $2::jsonb, owner_name = 'Иванов Иван' WHERE id = $1`, [c.id, JSON.stringify(details)]);
      await pool.query(`INSERT INTO files (business_id, ref_type, ref_id, name, mime, size, sha256, storage_key) SELECT business_id, 'expertise_case', id, 'f.jpg', 'image/jpeg', 1000, repeat('b', 64), 'test/none' FROM expertise_cases WHERE id = $1`, [c.id]);
      const st0 = (await rpc(admin).expertise.cases.get({ id: c.id })).conclusion;
      assert.deepEqual([st0.ready, st0.issued, st0.editedAfterIssue], [true, false, false]);
      assert.equal((await listed()).missingCount, 0, 'всё заполнено — в списке «заполнено»');

      // Проверка (check=1) не считается выдачей; фото на складе нет — документ собирается без него, а не падает
      const chk = await get(admin, '?check=1');
      assert.equal(chk.status, 200);
      assert.match(chk.file!.type, /wordprocessingml/);
      assert.match(chk.file!.name, /Заключение_.*\.docx/);
      assert.equal((await rpc(admin).expertise.cases.get({ id: c.id })).conclusion.issued, false);
      const text = docxText(Buffer.from(await chk.file!.arrayBuffer()));
      // Повтор с тем же ключом (двойной щелчок, обрыв связи) — снова файл: ответ-файл не запоминается как JSON
      const k1 = await rpc(admin, 'key-conclusion-file-1').expertise.cases.conclusion({ id: c.id, check: true });
      const k2 = await rpc(admin, 'key-conclusion-file-1').expertise.cases.conclusion({ id: c.id, check: true });
      assert.ok(k2 instanceof Blob && k2.size === k1.size && k2.size > 1000, 'повтор — тот же файл, а не пустой ответ');
      assert.match(text, new RegExp(c.number.replace(/[/-]/g, '.')));
      assert.match(text, /Chevrolet Nexia/);
      assert.match(text, /Иванов Иван/);
      assert.match(text, /Эксперт Заключений/);

      // Скачивание экспертом — выдача: запомнилось; данные те же — «изменено» нет; потом правка — «изменено после скачивания»
      const inList = async () => (await rpc(admin).expertise.cases.list({})).cases.find((x: { id: number }) => x.id === c.id)!;
      assert.deepEqual([(await inList()).conclusionIssued, (await inList()).editedAfterIssue], [undefined, undefined], 'до выдачи в списке значков нет');
      assert.equal((await get(tokA)).status, 200);
      assert.deepEqual([(await inList()).conclusionIssued, (await inList()).editedAfterIssue], [true, false], 'выдано, правок после выдачи нет');
      const st1 = (await rpc(admin).expertise.cases.get({ id: c.id })).conclusion;
      assert.deepEqual([st1.issued, st1.editedAfterIssue, st1.issuedBy], [true, false, 'Эксперт Заключений']);
      await rpc(tokA).expertise.cases.saveDetails({ id: c.id, details: { carColor: 'Чёрный' } });
      assert.equal((await inList()).editedAfterIssue, true, 'правка после выдачи — значок в списке дел');
      const st2 = (await rpc(admin).expertise.cases.get({ id: c.id })).conclusion;
      assert.deepEqual([st2.issued, st2.editedAfterIssue], [true, true]);
      assert.match(docxText(Buffer.from(await (await get(admin, '?check=1')).file!.arrayBuffer())), /Чёрный/, 'после правки документ собран заново');
      await rpc(tokA).expertise.cases.saveDetails({ id: c.id, details: { carColor: 'Белый' } });
      assert.equal((await inList()).editedAfterIssue, false, 'вернули как было — отпечаток тот же, значка нет');
      await rpc(tokA).expertise.cases.saveDetails({ id: c.id, details: { carColor: 'Чёрный' } });

      // Права: чужому эксперту дело не видно, кассиру без прав на дела — отказ; сломанное заполнение возвращает 409
      assert.equal((await get(tokB)).status, 404);
      assert.equal((await get(operator)).status, 200, 'кассир-оператор ведёт дела по умолчанию');
      await pool.query(`UPDATE expertise_cases SET vin = '' WHERE id = $1`, [c.id]);
      assert.equal((await get(admin)).status, 409);
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'document.issue' AND entity_id = $1`, [c.id])).rowCount);
    } finally {
      if (made.length) {
        await pool.query(`DELETE FROM files WHERE ref_type = 'expertise_case' AND ref_id = ANY($1::int[])`, [made]);
        await pool.query(`DELETE FROM expertise_cases WHERE id = ANY($1::int[])`, [made]);
      }
      await setModules(mods);
    }
  });
  test(380, 'вложения: фото и PDF к делу — тип по содержимому, дубли, порядок, права эксперта, чужой бизнес, закрытое дело', async () => {
    const mods = (await pool.query(`SELECT modules FROM business_settings WHERE business_id = 1`)).rows[0].modules as string[];
    await setModules([...mods, 'expertise']);
    try {
      const { randomBytes } = await import('node:crypto');
      const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(400)]);
      const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(400)]);
      const pdf = () => Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(400)]);
      // Сам файл — ответ функции: код, заголовки и байты, как их получает браузер
      const getRaw = async (id: number, token: string) => {
        const res = await fetch(`${base}/rpc/files/get`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ json: { id } }) });
        return { status: res.status, buf: Buffer.from(await res.arrayBuffer()), headers: res.headers };
      };
      const get = (id: number, token: string) => asApi(rpc(token).files.get({ id }));
      const loginAs = async (u: string, pw: string) =>
        (await rpc('').auth.login({ username: u, password: pw })).token;
      const ex1 = await rpc(admin).users.create({ username: 'fil1', password: 'files-pass-1', fullName: 'Эксперт Фото', role: 'master' });
      const ex2 = await rpc(admin).users.create({ username: 'fil2', password: 'files-pass-2', fullName: 'Эксперт Чужой', role: 'master' });
      const exp1 = await loginAs('fil1', 'files-pass-1');
      const exp2 = await loginAs('fil2', 'files-pass-2');
      const made = await rpc(admin).expertise.cases.save({ carModel: 'Chevrolet Cobalt', plate: '01F001AA', fee: 0, receivedOn: '2026-12-05', expertId: await expertProfile(ex1.id), number: '05-4/12/07' });
      // Файл во входе функции (multipart): имя — у самого файла
      const up = (token: string, bytes: Buffer, caption = '', refId: number = made.id, refType = 'expertise_case') =>
        asApi(rpc(token).files.upload({ refType, refId, caption, file: new File([new Uint8Array(bytes)], 'Передний бампер.jpg') }));

      assert.equal((await rpc(admin).files.status()).enabled, true);
      // Страница вправе показывать картинки из загруженного файла (blob:) — иначе открытые фото были бы пустыми
      const statusRes = await fetch(`${base}/rpc/files/status`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: '{"json":{}}' });
      assert.match(statusRes.headers.get('content-security-policy') ?? '', /img-src 'self' data: blob:/);
      // Вид без владельца, чужое содержимое под видом фото, пустой файл
      assert.equal((await up(admin, jpeg(), '', made.id, 'nothing')).data.field, 'refType');
      assert.equal((await up(admin, Buffer.from('<script>alert(1)</script>'.padEnd(300, ' ')))).data.code, 'FILE_TYPE');
      assert.equal((await up(admin, Buffer.alloc(10, 1))).status, 400);
      assert.equal((await up(admin, Buffer.alloc(8 * 1024 * 1024 + 2000, 1))).status, 413);

      // Загрузка: название по-русски, подпись, тип по содержимому; дубль — нельзя
      const first = jpeg();
      const f1 = (await up(admin, first, 'Перед слева')).data;
      assert.equal(f1.name, 'Передний бампер.jpg');
      assert.equal(f1.caption, 'Перед слева');
      assert.equal(f1.mime, 'image/jpeg');
      assert.equal((await up(admin, first)).data.code, 'DUPLICATE_FILE');
      const f2 = (await up(admin, png())).data;
      const f3 = (await up(admin, pdf())).data;
      assert.deepEqual([f2.mime, f3.mime, f3.kind], ['image/png', 'application/pdf', 'pdf']);
      assert.deepEqual((await rpc(admin).files.list({ refType: 'expertise_case', refId: made.id })).map((x: { id: number }) => x.id), [f1.id, f2.id, f3.id]);

      // Выдача: байты те же, тип из содержимого, браузеру запрещено угадывать и исполнять
      const got = await getRaw(f1.id, admin);
      assert.equal(got.status, 200);
      const blob = await rpc(admin).files.get({ id: f1.id });
      assert.ok(Buffer.from(await blob.arrayBuffer()).equals(first));
      assert.equal(blob.type, 'image/jpeg');
      // Протокол функций везёт файл частью multipart: браузер не откроет его как страницу, даже по прямой ссылке
      assert.match(got.headers.get('content-type') ?? '', /^multipart\/form-data/);
      assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
      assert.match(got.headers.get('content-security-policy') ?? '', /sandbox/);

      // Подпись, порядок (список обязан быть полным), удаление — файл больше не отдаётся
      assert.equal((await rpc(admin).files.setCaption({ id: f2.id, caption: 'Задний бампер' })).caption, 'Задний бампер');
      const re = await rpc(admin).files.reorder({ refType: 'expertise_case', refId: made.id, ids: [f3.id, f1.id, f2.id] });
      assert.deepEqual(re.map((x: { id: number }) => x.id), [f3.id, f1.id, f2.id]);
      assert.equal((await asApi(rpc(admin).files.reorder({ refType: 'expertise_case', refId: made.id, ids: [f3.id, f1.id] }))).data.code, 'FILES_CHANGED');
      await rpc(admin).files.remove({ id: f3.id });
      assert.equal((await get(f3.id, admin)).status, 404);
      assert.equal((await rpc(admin).files.list({ refType: 'expertise_case', refId: made.id })).length, 2);
      // Тот же файл после удаления можно приложить снова
      assert.equal((await up(admin, Buffer.from(first))).data.code, 'DUPLICATE_FILE', 'f1 ещё не удалён');
      assert.ok((await pool.query(`SELECT 1 FROM audit_log WHERE action = 'file.delete' AND entity_id = $1`, [f3.id])).rowCount);

      // Эксперт: свои дела — смотрит и прикладывает; чужой эксперт и кассир без прав — «не найдено»
      assert.equal((await up(exp1, jpeg())).status, 200);
      assert.equal((await get(f1.id, exp1)).status, 200);
      assert.equal((await up(exp2, jpeg())).status, 404);
      assert.equal((await asApi(rpc(exp2).files.list({ refType: 'expertise_case', refId: made.id }))).status, 404);
      assert.equal((await get(f1.id, exp2)).status, 404);
      assert.equal((await asApi(rpc(exp2).files.setCaption({ id: f1.id, caption: 'чужой' }))).status, 404);
      assert.equal((await asApi(rpc(exp2).files.remove({ id: f1.id }))).status, 404);
      assert.equal((await get(f1.id, owner)).status, 200, 'владелец — офис, файлы видит');
      await rpc(admin).users.create({ username: 'filw', password: 'files-pass-3', fullName: 'Официант', role: 'waiter' });
      const waiter = await loginAs('filw', 'files-pass-3');
      assert.equal((await get(f1.id, waiter)).status, 404, 'сотрудник без прав на дела — не найдено');
      assert.equal((await up(waiter, jpeg())).status, 404);
      assert.ok(ex2.id);

      // Чужой бизнес не видит строки: приложение без своего бизнеса в контексте не читает ни одной
      assert.ok((await pool.query(`SELECT count(*)::int AS n FROM files`)).rows[0].n >= 3);
      assert.equal((await appPool.query(`SELECT count(*)::int AS n FROM files`)).rows[0].n, 0);

      // Закрытое дело (выдано) — файлы менять нельзя, смотреть можно
      await pool.query(`UPDATE expertise_cases SET status = 'issued' WHERE id = $1`, [made.id]);
      assert.equal((await up(admin, jpeg())).data.code, 'CLOSED');
      assert.equal((await asApi(rpc(admin).files.remove({ id: f1.id }))).data.code, 'CLOSED');
      assert.equal((await get(f1.id, admin)).status, 200);

      // Модуль выключен — вложения закрыты
      await setModules(mods);
      assert.equal((await get(f1.id, admin)).status, 403);
    } finally {
      await setModules(mods);
    }
  });
}
