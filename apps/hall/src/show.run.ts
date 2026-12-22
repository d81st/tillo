import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { seaUi } from './sea.js';
import { startShow } from './show.js';

/** Свой порт: настоящая касса на 4780 может работать на этом же компьютере */
const DEMO_PORT = 4790;

/** Показ кассы владельцу клуба: `TilloKassa.exe --demo` или ярлык «Касса Tillo — показ». Закрыли окно — показ закончен */
export async function runDemo(): Promise<void> {
  const port = Number(process.env.HALL_PORT ?? DEMO_PORT);
  const url = `http://127.0.0.1:${port}`;
  console.log('Касса Tillo — показ. Готовим зал: 40 компьютеров, гости, бар и брони придуманы.');
  const ui = seaUi();
  try {
    await startShow({ port, host: '127.0.0.1', demo: true, ...(ui ? { ui } : { uiDir: join(dirname(fileURLToPath(import.meta.url)), '..', 'app', 'dist') }) });
  } catch (err) {
    if ((err as { code?: string }).code !== 'EADDRINUSE') throw err;
    // Ярлык нажали второй раз: показ уже идёт (или ещё заполняется — подождём) — просто открываем его экран
    let ready = await isShow(url);
    for (let i = 0; i < 15 && !ready; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      ready = await isShow(url);
    }
    if (!ready) {
      console.error(`Порт ${port} занят другой программой — показ не запустился.`);
      process.exit(1);
    }
    openScreen(url);
    process.exit(0);
  }
  console.log(`Готово: ${url}\nВойти можно кнопкой на экране. Не закрывайте это окно, пока идёт показ: закроете — зал исчезнет.`);
  openScreen(url);
}

async function isShow(url: string): Promise<boolean> {
  try {
    const s = (await (await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(3000) })).json()) as { demo?: unknown };
    return !!s.demo;
  } catch {
    return false;
  }
}

/** Экран показа — отдельным окном Edge, как у запасного ярлыка кассы; Edge нет — браузером по умолчанию. HALL_NO_OPEN=1 — не открывать (проверки) */
function openScreen(url: string): void {
  if (process.platform !== 'win32' || process.env.HALL_NO_OPEN === '1') return;
  const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles].map((d) => join(d ?? '', 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find((p) => existsSync(p));
  const child = edge ? spawn(edge, [`--app=${url}`, '--window-size=1440,900'], { detached: true, stdio: 'ignore' }) : spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' });
  child.on('error', () => console.log(`Откройте в браузере: ${url}`));
  child.unref();
}
