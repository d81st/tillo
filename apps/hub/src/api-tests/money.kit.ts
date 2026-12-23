import { PERMISSIONS } from '../core/lib/permissions.js';
import { loginToken, pool, rpc } from './kit.js';

/** Чистый бизнес для проверок денег: ничего чужого в кассе, складе и отчётах */
export type Rpc = ReturnType<typeof rpc>;
export interface Till {
  id: number;
  owner: Rpc;
  admin: Rpc;
  /** Два кассира: деньги принимают одновременно */
  a: Rpc;
  b: Rpc;
}

let n = 0;
export async function newBusiness(modules: string[], industry = 'game_club'): Promise<Till> {
  const root = await loginToken({ username: 'root', password: 'root-password-1' });
  const tag = `m${process.pid % 1000}x${++n}`;
  const c = await rpc(root).platform.createBusiness({ name: `Деньги ${tag}`, ownerUsername: `${tag}own`, ownerFullName: 'Владелец', industry: industry as never });
  await rpc(root).platform.billing.setAccess({ businessId: c.id, free: true });
  await pool.query(`UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE username = 'op'), must_change_password = FALSE WHERE id = $1`, [c.owner.id]);
  const enter = async (username: string) => rpc(await loginToken({ username, password: 'secret1' }));
  const owner = await enter(`${tag}own`);
  await owner.settings.onboarding({ name: `Деньги ${tag}`, modules: modules as never });
  const hire = async (username: string, role: 'admin' | 'operator') => {
    await owner.users.create({ username, password: 'secret12', fullName: username, role, permissions: [...PERMISSIONS], discountLimitPct: 100, writeoffLimit: 1_000_000_000 });
    await pool.query(`UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE username = 'op') WHERE username = $1`, [username]);
    return enter(username);
  };
  return { id: c.id, owner, admin: await hire(`${tag}adm`, 'admin'), a: await hire(`${tag}a`, 'operator'), b: await hire(`${tag}b`, 'operator') };
}
