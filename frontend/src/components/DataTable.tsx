import { Fragment, useState, type ReactNode } from 'react';
import { Icon } from '../shared/icons';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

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
            {expand && <TableHead className="dt-chev-col" aria-label="Подробнее" />}
        </TableRow>
      </TableHeader>
      <TableBody>
          {rows.map((row) => {
            const k = rowKey(row);
            const isOpen = open === k;
            return (
              <Fragment key={k}>
                <TableRow
                  className={`${clickable ? 'dt-click' : ''} ${isOpen ? 'is-open' : ''} ${rowClass?.(row) ?? ''}`}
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
                    <TableCell className="dt-chev-col">
                      <Icon name="chevronDown" size={16} />
                    </TableCell>
                  )}
                </TableRow>
                {expand && isOpen && (
                  <TableRow className="dt-exp">
                    <TableCell colSpan={columns.length + 1}>
                      <div className="dt-exp-body">{expand(row)}</div>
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
