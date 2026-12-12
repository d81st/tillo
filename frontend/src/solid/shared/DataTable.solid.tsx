/** @jsxImportSource solid-js */
import { createSignal, For, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { Table, TableCaption, TableCell, TableHead } from '../components/ui/parts.solid';
import { Icon } from './icons.solid';

/** Узкая колонка со стрелкой раскрытия; в шапке цвет как у остальных заголовков */
const chevHead = 'w-9 text-center';
const chevCol = 'w-9 text-center text-faint';

export interface Column<T> {
  key: string;
  title: JSX.Element;
  render: (row: T) => JSX.Element;
  align?: 'left' | 'right' | 'center';
  /** Ширина колонки, например '120px' или '18%' */
  width?: string;
  class?: string;
}

/**
 * Таблица для компьютера (как shared/DataTable.tsx). Строку можно раскрыть на месте (детали и действия под ней)
 * или открыть по клику, если передан onOpen. На телефоне страницы показывают карточки.
 */
export default function DataTable<T>(props: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  expand?: (row: T) => JSX.Element;
  onOpen?: (row: T) => void;
  rowClass?: (row: T) => string;
  caption?: string;
}) {
  const [open, setOpen] = createSignal<string | number | null>(null);
  const clickable = () => !!props.expand || !!props.onOpen;
  const act = (row: T) => {
    if (props.expand) setOpen((o) => (o === props.rowKey(row) ? null : props.rowKey(row)));
    else props.onOpen?.(row);
  };
  return (
    <Table>
      <Show when={props.caption}>
        <TableCaption>{props.caption}</TableCaption>
      </Show>
      <thead>
        <tr>
          <For each={props.columns}>
            {(c) => (
              <TableHead style={{ width: c.width, 'text-align': c.align ?? 'left' }} class={c.class}>
                {c.title}
              </TableHead>
            )}
          </For>
          <Show when={props.expand}>
            <TableHead class={chevHead} aria-label="Подробнее" />
          </Show>
        </tr>
      </thead>
      <tbody>
        <For each={props.rows}>
          {(row) => {
            const isOpen = () => open() === props.rowKey(row);
            return (
              <>
                <tr
                  data-open={isOpen() || undefined}
                  class={cn(
                    clickable() &&
                      'group/row cursor-pointer [transition:background_0.15s] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary in-data-[theme=light]:hover:bg-[rgba(20,40,80,0.035)]',
                    clickable() && !isOpen() && 'dark:hover:bg-[rgba(255,255,255,0.025)]',
                    isOpen() && 'bg-[var(--accent-soft)]',
                    props.rowClass?.(row),
                  ) || undefined}
                  tabindex={clickable() ? 0 : undefined}
                  aria-expanded={props.expand ? isOpen() : undefined}
                  onClick={(e) => {
                    // Кнопки и ссылки внутри строки работают сами по себе; клик из окна в портале (меню «⋯»)
                    // Solid доносит до строки-родителя — его тоже пропускаем
                    if (!e.currentTarget.contains(e.target as Node)) return;
                    if ((e.target as HTMLElement).closest('button, a, input, select')) return;
                    act(row);
                  }}
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      act(row);
                    }
                  }}
                >
                  <For each={props.columns}>
                    {(c) => (
                      <TableCell style={{ 'text-align': c.align ?? 'left' }} class={c.class}>
                        {c.render(row)}
                      </TableCell>
                    )}
                  </For>
                  <Show when={props.expand}>
                    <TableCell class={chevCol}>
                      <Icon name="chevronDown" size={16} class="inline-block [transition:transform_0.2s_var(--ease)] group-data-[open]/row:[transform:rotate(180deg)] group-data-[open]/row:text-primary" />
                    </TableCell>
                  </Show>
                </tr>
                <Show when={props.expand && isOpen()}>
                  <tr>
                    <TableCell colSpan={props.columns.length + 1} class="bg-surface-2 p-0">
                      <div class="animate-[page-in_0.25s_var(--ease)] px-[18px] pt-3.5 pb-4">{props.expand!(row)}</div>
                    </TableCell>
                  </tr>
                </Show>
              </>
            );
          }}
        </For>
      </tbody>
    </Table>
  );
}
