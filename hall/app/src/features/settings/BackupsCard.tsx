import { createSignal, For, onMount, Show } from 'solid-js';
import { get, post } from '../../shared/api';
import { dayClock } from '../../shared/format';
import { Button, Card, Confirm, Empty, Note, useAction, useToast } from '../../shared/ui';

/**
 * Копии базы кассы: раз в день касса сохраняет копию сама (хранятся 14), можно сделать копию кнопкой.
 * Восстановить — касса перезапускается и встаёт уже с копией; текущая база перед этим тоже сохраняется.
 */

interface BackupInfo {
  name: string;
  at: number;
  size: number;
  kind: 'daily' | 'manual' | 'before-restore';
}
interface BackupsView {
  dir: string;
  items: BackupInfo[];
  pending: string | null;
  canRestart: boolean;
  restarting?: boolean;
}

const KIND: Record<BackupInfo['kind'], string> = { daily: 'ежедневная', manual: 'вручную', 'before-restore': 'перед восстановлением' };
const mb = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} КБ` : `${(bytes / 1024 / 1024).toFixed(1)} МБ`);

export function BackupsCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [view, setView] = createSignal<BackupsView | null>(null);
  const [restoring, setRestoring] = createSignal<BackupInfo | null>(null);
  onMount(() => void get<BackupsView>('/backups').then(setView).catch(() => setView(null)));

  const make = () =>
    run(async () => {
      setView(await post<BackupsView>('/backups'));
      toast.ok('Копия базы сохранена');
    });
  const restore = (b: BackupInfo) =>
    run(async () => {
      const r = await post<BackupsView>('/backups/restore', { name: b.name });
      setRestoring(null);
      setView(r);
      toast.ok(r.restarting ? 'Касса перезапускается с копией — экран подключится сам' : 'Копия будет поставлена при следующем запуске кассы');
    });
  const cancel = () =>
    run(async () => {
      setView(await post<BackupsView>('/backups/restore/cancel'));
      toast.ok('Восстановление отменено');
    });

  return (
    <Show when={view()}>
      {(v) => {
        const last = () => v().items.find((b) => b.kind !== 'before-restore');
        return (
          <Card
            title="Копии базы"
            class="max-w-xl"
            action={
              <Button size="sm" busy={busy() && !restoring()} onClick={() => void make()}>
                Сделать копию
              </Button>
            }
          >
            <div class="space-y-3 p-4">
              <div class="text-[13px] text-muted">
                Касса сама сохраняет копию раз в день и хранит 14 последних. Сессии, смены, бар и пополнения и так уходят на сайт Tillo — копия бережёт то, что есть только здесь: компьютеры, цены, гостей, сотрудников и ещё не отправленное.
                {last() && ` Последняя копия — ${dayClock(last()!.at)}.`}
              </div>
              <Show when={v().pending}>
                <Note tone="warn">
                  При следующем запуске кассы будет поставлена копия <b>{v().pending}</b>.{' '}
                  <button type="button" class="font-semibold underline" onClick={() => void cancel()}>
                    Отменить
                  </button>
                </Note>
              </Show>
              <Show when={v().items.length > 0} fallback={<Empty title="Копий пока нет" text="Первая появится сегодня сама или по кнопке «Сделать копию»." />}>
                <ul class="divide-y divide-border rounded-[10px] border border-border">
                  <For each={v().items}>
                    {(b) => (
                      <li class="flex items-center gap-3 px-3 py-2.5">
                        <div class="min-w-0 flex-1">
                          <div class="text-sm font-semibold">{dayClock(b.at)}</div>
                          <div class="text-[12px] text-muted">
                            {KIND[b.kind]} · {mb(b.size)}
                          </div>
                        </div>
                        <Button size="sm" variant="ghost" onClick={() => setRestoring(b)}>
                          Восстановить
                        </Button>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
              <div class="text-[12px] break-all text-faint">Папка: {v().dir}</div>
            </div>
            <Show when={restoring()} keyed>
              {(b) => (
                <Confirm
                  title={`Восстановить копию от ${dayClock(b.at)}?`}
                  text={
                    <>
                      Всё, что изменилось в кассе после этой копии, пропадёт (что уже ушло на сайт Tillo, там останется). Текущая база перед этим сохранится отдельной копией.{' '}
                      {v().canRestart ? 'Касса перезапустится — идущие на компьютерах сессии продолжатся.' : 'Копия встанет при следующем запуске программы кассы.'}
                    </>
                  }
                  confirmLabel="Восстановить"
                  danger
                  busy={busy()}
                  onConfirm={() => void restore(b)}
                  onCancel={() => setRestoring(null)}
                />
              )}
            </Show>
          </Card>
        );
      }}
    </Show>
  );
}
