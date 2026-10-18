import * as React from 'react';
import { cn } from '@/lib/utils';

/** Таблица shadcn в нашем оформлении: обёртка с горизонтальной прокруткой и части таблицы */
export const Table = React.forwardRef<HTMLTableElement, React.HTMLAttributes<HTMLTableElement>>(({ className, ...props }, ref) => (
  <div className="overflow-x-auto rounded-lg border border-border bg-card">
    <table ref={ref} className={cn('w-full border-collapse text-[14px]', className)} {...props} />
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
    className={cn('sticky top-0 z-1 border-b border-border bg-surface-2 px-3.5 py-2.5 text-[11.5px] font-extrabold tracking-[0.05em] whitespace-nowrap text-muted-foreground uppercase', className)}
    {...props}
  />
));
TableHead.displayName = 'TableHead';

/** Ячейка; у последней строки и у раскрытой строки нижней линии нет */
export const TableCell = React.forwardRef<HTMLTableCellElement, React.TdHTMLAttributes<HTMLTableCellElement>>(({ className, ...props }, ref) => (
  <td
    ref={ref}
    className={cn('border-b border-border px-3.5 py-[11px] align-middle [tbody>tr:last-child>&]:border-b-0 [tr[data-open]>&]:border-b-transparent', className)}
    {...props}
  />
));
TableCell.displayName = 'TableCell';

export const TableCaption = React.forwardRef<HTMLTableCaptionElement, React.HTMLAttributes<HTMLTableCaptionElement>>(({ className, ...props }, ref) => (
  <caption ref={ref} className={cn('sr-only', className)} {...props} />
));
TableCaption.displayName = 'TableCaption';
