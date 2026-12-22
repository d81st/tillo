import { For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { Badge } from '@/solid/shared/ui';
import type { PcHallView, PcStatus } from '../pchall.types';

const STATUS: Record<PcStatus, { label: string; dot: string }> = {
  free: { label: 'свободен', dot: 'bg-money-in' },
  busy: { label: 'занят', dot: 'bg-primary' },
  service: { label: 'обслуживание', dot: 'bg-money-debt' },
  offline: { label: 'не на связи', dot: 'bg-faint' },
};

/** Компьютеры зала: сколько занято и плитка на каждый (настройки «ПК-зал» и пульт) */
export default function PcGrid(props: { pcs: PcHallView['pcs'] }) {
  const count = (s: PcStatus) => props.pcs.filter((p) => p.status === s).length;
  return (
    <>
      <div class="flex flex-wrap gap-1.5 text-[13px]">
        <Badge tone="success">свободно {count('free')}</Badge>
        <Badge tone="info">занято {count('busy')}</Badge>
        <Show when={count('service') > 0}>
          <Badge tone="warning">обслуживание {count('service')}</Badge>
        </Show>
        <Show when={count('offline') > 0}>
          <Badge>не на связи {count('offline')}</Badge>
        </Show>
      </div>
      <div class="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5">
        <For each={props.pcs}>
          {(p) => (
            <div class="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1.5 text-[13px]" title={[p.zone, p.specs, STATUS[p.status].label].filter(Boolean).join(' · ')}>
              <span class={cn('size-2 flex-none rounded-full', STATUS[p.status].dot)} aria-hidden="true" />
              <span class="truncate">{p.name}</span>
            </div>
          )}
        </For>
      </div>
    </>
  );
}
