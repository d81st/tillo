import { Fragment, useState, type ReactNode } from 'react';
import { Icon } from '../shared/icons';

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
    <div className="dt-wrap">
      <table className="dt">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} style={{ width: c.width, textAlign: c.align ?? 'left' }} className={c.className}>
                {c.title}
              </th>
            ))}
            {expand && <th className="dt-chev-col" aria-label="Подробнее" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const k = rowKey(row);
            const isOpen = open === k;
            return (
              <Fragment key={k}>
                <tr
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
                    <td key={c.key} style={{ textAlign: c.align ?? 'left' }} className={c.className}>
                      {c.render(row)}
                    </td>
                  ))}
                  {expand && (
                    <td className="dt-chev-col">
                      <Icon name="chevronDown" size={16} />
                    </td>
                  )}
                </tr>
                {expand && isOpen && (
                  <tr className="dt-exp">
                    <td colSpan={columns.length + 1}>
                      <div className="dt-exp-body">{expand(row)}</div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
