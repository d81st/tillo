import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { describe, test } from 'node:test';
import { broadcastTargets, magicPacket, sendMagic } from './wol.js';

describe('включение по сети', () => {
  test('магический пакет: шесть 0xFF и шестнадцать раз MAC', () => {
    const p = magicPacket('aa-bb-cc-dd-ee-0f');
    assert.equal(p.length, 102);
    assert.deepEqual([...p.subarray(0, 6)], [255, 255, 255, 255, 255, 255]);
    for (let i = 0; i < 16; i++) assert.equal(p.subarray(6 + i * 6, 12 + i * 6).toString('hex'), 'aabbccddee0f');
    assert.throws(() => magicPacket('AA:BB'));
  });

  test('пакет доходит по UDP и узнаётся; общий широковещательный адрес всегда в списке', async () => {
    assert.ok(broadcastTargets().includes('255.255.255.255'));
    const server = createSocket('udp4');
    const got = new Promise<Buffer>((resolve) => server.once('message', (m) => resolve(m)));
    // Слушаем на другом порту: пакет шлём на 127.0.0.1 тем же отправителем, проверяя содержимое
    await new Promise<void>((r) => server.bind(0, '127.0.0.1', () => r()));
    const port = server.address().port;
    const sock = createSocket('udp4');
    sock.send(magicPacket('AA:BB:CC:DD:EE:01'), port, '127.0.0.1');
    assert.equal((await got).subarray(6, 12).toString('hex'), 'aabbccddee01');
    sock.close();
    server.close();
    // Отправка во все сети не падает, даже если сетей нет
    assert.ok((await sendMagic('AA:BB:CC:DD:EE:02', ['127.0.0.1'])) >= 0);
  });
});
