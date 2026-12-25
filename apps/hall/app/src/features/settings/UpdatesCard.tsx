import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { get, put } from '../../shared/api';
import { Button, Card, Confirm, Note, Select, useAction, useToast } from '../../shared/ui';
import type { UpdatesInfo } from '../../shared/types';

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} МБ`;

const stateText = (u: NonNullable<UpdatesInfo['pcs'][number]['update']>) =>
  u.state === 'staged' ? `Скачано и проверено ${u.version} — ставится при перезапуске` : u.state === 'failed' ? `Не поставилось: ${u.error ?? 'ошибка'}` : `Стоит ${u.version}`;

/**
 * Обновление программы на игровых ПК без выезда. Выпуск — два файла от сборки в папке «updates» рядом с базой кассы; касса принимает
 * только подписанные нашим ключом. Старую версию выбрать — это откат. Автоматических обновлений нет: раздача идёт только по кнопке.
 */
export function UpdatesCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [info, setInfo] = createSignal<UpdatesInfo | null>(null);
  const [version, setVersion] = createSignal('');
  const [auto, setAuto] = createSignal(false);
  const [confirm, setConfirm] = createSignal(false);

  const load = () => get<UpdatesInfo>('/updates').then(setInfo).catch(toast.error);
  onMount(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    onCleanup(() => clearInterval(t));
  });

  const ready = () => info()?.releases.filter((r) => r.ok) ?? [];
  const chosen = () => ready().find((r) => r.version === version());
  const rolling = () => info()?.rollout?.version ?? null;

  const start = () =>
    run(async () => {
      const v = version();
      await put('/updates/rollout', { version: v, auto: auto() });
      setConfirm(false);
      toast.ok(auto() ? `Раздача ${v}: свободные компьютеры обновятся сами` : `Раздача ${v} началась: компьютеры скачают её и поставят при перезапуске`);
      await load();
    });
  const stop = () =>
    run(async () => {
      await put('/updates/rollout', { version: null, auto: false });
      toast.ok('Раздача остановлена');
      await load();
    });

  return (
    <Show when={info()}>
      {(i) => (
        <Card title="Обновление программы на ПК" class="max-w-xl">
          <div class="space-y-3 p-4">
            <Show
              when={i().enabled}
              fallback={<Note tone="warn">В эту кассу не зашит ключ проверки выпусков — обновлять компьютеры отсюда нельзя. Ключ вносится при сборке кассы (см. docs/PC_CLUB_LAUNCH.md, «Ключи подписи»).</Note>}
            >
              <Note>
                Положите выпуск (файлы <span class="num">TilloPc-версия.exe</span> и <span class="num">.release.json</span> от сборки) в папку <span class="num">{i().dir}</span>. Касса проверяет подпись и целостность; неподписанное и подменённое не раздаётся. Сами компьютеры ничего не обновляют — только по вашей кнопке.
              </Note>
              <Show when={i().releases.length > 0} fallback={<div class="text-sm text-muted">Выпусков в папке пока нет.</div>}>
                <ul class="divide-y divide-border rounded-[12px] border border-border">
                  <For each={i().releases}>
                    {(r) => (
                      <li class="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                        <div class="min-w-0">
                          <div class="font-bold">
                            {r.version}{' '}
                            <Show when={rolling() === r.version}>
                              <span class="ml-1 text-[12px] font-semibold text-in">раздаётся</span>
                            </Show>
                          </div>
                          <Show when={r.notes}>
                            <div class="text-[12px] text-muted">{r.notes}</div>
                          </Show>
                          <Show when={!r.ok}>
                            <div class="text-[12px] text-out">{r.problem}</div>
                          </Show>
                        </div>
                        <div class="num shrink-0 text-[12px] text-muted">{r.ok ? mb(r.size) : 'нельзя'}</div>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <Show when={ready().length > 0}>
                <div class="space-y-2">
                  <div class="flex flex-wrap items-center gap-2">
                    <Select class="max-w-48" value={version()} onValue={setVersion} aria-label="Версия">
                      <option value="">Выберите версию</option>
                      <For each={ready()}>{(r) => <option value={r.version}>{r.version}</option>}</For>
                    </Select>
                    <Button variant="primary" disabled={!chosen()} onClick={() => setConfirm(true)}>
                      Раздать
                    </Button>
                    <Show when={rolling()}>
                      <Button variant="ghost" busy={busy()} onClick={() => void stop()}>
                        Остановить раздачу
                      </Button>
                    </Show>
                  </div>
                  <label class="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={auto()} onChange={(e) => setAuto(e.currentTarget.checked)} />
                    Ставить сразу, когда компьютер свободен (иначе — при следующем включении)
                  </label>
                  <div class="text-[12px] text-faint">Выбрать версию старше установленной — откат на прежнюю.</div>
                </div>
              </Show>
              <Show when={i().pcs.length > 0}>
                <div class="rounded-[12px] border border-border px-3 py-1 text-sm">
                  <For each={i().pcs}>
                    {(p) => (
                      <div class="flex items-center justify-between gap-3 py-1">
                        <span class="font-semibold">{p.name}</span>
                        <span class="num text-[12px] text-muted">
                          {p.online ? '' : 'не на связи · '}
                          {p.version || '—'}
                          {p.update ? ` · ${stateText(p.update)}` : ''}
                        </span>
                      </div>
                    )}
                  </For>
                </div>
              </Show>
            </Show>
          </div>
          <Show when={confirm() && chosen()}>
            {(c) => (
              <Confirm
                title={`Раздать версию ${c().version}?`}
                text={auto() ? 'Свободные компьютеры скачают её и сразу перезапустятся. Занятые — когда освободятся.' : 'Компьютеры скачают её; ставится при следующем включении или перезапуске программы.'}
                confirmLabel="Раздать"
                busy={busy()}
                onConfirm={() => void start()}
                onCancel={() => setConfirm(false)}
              />
            )}
          </Show>
        </Card>
      )}
    </Show>
  );
}
