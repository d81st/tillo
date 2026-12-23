import assert from 'node:assert/strict';
import { base, loginToken, operator, owner, pool, rpc, rpcFails, test } from './kit.js';

/** API для своего сайта клиента (учебник, глава 60) */
export default function apiKeyTests() {
  const v1 = async (path: string, key: string, body: unknown = {}, headers: Record<string, string> = {}) => {
    const r = await fetch(`${base}/v1/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}), ...headers }, body: JSON.stringify(body) });
    return { status: r.status, data: (await r.json()) as any, headers: r.headers };
  };
  const code = async (p: Promise<{ status: number; data: any }>) => p.then((r) => [r.status, r.data.code]);
  let root = '';
  let key = '';
  let keyId = 0;
  let siteId = 0;

  test(855, 'ключ API: услуга, кому выдаётся, права сотрудника, ответы обычным JSON', async () => {
    root = await loginToken({ username: 'root', password: 'root-password-1' });
    siteId = (await rpc(owner).users.create({ username: 'site', password: 'site-pass-1', fullName: 'Сайт', role: 'operator' })).id;
    await assert.rejects(rpc(owner).api.create({ name: 'Сайт', userId: siteId, days: null }), rpcFails(403, 'EXTRA_OFF'));
    await rpc(root).platform.setExtra({ id: 1, extra: 'api', on: true });
    const ownerId = (await rpc(owner).auth.me()).id;
    // Владельцу и администратору ключ не выдать: украденный ключ не должен открывать управление
    await assert.rejects(rpc(owner).api.create({ name: 'Сайт', userId: ownerId, days: null }), rpcFails(400, 'MANAGER_KEY', 'userId'));
    const stranger = (await pool.query(`SELECT id FROM users WHERE business_id <> 1 AND role = 'operator' LIMIT 1`)).rows[0]?.id ?? 999_999;
    await assert.rejects(rpc(owner).api.create({ name: 'Сайт', userId: stranger, days: null }), rpcFails(404));
    await assert.rejects(rpc(operator).api.list(), rpcFails(403));
    // Ключ повтора не запоминает ответ: иначе сам ключ сутки лежал бы в базе
    const made = await rpc(owner, 'api-key-create-1').api.create({ name: 'Сайт', userId: siteId, days: 90 });
    key = made.token;
    keyId = made.id;
    assert.match(key, /^tillo_[A-Za-z0-9_-]{43}$/);
    const stored = JSON.stringify([(await pool.query('SELECT * FROM api_keys')).rows, (await pool.query('SELECT response FROM idempotency_keys')).rows, (await pool.query(`SELECT * FROM audit_log WHERE action LIKE 'api.%'`)).rows]);
    assert.ok(!stored.includes(key), 'ключа нет ни в таблице, ни в ответах для повтора, ни в журнале');

    const me = await v1('me', key);
    assert.deepEqual([me.status, me.data.business.id, me.data.employee.name, me.data.employee.role], [200, 1, 'Сайт', 'operator']);
    const list = await v1('products/list', key);
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.data) && list.data[0].name);
    assert.equal(list.headers.get('cache-control'), 'no-store');
    // Права — сотрудника: отчёты кассиру не видны, и по ключу тоже
    assert.deepEqual(await code(v1('reports/full', key)), [403, 'FORBIDDEN']);
    // Управление по ключу не открыто вовсе
    for (const path of ['users/list', 'api/list', 'auth/me', 'settings/saveModules', 'brand/save', 'platform/businesses', 'pchall/apps/create', 'payments/integrations/list', 'cafe/menu/guest', '__proto__', 'constructor']) {
      assert.deepEqual(await code(v1(path, key)), [404, 'NO_FUNCTION'], path);
    }
  });

  test(856, 'ключ API: операция не проводится дважды, ошибка поля и журнал — как на сайте', async () => {
    const body = { name: 'Гость с сайта', phone: '+998935550911', consent: true };
    const headers = { 'Idempotency-Key': 'site-order-0001' };
    const a = await v1('customers/create', key, body, headers);
    const b = await v1('customers/create', key, body, headers);
    assert.deepEqual([a.status, b.status, b.data.id, b.headers.get('idempotent-replayed')], [200, 200, a.data.id, 'true']);
    const bad = await v1('customers/create', key, { ...body, name: '' });
    assert.deepEqual([bad.status, bad.data.code, bad.data.field], [400, 'VALIDATION', 'name']);
    assert.equal((await pool.query(`SELECT user_id FROM idempotency_keys WHERE key = 'site-order-0001'`)).rows[0].user_id, siteId, 'операция записана на сотрудника ключа');
    // Подписка закончилась: читать можно, менять — нет
    await pool.query(`UPDATE businesses SET billing_free = FALSE, trial_until = now() - interval '90 days', paid_until = NULL WHERE id = 1`);
    try {
      assert.equal((await v1('customers/list', key)).status, 200);
      assert.deepEqual(await code(v1('customers/create', key, { ...body, phone: '+998935550912' })), [402, 'SUBSCRIPTION_EXPIRED']);
    } finally {
      await pool.query(`UPDATE businesses SET billing_free = TRUE WHERE id = 1`);
    }
  });

  test(857, 'API: сотрудник входит на сайте клиента и работает от своего имени', async () => {
    assert.deepEqual(await code(v1('session', key, { username: 'site', password: 'не тот' })), [401, 'BAD_CREDENTIALS']);
    const s = await v1('session', key, { username: 'owner', password: 'secret1' });
    assert.deepEqual([s.status, s.data.employee.role], [200, 'owner']);
    const as = { 'X-Tillo-Session': s.data.session as string };
    // Владельцу отчёты открыты, но управление сотрудниками и ключами — по-прежнему только на Tillo
    assert.equal((await v1('reports/full', key, {}, as)).status, 200);
    assert.deepEqual(await code(v1('users/list', key, {}, as)), [404, 'NO_FUNCTION']);
    // Вход через сайт клиента не годится для самого Tillo, вход Tillo — для сайта клиента, а без ключа не работает ничего
    await assert.rejects(rpc(s.data.session).customers.list({}), rpcFails(401));
    assert.deepEqual(await code(v1('me', key, {}, { 'X-Tillo-Session': owner })), [401, 'SESSION_EXPIRED']);
    assert.deepEqual(await code(v1('me', '', {}, as)), [401, 'BAD_KEY']);
    // Другой ключ — другой сайт: чужой вход он не принимает
    const second = await rpc(owner).api.create({ name: 'Приложение', userId: siteId, days: 30 });
    assert.deepEqual(await code(v1('me', second.token, {}, as)), [401, 'SESSION_EXPIRED']);
    await rpc(owner).api.revoke({ id: second.id });
    // Человек из другого бизнеса через этот сайт не войдёт
    const other = (await pool.query(`SELECT username FROM users WHERE business_id <> 1 AND account_id IS NULL AND is_active LIMIT 1`)).rows[0].username;
    await pool.query(`UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE username = 'owner' AND account_id IS NULL), failed_logins = 0, locked_until = NULL WHERE username = $1 AND account_id IS NULL`, [other]);
    const foreign = await v1('session', key, { username: other, password: 'secret1' });
    assert.deepEqual([foreign.status, foreign.data.code], [403, 'OTHER_BUSINESS']);
    // Сменили пароль — вход погашен
    await pool.query(`UPDATE users SET session_epoch = session_epoch + 1 WHERE username = 'owner'`);
    try {
      assert.deepEqual(await code(v1('me', key, {}, as)), [401, 'SESSION_EXPIRED']);
    } finally {
      await pool.query(`UPDATE users SET session_epoch = session_epoch - 1 WHERE username = 'owner'`);
    }
  });

  test(858, 'ключ API перестаёт действовать сразу: отозван, просрочен, сотрудник отключён, услуга снята; вызовы посчитаны', async () => {
    const alive = async () => (await v1('me', key)).status === 200;
    // Ключ API не открывает сами экраны Tillo
    await assert.rejects(rpc(key).customers.list({}), rpcFails(401));
    assert.deepEqual(await code(v1('me', '')), [401, 'BAD_KEY']);
    assert.deepEqual(await code(v1('me', 'tillo_' + 'a'.repeat(43))), [401, 'BAD_KEY']);
    assert.deepEqual(await code(v1('me', owner)), [401, 'BAD_KEY']);

    await rpc(owner).users.setActive({ id: siteId, isActive: false });
    assert.deepEqual(await code(v1('me', key)), [401, 'EMPLOYEE_OFF']);
    await rpc(owner).users.setActive({ id: siteId, isActive: true });
    await pool.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [siteId]);
    assert.deepEqual(await code(v1('me', key)), [403, 'MANAGER_KEY']);
    await pool.query(`UPDATE users SET role = 'operator' WHERE id = $1`, [siteId]);
    await pool.query(`UPDATE businesses SET status = 'blocked' WHERE id = 1`);
    assert.deepEqual(await code(v1('me', key)), [403, 'BUSINESS_BLOCKED']);
    await pool.query(`UPDATE businesses SET status = 'active' WHERE id = 1`);
    await rpc(root).platform.setExtra({ id: 1, extra: 'api', on: false });
    assert.deepEqual(await code(v1('me', key)), [403, 'EXTRA_OFF']);
    await rpc(root).platform.setExtra({ id: 1, extra: 'api', on: true });
    await pool.query(`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = $1`, [keyId]);
    assert.deepEqual(await code(v1('me', key)), [401, 'BAD_KEY']);
    await pool.query(`UPDATE api_keys SET expires_at = NULL WHERE id = $1`, [keyId]);
    assert.ok(await alive());

    await (await import('../core/api/api.service.js')).saveUsage();
    const seen = (await rpc(owner).api.list()).keys.find((k) => k.id === keyId)!;
    assert.ok(seen.calls > 10 && seen.errors > 3 && seen.errors < seen.calls && seen.lastUsedAt, JSON.stringify(seen));
    assert.equal(seen.tail, key.slice(-4));
    await rpc(owner).api.revoke({ id: keyId });
    assert.deepEqual(await code(v1('me', key)), [401, 'BAD_KEY']);
    await assert.rejects(rpc(owner).api.revoke({ id: keyId }), rpcFails(404));
    await rpc(owner).users.setActive({ id: siteId, isActive: false });
  });

  test(859, 'API: без ключа не отвечает ни одна функция, а описание есть у каждой', async () => {
    const { API_FNS } = await import('../api-fns.js');
    const { apiFunctions } = await import('../http/public-api.js');
    const names = apiFunctions(API_FNS).map((p) => p.path.join('/'));
    const answers = await Promise.all(names.map((n) => v1(n, '').then((r) => r.status)));
    assert.deepEqual(names.filter((_, i) => answers[i] !== 401), []);
    const r = await fetch(`${base}/v1/openapi.json`);
    const doc = (await r.json()) as { openapi: string; paths: Record<string, unknown> };
    assert.deepEqual([r.status, doc.openapi], [200, '3.1.0']);
    assert.deepEqual(Object.keys(doc.paths).sort(), ['/me', '/session', ...names.map((n) => `/${n}`)].sort());
  });
}
