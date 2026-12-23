import { createResource, For, Show } from 'solid-js';
import { get, post } from '../../shared/api';
import { fullVolumes, hardwareChange, heatOf, type PcHardware } from '../../shared/hardware';
import { useHall } from '../../shared/hall';
import type { PcView } from '../../shared/types';
import { Button, Note, useAction, useToast } from '../../shared/ui';

/** Что не так с самим компьютером: перегрев, полный диск, подменили железо; ниже — показания одной строкой */
export function HardwareNotes(props: { pc: PcView }) {
  const { refresh, me } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const sensors = () => (props.pc.online ? props.pc.reported?.sensors : null);
  const [list] = createResource(
    () => (props.pc.hardwareChanged ? props.pc.id : false),
    (id) => get<PcHardware[]>('/hardware').then((all) => all.find((h) => h.pcId === id) ?? null).catch(() => null),
  );
  const change = () => {
    const h = props.pc.hardwareChanged ? list() : null;
    return h?.was && h.hardware ? hardwareChange(h.was, h.hardware) : [];
  };
  const line = () => {
    const s = sensors();
    if (!s) return '';
    return [s.gpu !== null && `видеокарта ${s.gpu}°`, s.disk !== null && `диск ${s.disk}°`, ...s.volumes.filter((v) => v.gb >= 60).map((v) => `${v.name} свободно ${v.freeGb} ГБ`)].filter(Boolean).join(' · ');
  };
  const checked = () =>
    run(async () => {
      await post(`/pcs/${props.pc.id}/hardware/check`);
      toast.ok(`${props.pc.name}: железо проверено`);
      await refresh();
    });

  return (
    <>
      <Show when={props.pc.hardwareChanged}>
        <Note tone="out">
          <div class="font-bold">В компьютере сменилось железо</div>
          <ul class="mt-1 space-y-0.5">
            <For each={change()}>{(c) => <li>{c}</li>}</For>
          </ul>
          <Show when={me.role === 'admin'} fallback={<div class="mt-1">Сообщите администратору клуба.</div>}>
            <Button size="sm" class="mt-2" busy={busy()} onClick={() => void checked()}>
              Проверено, всё верно
            </Button>
          </Show>
        </Note>
      </Show>
      <Show when={heatOf(sensors())}>
        {(h) => (
          <Note tone="warn">
            Перегрев: {h().what} {h().celsius}°. Игры уже тормозят — почистите компьютер от пыли и проверьте вентиляторы.
          </Note>
        )}
      </Show>
      <For each={fullVolumes(sensors())}>{(v) => <Note tone="warn">На диске {v.name} осталось {v.freeGb} ГБ — обновления игр могут не поместиться.</Note>}</For>
      <Show when={line()}>
        <div class="text-center text-[12px] text-faint">{line()}</div>
      </Show>
    </>
  );
}
