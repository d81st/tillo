import { Fragment, useState, type ReactNode } from 'react';
import { Icon } from '../shared/icons';
import { cn } from '@/lib/utils';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

/** Узкая колонка со стрелкой раскрытия; в шапке цвет как у остальных заголовков */
const chevHead = 'w-9 text-center';
const chevCol = 'w-9 text-center text-faint';

export interface Column<T> {
  key: string;
  title: ReactNode;
  render: (row: T) => ReactNode;
  align?: 'left' | 'right' | 'center';
  /** Ширина колонки, например '120px' или '18%' */
  width?: string;
  className?: string;
}

/**
 * Таблица для компьютера. Строку можно раскрыть на месте (детали и действия под ней)
 * или открыть по клику, если передан onOpen. На телефоне страницы показывают карточки.
 */
export default function DataTable<T>({
  rows,
  columns,
  rowKey,
  expand,
  onOpen,
  rowClass,
  caption,
}: {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string | number;
  expand?: (row: T) => ReactNode;
  onOpen?: (row: T) => void;
  rowClass?: (row: T) => string;
  caption?: string;
}) {
  const [open, setOpen] = useState<string | number | null>(null);
  const clickable = !!expand || !!onOpen;
  const act = (row: T) => {
    if (expand) setOpen((o) => (o === rowKey(row) ? null : rowKey(row)));
    else onOpen?.(row);
  };
  return (
    <Table>
      {caption && <TableCaption>{caption}</TableCaption>}
      <TableHeader>
        <TableRow>
            {columns.map((c) => (
              <TableHead key={c.key} style={{ width: c.width, textAlign: c.align ?? 'left' }} className={c.className}>
                {c.title}
              </TableHead>
            ))}
            {expand && <TableHead className={chevHead} aria-label="Подробнее" />}
        </TableRow>
      </TableHeader>
      <TableBody>
          {rows.map((row) => {
            const k = rowKey(row);
            const isOpen = open === k;
            return (
              <Fragment key={k}>
                <TableRow
                  data-open={isOpen || undefined}
                  className={cn(
                    clickable &&
                      'group/row cursor-pointer [transition:background_0.15s] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary in-data-[theme=light]:hover:bg-[rgba(20,40,80,0.035)]',
                    clickable && !isOpen && 'dark:hover:bg-[rgba(255,255,255,0.025)]',
                    isOpen && 'bg-[var(--accent-soft)]',
                    rowClass?.(row),
                  )}
                  tabIndex={clickable ? 0 : undefined}
                  aria-expanded={expand ? isOpen : undefined}
                  onClick={(e) => {
                    // Кнопки и ссылки внутри строки работают сами по себе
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
                  {columns.map((c) => (
                    <TableCell key={c.key} style={{ textAlign: c.align ?? 'left' }} className={c.className}>
                      {c.render(row)}
                    </TableCell>
                  ))}
                  {expand && (
                    <TableCell className={chevCol}>
                      <Icon name="chevronDown" size={16} className="inline-block [transition:transform_0.2s_var(--ease)] group-data-[open]/row:[transform:rotate(180deg)] group-data-[open]/row:text-primary" />
                    </TableCell>
                  )}
                </TableRow>
                {expand && isOpen && (
                  <TableRow>
                    <TableCell colSpan={columns.length + 1} className="bg-surface-2 p-0">
                      <div className="animate-[page-in_0.25s_var(--ease)] px-[18px] pt-3.5 pb-4">{expand(row)}</div>
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
      </TableBody>
    </Table>
  );
}
