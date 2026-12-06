// Сквозная проверка дня игрового клуба в настоящем браузере: смена → стол → бар на столе → оплата с долгом → бар с пульта →
// погашение долга → сдача смены → отчёт. Цифры известны заранее и сверяются на экране.
//   BASE=http://localhost:3100 DB=postgresql://postgres:postgres@localhost:5432/gameclub_test node scripts/e2e/club-day.mjs
// Нужны: запущенный сервер с проверочной базой (в ней суперадмин root / root-password-1), Playwright (PLAYWRIGHT_DIR), psql (для сдвига времени стола).
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { setup } from './setup.mjs';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_DIR ?? 'playwright');
const BASE = process.env.BASE ?? 'http://localhost:3100';
const DB = process.env.DB ?? 'postgresql://postgres:postgres@localhost:5432/gameclub_test';
const SHOTS = process.env.SHOTS ?? '/tmp/e2e-shots';
mkdirSync(SHOTS, { recursive: true });
const s = await setup({ base: BASE });
const browser = await chromium.launch();
const results = [];
const fmt = (n) => n.toLocaleString('ru-RU').replace(/ | /g, ' ');

async function session(login, pass, width = 1440) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login`);
  await p.fill('input[autocomplete="username"]', login);
  await p.fill('input[type="password"]', pass);
  await p.keyboard.press('Enter');
  await p.waitForSelector('text=Пульт', { timeout: 15000 });
  return p;
}
async function step(name, p, fn) {
  try {
    await fn();
    results.push([true, name]);
    console.log(`✓ ${name}`);
  } catch (e) {
    results.push([false, name]);
    console.log(`✗ ${name}\n   ${String(e.message).split("\n").slice(0, 4).join(" / ")}`);
    await p.screenshot({ path: `${SHOTS}/fail-${results.length}.png` }).catch(() => {});
  }
}
const dialog = (p) => p.locator('[role="dialog"]').last();
const text = async (p) => (await p.locator('body').innerText()).replace(/ | /g, ' ');
const expectText = async (p, re, what) => {
  const t = await text(p);
  if (!re.test(t)) throw new Error(`на экране нет «${what}»`);
};

const op = await session(s.opUser, s.opPass);
await step('Касса открывает смену с 100 000 в кассе', op, async () => {
  await op.getByRole('button', { name: 'Открыть смену' }).first().click();
  await dialog(op).locator('input').first().fill('100000');
  await dialog(op).getByRole('button', { name: 'Открыть смену' }).click();
  await op.waitForSelector('text=Смена открыта', { timeout: 10000 }).catch(() => op.waitForTimeout(1000));
  await expectText(op, /открыта/, 'смена открыта');
});

await step('Старт стола 1 без лимита', op, async () => {
  await op.getByRole('button', { name: 'Старт' }).first().click();
  await dialog(op).getByRole('button', { name: 'Начать' }).click();
  await op.waitForSelector('text=Закрыть', { timeout: 10000 });
});

await step('Бар на столе: Cola 10 000 попадает в счёт стола', op, async () => {
  await op.getByRole('button', { name: 'Бар' }).first().click();
  await dialog(op).getByText('Cola').first().click();
  await dialog(op).getByRole('button', { name: /Добавить · 10 000/ }).click();
  await op.waitForTimeout(1000);
});

const adm = await session(s.admUser, s.admPass);
await step('Администратор закрывает стол: час (60 000) + бар (10 000) = 70 000; 50 000 наличными, 20 000 в долг клиенту', adm, async () => {
  // Час играют ровно: сдвигаем старт в базе (проверочная база), чтобы цифры не зависели от скорости проверки
  execFileSync('psql', [DB, '-qc', `UPDATE sessions SET started_at = now() - interval '59 minutes 30 seconds' WHERE business_id = ${s.business.id} AND status = 'active'`]);
  await adm.goto(`${BASE}/`);
  await adm.getByRole('button', { name: 'Закрыть' }).first().click();
  await expectText(adm, /Итого к оплате\s*70 000 сум/, 'Итого к оплате 70 000 сум');
  await dialog(adm).getByText('Смешанно', { exact: true }).click();
  await dialog(adm).locator('input').first().fill('50000');
  await expectText(adm, /Остаток 20 000 сум уйдёт в долг/, 'остаток 20 000 уйдёт в долг');
  await dialog(adm).getByPlaceholder(/клиент|имя|телефон/i).first().fill('Должник');
  await dialog(adm).getByText('Должник Е2Е').first().click();
  await dialog(adm).getByRole('button', { name: /^Принять/ }).click();
  await adm.waitForTimeout(1500);
  await expectText(adm, /Свободен/, 'стол освободился');
});

await step('Продажа бара с пульта: Cola 10 000 наличными', op, async () => {
  await op.goto(`${BASE}/`);
  await op.waitForSelector('text=БЫСТРАЯ ПРОДАЖА');
  await op.getByText('Cola').first().click();
  await op.waitForTimeout(500);
  await op.getByText(/Корзина · 1 шт/).click();
  await op.waitForTimeout(700);
  await dialog(op).getByRole('button', { name: /^Продать · 10 000/ }).click();
  await op.waitForTimeout(1200);
  await expectText(op, /Корзина пуста|БЫСТРАЯ ПРОДАЖА/, 'продажа прошла');
});

await step('Долги: клиент должен 20 000', adm, async () => {
  await adm.goto(`${BASE}/debtors`);
  await adm.waitForTimeout(1500);
  await expectText(adm, /Должник Е2Е/, 'Должник Е2Е в списке должников');
  await expectText(adm, /20 000/, 'долг 20 000');
  await adm.getByRole('button', { name: 'Оплата' }).first().click();
  await adm.getByText('Оплата долга').waitFor({ timeout: 8000 });
  await adm.waitForTimeout(800);
  await adm.getByText('Весь остаток', { exact: true }).click();
  await adm.getByRole('button', { name: 'Принять', exact: true }).click();
  await adm.waitForTimeout(1500);
  await adm.goto(`${BASE}/debtors`);
  await adm.waitForTimeout(1200);
  await expectText(adm, /Долг\s*0 сум|нет должников|Должников нет/i, 'долгов не осталось');
});

await step('Сдача смены: в кассе 180 000 (100 000 + 50 000 + 10 000 бар + 20 000 погашение долга)', op, async () => {
  await op.goto(`${BASE}/shift`);
  await op.waitForTimeout(1500);
  const t = await text(op);
  const shown = t.match(/Должно быть в кассе\s*([\d ]+) сум/)?.[1]?.replace(/ /g, '');
  if (shown !== '180000') throw new Error(`«Должно быть в кассе» показывает ${shown}, ждали 180000`);
  await expectText(op, /ВЫРУЧКА\s*80 000 сум/, 'выручка 80 000 (время 60 000 + бар 20 000)');
  await op.getByRole('button', { name: 'Закрыть смену' }).click();
  await op.waitForTimeout(800);
  await expectText(op, /Наличных должно быть\s*180 000 сум/, 'в окне сдачи «Наличных должно быть 180 000»');
  await dialog(op).locator('input').first().fill('180000');
  await dialog(op).getByText('Всё сходится', { exact: true }).click();
  await op.waitForTimeout(400);
  await dialog(op).getByRole('button', { name: /Закрыть смену|Сдать/ }).last().click();
  await op.waitForTimeout(1800);
  await expectText(op, /Смена закрыта|закрыта/, 'смена закрыта');
});

await step('Отчёты: выручка 80 000, прибыль 68 000, 2 чека, наличные 80 000', adm, async () => {
  await adm.goto(`${BASE}/reports`);
  await adm.waitForTimeout(2000);
  const t = await text(adm);
  await expectText(adm, /Выручка\s*80 000 сум/, 'выручка 80 000');
  await expectText(adm, /Чистая прибыль\s*68 000 сум/, 'чистая прибыль 68 000 (80 000 − себестоимость двух Cola 12 000)');
  await expectText(adm, /Чеков\s*2\b/, '2 чека');
  await expectText(adm, /Чистые наличные\s*80 000 сум/, 'чистые наличные 80 000 (50 000 + бар 10 000 + погашение долга 20 000)');
  await adm.screenshot({ path: `${SHOTS}/report.png` });
});

await browser.close();
const bad = results.filter(([ok]) => !ok).length;
console.log(`\nШагов: ${results.length}, не прошло: ${bad}`);
process.exit(bad ? 1 : 0);
