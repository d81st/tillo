import assert from 'node:assert/strict';
import { test } from 'node:test';
import { childArgv, planRestart, runWatch, FAST_LIMIT, RESTART_PAUSE_MS, STABLE_MS } from './watch.js';

test('аргументы кассы — те же, без --watch', () => {
  assert.deepEqual(
    childArgv(['node', '/hall/src/main.ts', '--watch'], ['--import', 'tsx']),
    ['--import', 'tsx', '/hall/src/main.ts'],
  );
});

test('долгий запуск поднимается снова через 2 секунды, счётчик падений сброшен', () => {
  assert.deepEqual(planRestart(STABLE_MS, 3), { again: true, pauseMs: RESTART_PAUSE_MS, fastCrashes: 0 });
});

test('пять мгновенных падений подряд — сторож останавливается', () => {
  let fast = 0;
  let last = planRestart(100, fast);
  for (let i = 1; i < FAST_LIMIT; i++) {
    last = planRestart(100, fast);
    assert.equal(last.again, true);
    fast = last.fastCrashes;
  }
  last = planRestart(100, fast);
  assert.equal(last.again, false);
  assert.equal(last.fastCrashes, FAST_LIMIT);
});

test('сторож поднимает упавшую кассу и не поднимает, когда остановили его самого', async () => {
  const pauses: number[] = [];
  let n = 0;
  const result = await runWatch({
    now: () => 0,
    isStopping: () => n >= 2,
    sleep: async (ms) => {
      pauses.push(ms);
    },
    log: () => {},
    start: () => ({
      kill: () => {},
      exited: Promise.resolve(++n === 1 ? 1 : 0),
    }),
  });
  assert.equal(result, 'stopped');
  assert.deepEqual(pauses, [RESTART_PAUSE_MS]);
});
