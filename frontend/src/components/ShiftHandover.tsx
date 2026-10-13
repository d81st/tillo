import { formatDateTime } from '../shared/format';
import { Icon } from '../shared/icons';
import type { Handover } from '../shared/types';

/** Записка от прошлой смены: что важно знать, принимая кассу и зал */
export function HandoverNote({ note, title = 'Записка от прошлой смены' }: { note: NonNullable<Handover['note']>; title?: string }) {
  return (
    <div className="handover">
      <div className="handover-head">
        <Icon name="edit" size={16} />
        {title}
        <span className="faint">
          {note.by ? `${note.by} · ` : ''}
          {formatDateTime(note.closedAt)}
        </span>
      </div>
      <p className="handover-text">{note.text}</p>
    </div>
  );
}

/** Чек-лист смены: галочки по пунктам, которые задал владелец */
export function Checklist({ items, done, onChange, title }: { items: string[]; done: string[]; onChange: (v: string[]) => void; title: string }) {
  if (items.length === 0) return null;
  const toggle = (item: string) => onChange(done.includes(item) ? done.filter((x) => x !== item) : [...done, item]);
  return (
    <fieldset className="checklist">
      <legend>
        {title}
        <span className="faint">
          {done.length} из {items.length}
        </span>
      </legend>
      {items.map((item) => (
        <label key={item} className={`checklist-item ${done.includes(item) ? 'is-done' : ''}`}>
          <input type="checkbox" checked={done.includes(item)} onChange={() => toggle(item)} />
          <span className="checklist-box" aria-hidden>
            <Icon name="check" size={16} />
          </span>
          <span>{item}</span>
        </label>
      ))}
    </fieldset>
  );
}
