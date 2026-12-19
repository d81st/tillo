/** @jsxImportSource solid-js */
import { For } from 'solid-js';
import { addDays } from '../../../shared/format';
import type { Room } from '../hotel.types';

const dayNum = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

function stayOn(room: Room, day: string) {
  return room.stays.find((s) => s.arrivesOn <= day && day < s.departsOn) ?? null;
}

/** 14 дней по номерам (как Chessboard.tsx): кто живёт и кто забронирован */
export default function Chessboard(props: { rooms: Room[]; today: string }) {
  const days = () => Array.from({ length: 14 }, (_, i) => addDays(props.today, i));
  return (
    <div class="overflow-x-auto">
      <div class="grid min-w-[760px] gap-px" style={{ 'grid-template-columns': `120px repeat(14, minmax(44px, 1fr))` }}>
        <div />
        <For each={days()}>
          {(d) => <div class={d === props.today ? 'px-1 text-center text-[11px] font-bold text-primary' : 'px-1 text-center text-[11px] text-muted-foreground'}>{dayNum(d)}</div>}
        </For>
        <For each={props.rooms}>
          {(room) => (
            <div class="contents">
              <div class="truncate px-1 py-2 text-[13px] font-semibold">№ {room.name}</div>
              <For each={days()}>
                {(d) => {
                  const stay = () => stayOn(room, d);
                  const tone = () => (!stay() ? 'bg-surface-2' : stay()!.status === 'in_house' ? 'bg-primary/80 text-primary-foreground' : 'bg-[color-mix(in_srgb,var(--info,#7eb6ff)_55%,transparent)]');
                  return (
                    <div title={stay() ? `${stay()!.guestName || 'Гость'} · ${stay()!.arrivesOn} — ${stay()!.departsOn}` : 'Свободно'} class={`min-h-9 truncate rounded-sm px-1 py-2 text-[11px] ${tone()}`}>
                      {stay() && d === stay()!.arrivesOn ? stay()!.guestName || 'Гость' : ''}
                    </div>
                  );
                }}
              </For>
            </div>
          )}
        </For>
      </div>
    </div>
  );
}
