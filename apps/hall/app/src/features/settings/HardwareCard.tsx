import { createResource, For, Show } from 'solid-js';
import { get, post } from '../../shared/api';
import { dayClock } from '../../shared/format';
import { hardwareChange, hardwareLine, type PcHardware } from '../../shared/hardware';
import { useHall } from '../../shared/hall';
import { Button, Card, Empty, useAction, useToast } from '../../shared/ui';

/** Что стоит в каждом компьютере — программа на нём называет сама. Замены — сверху списка */
export function HardwareCard() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [list, { refetch }] = createResource(() => get<PcHardware[]>('/hardware'));
  const rows = () => {
    const names = new Map(data()?.pcs.map((p) => [p.id, p.name]));
    const all = (list() ?? []).filter((h) => h.hardware).map((h) => ({ ...h, name: names.get(h.pcId) ?? '' }));
    return [...all.filter((h) => h.was), ...all.filter((h) => !h.was)];
  };
  const checked = (h: { pcId: number; name: string }) =>
    run(async () => {
      await post(`/pcs/${h.pcId}/hardware/check`);
      toast.ok(`${h.name}: железо проверено`);
      await Promise.all([refetch(), refresh()]);
    });

  return (
    <Card title="Железо компьютеров">
      <Show when={rows().length > 0} fallback={<Empty title="Пока неизвестно" text="Программа Tillo на компьютере назовёт процессор, видеокарту, память и диски сама, когда подключится. Старые версии программы этого не умеют — обновите их." />}>
        <ul class="divide-y divide-border">
          <For each={rows()}>
            {(h) => (
              <li class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <div class="min-w-0 flex-1 basis-60">
                  <div class="text-sm font-bold">{h.name}</div>
                  <div class="text-[12px] text-muted">{hardwareLine(h.hardware!)}</div>
                  <Show when={h.was}>
                    {(was) => (
                      <div class="mt-1 text-[12px] font-semibold text-out">
                        {hardwareChange(was(), h.hardware!).join('; ')} — замечено {dayClock(h.at!)}
                      </div>
                    )}
                  </Show>
                </div>
                <Show when={h.was}>
                  <Button size="sm" busy={busy()} onClick={() => void checked(h)}>
                    Проверено
                  </Button>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </Card>
  );
}
