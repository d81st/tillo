/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { formatDateTime } from '../../../shared/format';
import { Icon } from '../../../solid/shared/icons.solid';
import { noteHead, noteMeta, noteText } from '../shift.classes';
import type { Handover } from '../shift.types';

/** Записка от прошлой смены (как HandoverNote у React): что важно знать, принимая кассу и зал */
export function HandoverNote(props: { note: NonNullable<Handover['note']>; title?: string }) {
  return (
    <div class="rounded-[var(--radius-sm)] border border-[color-mix(in_srgb,var(--debt)_35%,transparent)] bg-[var(--debt-soft)] px-[14px] py-3">
      <div class={noteHead}>
        <Icon name="edit" size={16} />
        {props.title ?? 'Записка от прошлой смены'}
        <span class={noteMeta}>
          {props.note.by ? `${props.note.by} · ` : ''}
          {formatDateTime(props.note.closedAt)}
        </span>
      </div>
      <p class={noteText}>{props.note.text}</p>
    </div>
  );
}

/**
 * Чек-лист смены (как Checklist у React): галочки по пунктам, которые задал владелец. Пункты — по месту (For по строке):
 * владелец поменял список в настройках — отмеченные остаются отмеченными.
 */
export function Checklist(props: { items: string[]; done: string[]; onChange: (v: string[]) => void; title: string }) {
  const toggle = (item: string) => props.onChange(props.done.includes(item) ? props.done.filter((x) => x !== item) : [...props.done, item]);
  return (
    <Show when={props.items.length > 0}>
      <fieldset class="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0">
        <legend class="mb-1.5 flex w-full items-baseline gap-2 p-0 text-[13px] font-bold text-muted-foreground">
          {props.title}
          <span class="text-faint ml-auto font-medium tabular-nums">
            {props.done.length} из {props.items.length}
          </span>
        </legend>
        <For each={props.items}>
          {(item) => {
            const on = () => props.done.includes(item);
            return (
              <label
                class={`relative flex min-h-[var(--tap)] cursor-pointer items-center gap-2.5 rounded-[var(--radius-sm)] border px-3 py-2 text-[14px] [overflow-wrap:anywhere] transition-[border-color,background] duration-200 ease-[ease] has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-primary ${
                  on() ? 'border-[color-mix(in_srgb,var(--in)_40%,transparent)] bg-[var(--in-soft)]' : 'border-border bg-surface-2'
                }`}
              >
                <input type="checkbox" class="pointer-events-none absolute size-px opacity-0" checked={on()} onChange={() => toggle(item)} />
                <span
                  class={`grid size-[22px] flex-none place-items-center rounded-[7px] border-2 transition-[background,border-color,color] duration-150 ease-[ease] ${
                    on() ? 'border-money-in bg-money-in text-[#06210f] in-data-[theme=light]:text-white' : 'border-border-strong text-transparent'
                  }`}
                  aria-hidden="true"
                >
                  <Icon name="check" size={16} />
                </span>
                <span class={on() ? 'text-muted-foreground line-through' : undefined}>{item}</span>
              </label>
            );
          }}
        </For>
      </fieldset>
    </Show>
  );
}
