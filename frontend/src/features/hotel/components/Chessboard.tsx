import { addDays } from '../../../shared/format';
import type { Room } from '../hotel.types';

const dayNum = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });

function stayOn(room: Room, day: string) {
  return room.stays.find((s) => s.arrivesOn <= day && day < s.departsOn) ?? null;
}

/** 14 дней по номерам: кто живёт и кто забронирован. Даты заезда уже есть на доске. */
export default function Chessboard({ rooms, today }: { rooms: Room[]; today: string }) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  return (
    <div className="overflow-x-auto">
      <div className="grid min-w-[760px] gap-px" style={{ gridTemplateColumns: `120px repeat(14, minmax(44px, 1fr))` }}>
        <div />
        {days.map((d) => (
          <div key={d} className={d === today ? 'px-1 text-center text-[11px] font-bold text-primary' : 'px-1 text-center text-[11px] text-muted-foreground'}>
            {dayNum(d)}
          </div>
        ))}
        {rooms.map((room) => (
          <div key={room.id} className="contents">
            <div className="truncate px-1 py-2 text-[13px] font-semibold">№ {room.name}</div>
            {days.map((d) => {
              const stay = stayOn(room, d);
              const tone = !stay ? 'bg-surface-2' : stay.status === 'in_house' ? 'bg-primary/80 text-primary-foreground' : 'bg-[color-mix(in_srgb,var(--info,#7eb6ff)_55%,transparent)]';
              return (
                <div key={d} title={stay ? `${stay.guestName || 'Гость'} · ${stay.arrivesOn} — ${stay.departsOn}` : 'Свободно'} className={`min-h-9 truncate rounded-sm px-1 py-2 text-[11px] ${tone}`}>
                  {stay && d === stay.arrivesOn ? stay.guestName || 'Гость' : ''}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
