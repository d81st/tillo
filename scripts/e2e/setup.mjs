// Подготовка чистого бизнеса для сквозной проверки: создаёт клуб через панель платформы и наполняет его через API.
// Экспорт: setup({ base, rootUser, rootPass }) → { owner, op, ids }
export async function setup({ base, rootUser = 'root', rootPass = 'root-password-1' }) {
  const call = async (method, path, body, token) => {
    const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json().catch(() => ({}));
    if (r.status >= 300) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(data)}`);
    return data;
  };
  const stamp = Date.now().toString(36);
  const root = (await call('POST', '/auth/login', { username: rootUser, password: rootPass })).token;
  const biz = await call('POST', '/platform/businesses', { name: `E2E Клуб ${stamp}`, ownerUsername: `e2e_${stamp}`, ownerFullName: 'Владелец E2E' }, root);
  await call('PUT', `/platform/billing/businesses/${biz.id}`, { free: true }, root).catch(() => {});
  const first = (await call('POST', '/auth/login', { username: biz.owner.username, password: biz.owner.tempPassword })).token;
  await call('POST', '/auth/change-password', { currentPassword: biz.owner.tempPassword, newPassword: 'e2e-owner-pass' }, first);
  const owner = (await call('POST', '/auth/login', { username: biz.owner.username, password: 'e2e-owner-pass' })).token;
  await call('PUT', '/settings/modules', { modules: ['stations', 'bar', 'shifts', 'debts', 'expenses'] }, owner);
  const st = await call('POST', '/stations', { name: 'E2E Стол 1', zone: '', hourlyRate: 60000 }, owner);
  await call('POST', '/stations', { name: 'E2E Стол 2', zone: '', hourlyRate: 30000 }, owner);
  const cola = await call('POST', '/products', { name: 'Cola', price: 10000, category: 'drink', costPrice: 6000, stockQty: 50, trackStock: true }, owner);
  const opName = `e2e_op_${stamp}`;
  await call('POST', '/users', { username: opName, password: 'e2e-op-pass1', fullName: 'Кассир E2E', role: 'operator' }, owner);
  await call('POST', '/customers', { name: 'Должник Е2Е', phone: '+998901234567', consent: true }, owner);
  const adm = `e2e_adm_${stamp}`;
  await call('POST', '/users', { username: adm, password: 'e2e-adm-pass1', fullName: 'Админ E2E', role: 'admin' }, owner);
  return { admUser: adm, admPass: 'e2e-adm-pass1', business: biz, ownerUser: biz.owner.username, ownerPass: 'e2e-owner-pass', opUser: opName, opPass: 'e2e-op-pass1', ownerToken: owner, stationId: st.id, productId: cola.id };
}
