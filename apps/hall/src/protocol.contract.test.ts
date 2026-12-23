import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { lostFields, mergeShape, shapeOf, type Shape } from '../../../packages/contract/src/index.js';
import { Db } from './db.js';
import { Hall } from './hall.js';
import { PROTOCOL_VERSION, fromPcSchema } from './protocol.js';

/**
 * Договор кассы с программой на игровом ПК (contracts/hall-pc.json, учебник, глава 30). Программы ПК в клубах
 * обновляются не вместе с кассой: касса обязана понимать сообщения уже установленных версий и присылать им состояние
 * с прежними полями. Новые поля добавлять можно; убрать или сменить тип — только вместе с новым номером протокола.
 */
const FILE = fileURLToPath(new URL('../../../contracts/hall-pc.json', import.meta.url));
const RECORD = process.env.CONTRACT_RECORD === '1';
const contract = JSON.parse(readFileSync(FILE, 'utf8')) as { protocol: number; fromPc: Record<string, unknown>; state?: Shape };

test('касса понимает каждое сообщение программы ПК версии протокола 1', () => {
  assert.equal(PROTOCOL_VERSION, contract.protocol, 'новый номер протокола — и новые образцы в договоре, старые остаются');
  for (const [name, msg] of Object.entries(contract.fromPc)) {
    const r = fromPcSchema.safeParse(msg);
    assert.ok(r.success, `«${name}»: касса не понимает сообщение установленной программы ПК — ${r.success ? '' : JSON.stringify(r.error.issues)}`);
  }
});

test('состояние для компьютера не теряет полей: свободен, сессия, пауза, обслуживание', async () => {
  const MIN = 60_000;
  const clock = { t: Date.UTC(2026, 11, 22, 14, 0) };
  const db = new Db(':memory:');
  const hall = new Hall(db, { now: () => clock.t, tzOffsetMin: 300 });
  // Компьютеры на связи и подтверждают — здесь проверяется не связь, а то, что касса им шлёт
  hall.attach({ isOnline: () => true, push: async () => true, drop: () => {} });
  hall.setClubName('Arena');
  hall.setBrand({ mark: 'teal-', accent: '#1fa3a3', logo: null });
  hall.setTariff({ hourlyRate: 12_000 });
  const [a, b, c] = ['ПК 1', 'ПК 2', 'ПК 3'].map((name) => hall.addPc({ name, zone: 'Общий' }).id);
  hall.openShift({ cashStart: 0, operator: 'Дильшод' });
  const purchase = { mode: 'time' as const, minutes: 60 };
  const s = await hall.startSession({ pcId: b, guestName: 'Азиз', purchase, payment: { cash: hall.quote('Общий', purchase).amount }, operator: 'Дильшод' });
  const p = await hall.startSession({ pcId: c, guestName: 'Бек', purchase, payment: { cash: hall.quote('Общий', purchase).amount }, operator: 'Дильшод' });
  clock.t += 5 * MIN;
  await hall.pauseSession(p.id, 'Дильшод');
  // Без лимита — с наигранной суммой
  const d = hall.addPc({ name: 'ПК 4', zone: 'Общий' }).id;
  await hall.startSession({ pcId: d, operator: 'Дильшод' });
  clock.t += 5 * MIN;
  const states = [hall.stateFor(d), hall.stateFor(a), hall.stateFor(b), hall.stateFor(c)];
  hall.setService(a, true, 'Дильшод');
  states.push(hall.stateFor(a));
  assert.ok(s.id);
  const shape = states.map((x) => shapeOf(JSON.parse(JSON.stringify(x)))).reduce((x, y) => mergeShape(x, y));
  if (RECORD) {
    writeFileSync(FILE, JSON.stringify({ ...contract, state: shape }, null, 2) + '\n');
    return;
  }
  assert.ok(contract.state, 'форма состояния не записана: CONTRACT_RECORD=1 npm test');
  for (const x of states) assert.deepEqual(lostFields(contract.state!, JSON.parse(JSON.stringify(x)), 'state'), [], 'установленные программы ПК читают это поле');
  db.close();
});
