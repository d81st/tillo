import * as React from 'react';
import { cn } from '@/lib/utils';
import { table, tableCaption, tableCell, tableHead, tableWrap } from './classes';

/** Таблица shadcn в нашем оформлении: обёртка с горизонтальной прокруткой и части таблицы */
export const Table = React.forwardRef<HTMLTableElement, React.HTMLAttributes<HTMLTableElement>>(({ className, ...props }, ref) => (
  <div className={tableWrap}>
    <table ref={ref} className={cn(table, className)} {...props} />
  </div>
));
Table.displayName = 'Table';

export const TableHeader = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>((props, ref) => <thead ref={ref} {...props} />);
TableHeader.displayName = 'TableHeader';

export const TableBody = React.forwardRef<HTMLTableSectionElement, React.HTMLAttributes<HTMLTableSectionElement>>((props, ref) => <tbody ref={ref} {...props} />);
TableBody.displayName = 'TableBody';

export const TableRow = React.forwardRef<HTMLTableRowElement, React.HTMLAttributes<HTMLTableRowElement>>((props, ref) => <tr ref={ref} {...props} />);
TableRow.displayName = 'TableRow';

/** Шапка колонки: прилипает при прокрутке, мелкие капсом */
export const TableHead = React.forwardRef<HTMLTableCellElement, React.ThHTMLAttributes<HTMLTableCellElement>>(({ className, ...props }, ref) => (
  <th
    ref={ref}
    className={cn(tableHead, className)}
    {...props}
  />
));
TableHead.displayName = 'TableHead';

/** Ячейка; у последней строки и у раскрытой строки нижней линии нет */
export const TableCell = React.forwardRef<HTMLTableCellElement, React.TdHTMLAttributes<HTMLTableCellElement>>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn(tableCell, className)}
    {...props}
  />
));
TableCell.displayName = 'TableCell';

export const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(({ className, ...props }, ref) => (
  <caption ref={ref} className={cn(tableCaption, className)} {...props} />
));
TableCaption.displayName = 'TableCaption';
