import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { AgentHub } from './agents.js';
import { createHallServer } from './api.js';
import { Db } from './db.js';
import { Hall, HallError } from './hall.js';
import { SimPc } from './sim.js';
import { Staff } from './staff.js';
import { compareVersions, releaseText, Updates } from './updates.js';

const keys = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pub = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();

/** Как сборка: кладёт в папку выпусков программу и её описание с подписью */
function release(dir: string, version: string, o: { body?: string; key?: typeof keys.privateKey; tamper?: boolean } = {}) {
  const body = Buffer.from(o.body ?? `program ${version}`);
  const m = { product: 'pc', version, file: `TilloPc-${version}.exe`, size: body.length, sha256: createHash('sha256').update(body).digest('hex'), notes: 'тест', signature: '' };
  m.signature = sign('sha256', Buffer.from(releaseText(m)), { key: o.key ?? keys.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64');
  writeFileSync(join(dir, m.file), o.tamper ? Buffer.from('evil ' + body) : body);
  writeFileSync(join(dir, `TilloPc-${version}.release.json`), JSON.stringify(m));
  return m;
}

describe('выпуски программы ПК', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tillo-upd-'));
  after(() => rmSync(dir, { recursive: true, force: true }));

  test('версии сравниваются по числам', () => {
    assert.ok(compareVersions('1.10.0', '1.9.0') > 0);
    assert.equal(compareVersions('1.2', '1.2.0'), 0);
    assert.ok(compareVersions('1.2.3.1', '1.2.3') > 0);
  });

  test('раздавать можно только то, что подписано нашим ключом и не изменено', () => {
    release(dir, '1.0.0');
    release(dir, '1.1.0');
    release(dir, '1.2.0', { key: other.privateKey });
    release(dir, '1.3.0', { tamper: true });
    const up = new Updates(dir, pub);
    const byVersion = Object.fromEntries(up.list().map((r) => [r.version, r]));
    assert.deepEqual(up.list().map((r) => r.version), ['1.3.0', '1.2.0', '1.1.0', '1.0.0'], 'новые сверху');
    assert.equal(byVersion['1.1.0'].ok, true);
    assert.equal(byVersion['1.2.0'].ok, false);
    assert.match(byVersion['1.2.0'].problem, /Подпись/);
    assert.equal(byVersion['1.3.0'].ok, false);
    assert.match(byVersion['1.3.0'].problem, /не совпал/);
    assert.equal(up.get('1.2.0'), null);
    assert.equal(up.get('1.1.0')?.version, '1.1.0');
  });

  test('подпись нельзя перенести на другую версию или файл', () => {
    const a = release(dir, '2.0.0');
    // Подставили подпись версии 2.0.0 в описание версии 2.0.1
    const body = Buffer.from('другая программа');
    writeFileSync(join(dir, 'TilloPc-2.0.1.exe'), body);
    writeFileSync(join(dir, 'TilloPc-2.0.1.release.json'), JSON.stringify({ ...a, version: '2.0.1', file: 'TilloPc-2.0.1.exe', size: body.length, sha256: createHash('sha256').update(body).digest('hex') }));
    const up = new Updates(dir, pub);
    assert.equal(up.get('2.0.0')?.ok, true);
    assert.equal(up.get('2.0.1'), null);
  });

  test('описание с путём вместо имени файла и сломанный json не раздаются', () => {
    const m = release(dir, '3.0.0');
    writeFileSync(join(dir, 'TilloPc-3.0.0.release.json'), JSON.stringify({ ...m, file: '../x.exe' }));
    writeFileSync(join(dir, 'bad.release.json'), '{not json');
    const up = new Updates(dir, pub);
    assert.equal(up.get('3.0.0'), null);
    assert.ok(up.list().some((r) => r.version === 'bad.release.json' && !r.ok));
  });

  test('ключ проверки не зашит в кассу — ничего не раздаётся', () => {
    release(dir, '4.0.0');
    const up = new Updates(dir, '');
    assert.equal(up.enabled, false);
    assert.equal(up.get('4.0.0'), null);
  });
});

describe('раздача выпуска компьютерам', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tillo-upd2-'));
  const db = new Db(':memory:');
  const hall = new Hall(db);
  hall.attachUpdates(new Updates(dir, pub));
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000 });
  const staff = new Staff(db);
  const server = createHallServer({ hall, hub, staff });
  const sims: SimPc[] = [];
  let base = '';
  let admin = '';
  after(async () => {
    for (const s of sims) s.close();
    await hub.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(admin ? { Authorization: `Bearer ${admin}` } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return res;
  };
  const tick = () => new Promise((r) => setTimeout(r, 60));

  test('выбрали выпуск — компьютер получает его в состоянии, скачивает по своему ключу; чужой и неподписанный — нет', async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    admin = ((await (await call('POST', '/api/setup', { clubName: 'Arena', login: 'boss', name: 'Босс', password: 'boss-pass' })).json()) as { token: string }).token;
    const good = release(dir, '1.5.0', { body: 'x'.repeat(5000) });
    release(dir, '1.6.0', { key: other.privateKey });

    const pc = (await (await call('POST', '/api/pcs', { name: 'ПК 1', zone: 'Общий' })).json()) as { id: number; code: string };
    const sim = new SimPc(`${base.replace('http', 'ws')}/agent`, { version: '1.0.0', statusMs: 60_000 });
    await sim.pair(pc.code);
    sims.push(sim);
    assert.equal(sim.state?.update, null, 'пока ничего не раздаём — предложения нет');

    // Чужой выпуск раздавать нельзя
    assert.equal((await call('PUT', '/api/updates/rollout', { version: '1.6.0', auto: false })).status, 400);
    assert.throws(() => hall.setRollout('9.9.9', false), (e) => (e as HallError).code === 'RELEASE_BAD');

    assert.equal((await call('PUT', '/api/updates/rollout', { version: '1.5.0', auto: true })).status, 200);
    await tick();
    assert.deepEqual(sim.state?.update, { version: '1.5.0', size: good.size, sha256: good.sha256, signature: good.signature, auto: true });

    // Скачивание: только по ключу компьютера
    const key = sim.key!;
    const ok = await call('GET', '/api/pc-update/1.5.0', undefined, { 'X-Pc-Key': key, Authorization: '' });
    assert.equal(ok.status, 200);
    const bytes = Buffer.from(await ok.arrayBuffer());
    assert.equal(bytes.length, good.size);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), good.sha256);
    assert.equal((await call('GET', '/api/pc-update/1.5.0', undefined, { Authorization: '' })).status, 401, 'без ключа нельзя');
    assert.equal((await call('GET', '/api/pc-update/1.5.0', undefined, { 'X-Pc-Key': 'x'.repeat(40), Authorization: '' })).status, 401, 'чужой ключ нельзя');
    assert.equal((await call('GET', '/api/pc-update/1.6.0', undefined, { 'X-Pc-Key': key, Authorization: '' })).status, 404, 'не раздаваемую версию не отдаём');
    assert.equal((await call('GET', '/api/pc-update/1.0.0', undefined, { 'X-Pc-Key': key, Authorization: '' })).status, 404);

    // Отчёт компьютера виден кассиру
    const view = (await (await call('GET', '/api/updates')).json()) as { enabled: boolean; rollout: unknown; releases: Array<{ version: string; ok: boolean; path?: string }>; pcs: Array<{ version: string }> };
    assert.equal(view.enabled, true);
    assert.deepEqual(view.rollout, { version: '1.5.0', auto: true });
    assert.equal(view.releases.find((r) => r.version === '1.6.0')?.ok, false);
    assert.ok(view.releases.every((r) => r.path === undefined), 'путь на диске наружу не отдаём');
    assert.equal(view.pcs[0].version, '1.0.0');

    // Версия на компьютере сошлась — предложения нет; откат — раздача старой версии тем, у кого новее
    release(dir, '1.0.0');
    await call('PUT', '/api/updates/rollout', { version: '1.0.0', auto: false });
    await tick();
    assert.equal(sim.state?.update, null, 'на компьютере уже 1.0.0');
    await call('PUT', '/api/updates/rollout', { version: null, auto: false });
    assert.equal(hall.rollout, null);
  });

  test('обновление может ставить только администратор', async () => {
    const op = await call('POST', '/api/staff', { login: 'kassir', name: 'Кассир', password: 'kassir-1', role: 'operator' });
    assert.equal(op.status, 200);
    const t = ((await (await call('POST', '/api/login', { login: 'kassir', password: 'kassir-1' })).json()) as { token: string }).token;
    const r = await fetch(base + '/api/updates/rollout', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ version: null, auto: false }) });
    assert.equal(r.status, 403);
  });
});

describe('подпись выпуска сборкой', () => {
  test('скрипт сборки подписывает так, что касса принимает выпуск', async () => {
    const { spawnSync } = await import('node:child_process');
    const work = mkdtempSync(join(tmpdir(), 'tillo-sign-'));
    try {
      const exe = join(work, 'TilloPc.exe');
      writeFileSync(exe, Buffer.from('MZ fake program'));
      const pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const run = (env: Record<string, string>) =>
        spawnSync(process.execPath, ['scripts/sign-release.mjs', '--exe', exe, '--version', '2.3.4', '--out', join(work, 'release'), '--notes', 'проверка'], { env: { ...process.env, ...env }, encoding: 'utf8' });
      assert.equal(run({ RELEASE_SIGNING_KEY: '' }).status, 3, 'без ключа не подписывает');
      const r = run({ RELEASE_SIGNING_KEY: Buffer.from(pem).toString('base64') });
      assert.equal(r.status, 0, r.stderr);
      const up = new Updates(join(work, 'release'), pub);
      assert.equal(up.get('2.3.4')?.ok, true);
      // Чужой открытый ключ в кассе — выпуск не принимается
      const foreign = new Updates(join(work, 'release'), other.publicKey.export({ type: 'spki', format: 'pem' }).toString());
      assert.equal(foreign.get('2.3.4'), null);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});
