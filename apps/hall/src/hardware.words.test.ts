import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullVolumes, hardwareChange, hardwareLine, heatOf } from '../app/src/shared/hardware.js';

const PC = { cpu: 'Intel(R) Core(TM) i5-12400F', gpu: 'NVIDIA GeForce RTX 3060', ramMb: 16_384, disks: [{ name: 'SSD', gb: 1000 }, { name: 'SSD', gb: 1000 }] };

test('железо и замена — словами', () => {
  assert.equal(hardwareLine(PC), 'Core i5-12400F · GeForce RTX 3060 · 16 ГБ памяти · SSD, 1000 ГБ · SSD, 1000 ГБ');
  assert.equal(hardwareLine({ cpu: '', gpu: '', ramMb: 0, disks: [] }), '');
  assert.deepEqual(hardwareChange(PC, PC), []);
  assert.deepEqual(hardwareChange(PC, { ...PC, gpu: 'NVIDIA GeForce GT 710', ramMb: 12_800 }), ['Видеокарта: GeForce RTX 3060 → GeForce GT 710', 'Память: 16 ГБ → 12,5 ГБ']);
  assert.deepEqual(hardwareChange(PC, { ...PC, disks: [PC.disks[0], { name: 'HDD', gb: 500 }] }), ['Нет диска: SSD, 1000 ГБ', 'Новый диск: HDD, 500 ГБ']);
  assert.deepEqual(hardwareChange({ ...PC, gpu: '', disks: [] }, PC), [], 'раньше не знали — это не замена');
});

test('перегрев и полный диск', () => {
  const s = { gpu: 60, disk: 40, volumes: [{ name: 'C:', freeGb: 100, gb: 900 }] };
  assert.deepEqual([heatOf(s), heatOf(null), heatOf({ ...s, gpu: null, disk: null }), fullVolumes(s)], [null, null, null, []]);
  assert.deepEqual(heatOf({ ...s, gpu: 87, disk: 90 }), { what: 'видеокарта', celsius: 87 });
  assert.deepEqual(heatOf({ ...s, gpu: null, disk: 70 }), { what: 'диск', celsius: 70 });
  assert.deepEqual(fullVolumes({ ...s, volumes: [{ name: 'C:', freeGb: 5, gb: 900 }, { name: 'R:', freeGb: 0, gb: 1 }] }).map((v) => v.name), ['C:']);
});
