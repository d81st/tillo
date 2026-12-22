import { For, Show } from 'solid-js';
import { Button, Card, Note } from '../../shared/ui';
import { ALERTS, type AlertKind } from '../alerts/alerts';
import { play, saveSoundPrefs, soundPrefs } from '../alerts/sound';

const TITLE: Record<AlertKind, { title: string; text: string }> = {
  call: { title: 'Гость зовёт администратора', text: 'Нажал «Позвать» на своём компьютере' },
  lost: { title: 'Пропала связь', text: 'С компьютером, за которым играют, или с сервером зала' },
  end: { title: 'Время вышло', text: 'Купленное время закончилось, компьютер закрылся' },
  self: { title: 'Гость сел сам', text: 'Вошёл своим логином, без кассира' },
};

/** О чём касса звонит. Настройка этого компьютера, а не всей кассы; кнопка в шапке выключает звук целиком */
export function SoundsCard() {
  const toggle = (kind: AlertKind, on: boolean) => {
    const p = soundPrefs();
    saveSoundPrefs({ ...p, off: on ? p.off.filter((k) => k !== kind) : [...p.off, kind] });
  };
  return (
    <Card title="Звуки кассы" class="max-w-xl">
      <div class="space-y-3 p-4">
        <For each={ALERTS}>
          {(kind) => (
            <div class="flex items-center gap-3">
              <label class="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input type="checkbox" class="size-5 shrink-0 accent-(--color-accent)" checked={!soundPrefs().off.includes(kind)} onChange={(e) => toggle(kind, e.currentTarget.checked)} />
                <span class="min-w-0">
                  <span class="block text-sm font-semibold">{TITLE[kind].title}</span>
                  <span class="block text-[12px] text-muted">{TITLE[kind].text}</span>
                </span>
              </label>
              <Button size="sm" onClick={() => void play(kind)} aria-label={`Послушать: ${TITLE[kind].title}`}>
                Послушать
              </Button>
            </div>
          )}
        </For>
        <Show when={soundPrefs().on} fallback={<Note tone="warn">Звук выключен кнопкой в шапке — касса молчит, пока его не включат.</Note>}>
          <Note>Настройка действует на этом компьютере. Выключить всё сразу — кнопка с динамиком вверху.</Note>
        </Show>
      </div>
    </Card>
  );
}
