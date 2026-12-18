import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { DISCOVERY_ASK, startDiscovery, type DiscoveryReply } from './discovery.js';

/** Запрос на кассу и ответы за timeoutMs */
function ask(port: number, payload: string, timeoutMs = 300): Promise<DiscoveryReply[]> {
  const sock = createSocket('udp4');
  const got: DiscoveryReply[] = [];
  sock.on('message', (m) => got.push(JSON.parse(m.toString('utf8'))));
  return new Promise((resolve) => {
    sock.bind(0, '127.0.0.1', () => {
      sock.send(payload, port, '127.0.0.1');
      setTimeout(() => sock.close(() => resolve(got)), timeoutMs);
    });
  });
}

test('касса отвечает на поиск в сети портом и названием клуба, на мусор — молчит', async () => {
  let club = 'Arena';
  const d = await startDiscovery({ httpPort: 4780, club: () => club, udpPort: 0, host: '127.0.0.1' });
  try {
    const [first] = await ask(d.port, DISCOVERY_ASK);
    assert.deepEqual({ ...first, id: undefined }, { t: 'tillo-hall', v: 1, port: 4780, club: 'Arena', id: undefined });
    assert.match(first.id, /^[0-9a-f-]{36}$/);
    club = 'Arena 2';
    const [second] = await ask(d.port, `${DISCOVERY_ASK}\n`);
    assert.equal(second.club, 'Arena 2', 'название — текущее');
    // Номер запуска один на все ответы: ПК с несколькими сетями поймёт, что касса одна
    assert.equal(second.id, first.id);
    assert.deepEqual(await ask(d.port, 'hello'), []);
    assert.deepEqual(await ask(d.port, 'x'.repeat(100)), []);
  } finally {
    await d.close();
  }
});
