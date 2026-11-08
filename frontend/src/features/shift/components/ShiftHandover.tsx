import { formatDateTime } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import type { Handover } from '../../../shared/types';

/** Шапка записки: значок, заголовок янтарным и справа — кто и когда */
export const noteHead = 'flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[13px] font-bold text-money-debt';
export const noteMeta = 'ml-auto text-[12px] font-medium text-faint';
export const noteText = 'mt-1.5 mb-0 whitespace-pre-wrap [overflow-wrap:anywhere] text-[14px] leading-[1.45] text-foreground';

/** Записка от прошлой смены: что важно знать, принимая кассу и зал */
export function HandoverNote({ note, title = 'Записка от прошлой смены' }: { note: NonNullable<Handover['note']>; title?: string }) {
  return (
    <div className="rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--debt)_35%,transparent)] bg-[var(--debt-soft)] px-[14px] py-3">
      <div className={noteHead}>
        <Icon name="edit" size={16} />
        {title}
        <span className={noteMeta}>
          {note.by ? `${note.by} · ` : ''}
          {formatDateTime(note.closedAt)}
        </span>
      </div>
      <p className={noteText}>{note.text}</p>
    </div>
  );
}

/** Чек-лист смены: галочки по пунктам, которые задал владелец */
export function Checklist({ items, done, onChange, title }: { items: string[]; done: string[]; onChange: (v: string[]) => void; title: string }) {
  if (items.length === 0) return null;
  const toggle = (item: string) => onChange(done.includes(item) ? done.filter((x) => x !== item) : [...done, item]);
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
      <legend className="mb-1.5 flex w-full items-baseline gap-2 p-0 text-[13px] font-bold text-muted-foreground">
        {title}
        <span className="text-faint ml-auto font-medium tabular-nums">
          {done.length} из {items.length}
        </span>
      </legend>
      {items.map((item) => {
        const on = done.includes(item);
        return (
          <label
            key={item}
            className={`relative flex min-h-[var(--tap)] cursor-pointer items-center gap-2.5 rounded-[var(--radius-sm)] border px-3 py-2 text-[14px] [overflow-wrap:anywhere] transition-[border-color,background] duration-200 ease-[ease] has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-primary ${
              on ? 'border-[color-mix(in_srgb,var(--in)_40%,transparent)] bg-[var(--in-soft)]' : 'border-border bg-surface-2'
            }`}
          >
            <input type="checkbox" className="pointer-events-none absolute size-px opacity-0" checked={on} onChange={() => toggle(item)} />
            <span
              className={`grid size-[22px] flex-none place-items-center rounded-[7px] border-2 transition-[background,border-color,color] duration-150 ease-[ease] ${
                on ? 'border-money-in bg-money-in text-[#06210f] in-data-[theme=light]:text-white' : 'border-border-strong text-transparent'
              }`}
              aria-hidden
            >
              <Icon name="check" size={16} />
            </span>
            <span className={on ? 'text-muted-foreground line-through' : undefined}>{item}</span>
          </label>
        );
      })}
    </fieldset>
  );
}
