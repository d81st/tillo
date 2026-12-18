import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { AgentHub } from './agents.js';
import { cashierAddresses } from './api.js';
import { Db } from './db.js';
import { HallError } from './errors.js';
import { Hall } from './hall.js';
import { SimPc } from './sim.js';

/**
 * Сеть зала: компьютеры по Wi-Fi касса не принимает, пока администратор не разрешит (кабель надёжнее);
 * старые версии программы (не говорят, чем подключены) принимаются как раньше; обрывы связи считаются за день.
 */

const until = async (cond: () => boolean, ms = 2000) => {
  for (let t = 0; t < ms && !cond(); t += 20) await new Promise((r) => setTimeout(r, 20));
  assert.ok(cond(), 'не дождались');
};

async function hallWithHub() {
  const clock = { t: Date.UTC(2026, 10, 23, 10, 0) };
  const hall = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  const hub = new AgentHub(hall, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 1000 });
  const port = await hub.listen(0, '127.0.0.1');
  return { clock, hall, hub, url: `ws://127.0.0.1:${port}/agent` };
}

test('по Wi-Fi компьютер не принимается, пока Wi-Fi не разрешён; код при этом не тратится', async () => {
  const { hall, hub, url } = await hallWithHub();
  try {
    assert.equal(hall.wifiAllowed, false, 'по умолчанию Wi-Fi выключен');
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const wifi = new SimPc(url, { net: 'wifi' });
    await assert.rejects(wifi.pair(pc.code), /WIFI_OFF/);
    assert.match(wifi.lastError!.message, /подключите сетевой кабель/);
    assert.equal(hall.snapshot()[0].paired, false);

    // Тот же код по кабелю подходит — он не сгорел на попытке по Wi-Fi
    const cable = new SimPc(url, { net: 'cable' });
    await cable.pair(pc.code);
    let view = hall.snapshot()[0];
    assert.deepEqual([view.online, view.net, view.wifiRefused], [true, 'cable', false]);
    const key = cable.key!;
    cable.close();
    await until(() => !hub.isOnline(pc.id));

    // Кабель выдернули, ПК ушёл на Wi-Fi: касса не принимает, на карте пометка
    const sameOnWifi = new SimPc(url, { net: 'wifi' });
    await assert.rejects(sameOnWifi.connect(key), /WIFI_OFF/);
    view = hall.snapshot()[0];
    assert.deepEqual([view.online, view.wifiRefused, view.paired], [false, true, true], 'ключ не отозван — вернут кабель, и всё заработает');

    // Администратор разрешил Wi-Fi — тот же ПК принимается, на карте видно, что он по Wi-Fi
    hall.setWifiAllowed(true, 'Админ');
    await sameOnWifi.connect(key);
    view = hall.snapshot()[0];
    assert.deepEqual([view.online, view.net, view.wifiRefused], [true, 'wifi', false]);
    assert.ok(hall.events(10).some((e) => e.kind === 'network.wifi'));

    // Запрет снова: подключённый по Wi-Fi не обрывается (у гостя может идти игра), действует со следующего раза
    hall.setWifiAllowed(false, 'Админ');
    assert.equal(hub.isOnline(pc.id), true);
    sameOnWifi.close();
  } finally {
    await hub.close();
  }
});

test('старая версия программы (не говорит, чем подключена) принимается как раньше', async () => {
  const { hall, hub, url } = await hallWithHub();
  try {
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const old = new SimPc(url);
    await old.pair(pc.code);
    assert.deepEqual([hall.snapshot()[0].online, hall.snapshot()[0].net], [true, null]);
    old.close();
  } finally {
    await hub.close();
  }
});

test('обрывы связи за день: считаются по компьютеру, с новым днём клуба — заново', async () => {
  const { clock, hall, hub, url } = await hallWithHub();
  try {
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const sim = new SimPc(url, { net: 'cable' });
    await sim.pair(pc.code);
    for (let i = 1; i <= 3; i++) {
      sim.close();
      await until(() => !hub.isOnline(pc.id));
      assert.equal(hall.snapshot()[0].drops, i);
      await sim.connect();
    }
    // Полночь по Ташкенту (UTC+5): новый день — счёт с нуля
    clock.t = Date.UTC(2026, 10, 23, 19, 1);
    assert.equal(hall.snapshot()[0].drops, 0);
    sim.close();
  } finally {
    await hub.close();
  }
});

test('адреса кассы: только сеть клуба, Wi-Fi у самой кассы виден по имени адаптера', () => {
  const list = cashierAddresses({
    'Ethernet': [{ address: '192.168.1.10', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '', cidr: null }],
    'Беспроводная сеть': [{ address: '192.168.1.11', family: 'IPv4', internal: false, netmask: '255.255.255.0', mac: '', cidr: null }],
    'Loopback': [{ address: '127.0.0.1', family: 'IPv4', internal: true, netmask: '255.0.0.0', mac: '', cidr: null }],
    'APIPA': [{ address: '169.254.3.4', family: 'IPv4', internal: false, netmask: '255.255.0.0', mac: '', cidr: null }],
  });
  assert.deepEqual(list, [
    { name: 'Ethernet', address: '192.168.1.10', wifi: false },
    { name: 'Беспроводная сеть', address: '192.168.1.11', wifi: true },
  ]);
});

test('снимок экрана: выключен — отказ без запроса к ПК; включён — картинка; выключили — ПК сам перестаёт отвечать снимками', async () => {
  const { hall, hub, url } = await hallWithHub();
  try {
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const sim = new SimPc(url, { net: 'cable' });
    await sim.pair(pc.code);
    assert.equal(hall.screenshotsAllowed, false, 'по умолчанию выключено');
    await assert.rejects(hub.screenshot(pc.id), (e: HallError) => e.code === 'SHOTS_OFF');

    hall.setScreenshotsAllowed(true, 'Админ');
    await sim.until(() => sim.state?.screenshots === true);
    const shot = await hub.screenshot(pc.id);
    assert.equal(shot.mime, 'image/svg+xml');
    assert.match(Buffer.from(shot.data, 'base64').toString(), /ПК 1/);
    assert.ok(hall.events(5).some((e) => e.kind === 'screenshots.allow'));

    // Большой пакет до ключа — чужая программа: соединение закрывается
    const stranger = new WebSocket(url);
    const code = await new Promise<number>((resolve) => {
      stranger.on('open', () => stranger.send('x'.repeat(20_000)));
      stranger.on('close', (c) => resolve(c));
    });
    assert.equal(code, 4004);
  } finally {
    await hub.close();
  }
});

test('снимок экрана: компьютер не на связи или не ответил — понятная ошибка', async () => {
  const { hall, hub } = await hallWithHub();
  try {
    hall.setScreenshotsAllowed(true, 'Админ');
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    await assert.rejects(hub.screenshot(pc.id), (e: HallError) => e.code === 'OFFLINE');
  } finally {
    await hub.close();
  }
  // Старая программа молчит на shot — касса не ждёт вечно
  const clock = { t: Date.UTC(2026, 10, 23, 10, 0) };
  const hall2 = new Hall(new Db(':memory:'), { now: () => clock.t, tzOffsetMin: 300 });
  const hub2 = new AgentHub(hall2, { ackTimeoutMs: 250, pingMs: 60_000, helloTimeoutMs: 1000, shotTimeoutMs: 200 });
  const port = await hub2.listen(0, '127.0.0.1');
  try {
    hall2.setScreenshotsAllowed(true, 'Админ');
    const pc = hall2.addPc({ name: 'ПК 2', zone: '' });
    const old = new SimPc(`ws://127.0.0.1:${port}/agent`, { silentShots: true });
    await old.pair(pc.code);
    await assert.rejects(hub2.screenshot(pc.id), (e: HallError) => e.code === 'SHOT_TIMEOUT');
    old.close();
  } finally {
    await hub2.close();
  }
});

test('звук: выключенный держится до конца сессии, у следующего гостя обычный; громкость — командой', async () => {
  const { hall, hub, url } = await hallWithHub();
  try {
    hall.setTariff({ hourlyRate: 12_000 });
    hall.openShift({ cashStart: 0, operator: 'Админ' });
    const pc = hall.addPc({ name: 'ПК 1', zone: '' });
    const sim = new SimPc(url, { net: 'cable', statusMs: 50 });
    await sim.pair(pc.code);
    assert.throws(() => hall.setMuted(pc.id, true, 'Админ'), (e: HallError) => e.code === 'NO_SESSION');

    const s = await hall.startSession({ pcId: pc.id, guestName: 'Тимур', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Админ' });
    hall.setMuted(pc.id, true, 'Админ');
    await sim.until(() => sim.state?.muted === true);
    assert.equal(hall.snapshot()[0].muted, true);
    await until(() => hub.reported(pc.id)?.sound?.muted === true);

    assert.equal(await hub.volume(pc.id, 30), true);
    assert.equal(sim.volume, 30);
    await until(() => hub.reported(pc.id)?.sound?.volume === 30);

    // Сессия закончилась — следующий гость со звуком
    await hall.stopSession(s.id, { refundTo: 'cash', operator: 'Админ' });
    await sim.until(() => sim.state?.muted === false);
    await hall.startSession({ pcId: pc.id, guestName: 'Бек', purchase: { mode: 'time', minutes: 60 }, payment: { cash: 12_000 }, operator: 'Админ' });
    assert.equal(hall.stateFor(pc.id).muted, false);
    assert.ok(hall.events(10).some((e) => e.kind === 'pc.mute'));
    sim.close();
  } finally {
    await hub.close();
  }
});
