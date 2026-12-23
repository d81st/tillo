import assert from 'node:assert/strict';
import { appPool, base, loginToken, operator, owner, pool, rpc, rpcFails, test } from './kit.js';

/** Фирменный стиль и услуги за доплату (учебник, глава 59) */
export default function brandTests() {
  const png = (tail = 0) => new File([Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(64, tail)])], 'x.png', { type: 'image/png' });
  const page = (slug: string) => rpc('').brand.page({ slug });
  const good = { slug: 'kiber-arena', color: 'violet', title: 'Кибер Арена', greeting: 'Хорошей смены!', backdrop: 'waves' } as const;

  test(851, 'фирменный стиль: до оплаты виден только владельцу, после — всем; отключили — страницы нет, оформление цело', async () => {
    const root = await loginToken({ username: 'root', password: 'root-password-1' });
    const from = (await pool.query('SELECT COALESCE(MAX(id), 0) AS id FROM audit_log')).rows[0].id;
    const before = await rpc(owner).brand.settings();
    assert.deepEqual([before.enabled, before.saved], [false, false]);
    assert.match(before.brand.slug, /^[a-z0-9-]{3,30}$/);
    const saved = await rpc(owner).brand.save(good);
    assert.deepEqual([saved.enabled, saved.saved, saved.brand.color, saved.brand.title], [false, true, 'violet', 'Кибер Арена']);
    // Услуга не подключена: снаружи и в программе — обычный вид
    await assert.rejects(page(good.slug), rpcFails(404, 'NO_PAGE'));
    assert.equal((await rpc(owner).brand.mine()).brand, null);

    // Подключает только администратор системы
    await assert.rejects(rpc(owner).platform.setExtra({ id: 1, extra: 'brand', on: true }), rpcFails(403));
    await rpc(root).platform.setExtra({ id: 1, extra: 'brand', on: true });
    await rpc(root).platform.setExtra({ id: 1, extra: 'brand', on: true });
    assert.deepEqual((await rpc(root).platform.businesses()).find((b) => b.id === 1)!.extras, ['brand']);
    const seen = await page(good.slug.toUpperCase());
    // Наружу — ровно лицо бизнеса, без номера и настроек
    assert.deepEqual(Object.keys(seen).sort(), ['backdrop', 'business', 'color', 'greeting', 'logo', 'photo', 'slug', 'title']);
    assert.equal(seen.greeting, 'Хорошей смены!');
    assert.equal((await rpc(operator).brand.mine()).brand?.color, 'violet');

    // Цена услуги — в той же таблице, что у модулей, и входит в расчёт подписки
    const billing = await rpc(root).platform.billing.get();
    const row = billing.prices.find((p) => p.module === 'extra.brand')!;
    assert.ok(row, 'услуга есть в списке цен');
    const month = (await rpc(root).platform.billing.quote({ businessId: 1 })).month;
    await rpc(root).platform.billing.savePrices({ prices: [{ module: 'extra.brand', price: 90_000, unitPrice: 0, includedUnits: 0 }] });
    const quote = await rpc(root).platform.billing.quote({ businessId: 1 });
    assert.equal(quote.month, month + 90_000);
    assert.ok(quote.lines.some((l) => l.title === 'Услуга: фирменный стиль' && l.amount === 90_000));
    await rpc(root).platform.billing.savePrices({ prices: [{ module: 'extra.brand', price: 0, unitPrice: 0, includedUnits: 0 }] });

    // Заблокированный бизнес страницы не показывает (проверяем напрямую: блокировка выкинула бы сотрудников остальных тестов)
    await pool.query(`UPDATE businesses SET status = 'blocked' WHERE id = 1`);
    await assert.rejects(page(good.slug), rpcFails(404, 'NO_PAGE'));
    await pool.query(`UPDATE businesses SET status = 'active' WHERE id = 1`);

    await rpc(root).platform.setExtra({ id: 1, extra: 'brand', on: false });
    await assert.rejects(page(good.slug), rpcFails(404, 'NO_PAGE'));
    assert.equal((await rpc(owner).brand.settings()).brand.title, 'Кибер Арена');
    await rpc(root).platform.setExtra({ id: 1, extra: 'brand', on: true });
    const log = await pool.query(`SELECT action FROM audit_log WHERE business_id = 1 AND (action LIKE 'platform.extra%' OR action LIKE 'brand.%') AND id > $1 ORDER BY id`, [from]);
    assert.deepEqual(log.rows.map((r) => r.action), ['brand.update', 'platform.extra_on', 'platform.extra_off', 'platform.extra_on']);
  });

  test(852, 'фирменный стиль: права, занятые и запретные адреса, чужой бизнес', async () => {
    await assert.rejects(rpc(operator).brand.settings(), rpcFails(403));
    await assert.rejects(rpc(operator).brand.save(good), rpcFails(403));
    for (const slug of ['ab', 'my payme', 'my-payme', 'admin', '../etc', 'кафе']) await assert.rejects(rpc(owner).brand.save({ ...good, slug }), rpcFails(400, 'VALIDATION', 'slug'), slug);
    await assert.rejects(rpc(owner).brand.save({ ...good, color: 'red;}' as never }), rpcFails(400));
    const other = (await pool.query(`SELECT id FROM businesses WHERE id <> 1 ORDER BY id LIMIT 1`)).rows[0].id as number;
    await pool.query(`INSERT INTO business_brand (business_id, slug) VALUES ($1, 'chuzhoy')`, [other]);
    await assert.rejects(rpc(owner).brand.save({ ...good, slug: 'chuzhoy' }), rpcFails(409, 'DUPLICATE', 'slug'));
    assert.equal((await pool.query(`SELECT slug FROM business_brand WHERE business_id = $1`, [other])).rows[0].slug, 'chuzhoy');
    // Бизнес не может подключить услугу сам — даже запросом к базе от своего имени
    const { withBusinessContext } = await import('../db/pool.js');
    await assert.rejects(withBusinessContext(1, () => appPool.query(`INSERT INTO business_extras (business_id, extra) VALUES (1, 'api')`)), /row-level security/);
    assert.equal(await withBusinessContext(1, async () => (await appPool.query(`DELETE FROM business_extras`)).rowCount), 0);
  });

  test(853, 'фирменный стиль: картинки — по содержимому, с пределом размера, адрес с отпечатком хранится вечно', async () => {
    const site = new URL(base).origin;
    const { brand } = await rpc(owner).brand.setPicture({ kind: 'logo', file: png(1) });
    assert.match(brand.logo!, /^\/api\/brand\/kiber-arena\/logo\?v=[0-9a-f]{16}$/);
    const r = await fetch(site + brand.logo);
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control'), r.headers.get('x-content-type-options')], [200, 'image/png', 'public, max-age=31536000, immutable', 'nosniff']);
    assert.match(r.headers.get('content-security-policy')!, /sandbox/);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), Buffer.from(await png(1).arrayBuffer()));
    // Новая картинка — новый адрес; по старому — свежая и ненадолго
    const next = (await rpc(owner).brand.setPicture({ kind: 'logo', file: png(2) })).brand.logo;
    assert.notEqual(next, brand.logo);
    assert.equal((await fetch(site + brand.logo)).headers.get('cache-control'), 'public, max-age=60');

    // Услуга отключена: образец у владельца показывает логотип, а по имени страницы его уже не взять
    const root = await loginToken({ username: 'root', password: 'root-password-1' });
    await rpc(root).platform.setExtra({ id: 1, extra: 'brand', on: false });
    assert.deepEqual([(await fetch(site + next)).status, (await fetch(site + next!.split('?')[0])).status], [200, 404]);
    await rpc(root).platform.setExtra({ id: 1, extra: 'brand', on: true });

    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], 'x.png', { type: 'image/png' });
    await assert.rejects(rpc(owner).brand.setPicture({ kind: 'logo', file: svg }), rpcFails(400, 'FILE_TYPE'));
    await assert.rejects(rpc(owner).brand.setPicture({ kind: 'logo', file: new File([await png().arrayBuffer(), Buffer.alloc(400_000)], 'x.png') }), rpcFails(413));
    for (const path of ['/api/brand/kiber-arena/photo', '/api/brand/kiber-arena/slug', '/api/brand/chuzhoy/logo', '/api/brand/%2e%2e/logo']) assert.equal((await fetch(site + path)).status, 404, path);
    assert.equal((await rpc(owner).brand.removePicture({ kind: 'logo' })).brand.logo, null);
    assert.equal((await fetch(site + next)).status, 404);
  });

  test(854, 'вход со страницы бизнеса: владелец нескольких бизнесов попадает именно в него', async () => {
    const me = await rpc(owner).auth.me();
    const other = (await pool.query(`SELECT business_id AS id FROM business_brand WHERE slug = 'chuzhoy'`)).rows[0].id as number;
    const into = async (page?: string) => {
      const d = await rpc('').auth.login({ username: me.username, password: 'secret1', page });
      assert.ok('token' in d);
      return d.user.businessId;
    };
    const usual = await into();
    assert.equal(await into('kiber-arena'), 1);
    assert.equal(await into('net-takoy'), usual);
    // Чужая страница чужого бизнеса не открывает
    assert.equal(await into('chuzhoy'), usual);
    await pool.query(`INSERT INTO users (business_id, username, password_hash, full_name, role, account_id) SELECT $1, 'link-brand', NULL, full_name, 'admin', id FROM users WHERE id = $2`, [other, me.id]);
    assert.equal(await into('chuzhoy'), other);
    await pool.query(`UPDATE users SET is_active = FALSE WHERE username = 'link-brand'`);
    assert.equal(await into('chuzhoy'), 1);
    await pool.query(`UPDATE users SET last_member_id = NULL WHERE id = $1`, [me.id]);
    await pool.query(`DELETE FROM refresh_tokens WHERE user_id = (SELECT id FROM users WHERE username = 'link-brand')`);
    await pool.query(`DELETE FROM users WHERE username = 'link-brand'`);
  });
}
