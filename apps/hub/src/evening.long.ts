import { describe } from 'node:test';
import { evening } from './api-tests/evening.js';
import { onlineEvening } from './api-tests/evening.online.js';
import { tradeDay, type Trade } from './api-tests/evening.trades.js';
import { runTests, setupApi, test } from './api-tests/kit.js';

/**
 * Случайные вечера подольше (учебник, глава 62): WHAT=club,cafe,shop,hotel,salon,school,tournaments,online SEEDS=1,2,3 STEPS=100 npm run evening
 * База — TEST_DATABASE_URL, создаётся заново. Не сошлось — в ошибке SEED: с ним вечер повторится тем же порядком действий.
 */
const list = (v: string | undefined, usual: string) => (v ?? usual).split(',');
const steps = Number(process.env.STEPS ?? 100);

describe('случайные вечера', () => {
  setupApi();
  let n = 0;
  for (const what of list(process.env.WHAT, 'club,cafe,shop,hotel,salon,school,tournaments,online')) {
    for (const seed of list(process.env.SEEDS, String(Date.now() % 100_000))) {
      test(n++, `${what}, SEED=${seed}`, async () => {
        const done = what === 'online' ? await onlineEvening(Number(seed), steps) : what === 'club' ? (await evening(Number(seed), steps)).done : await tradeDay(what as Trade, Number(seed), steps);
        console.log(what, seed, JSON.stringify(done));
      });
    }
  }
  runTests();
});
