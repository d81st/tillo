import { DayPicker, type DayPickerProps } from 'react-day-picker';
import { ru } from 'react-day-picker/locale';
import { cn } from '@/lib/utils';
import { Icon } from '@/shared/icons';

/**
 * Календарь shadcn (react-day-picker) в нашем оформлении: русский язык, неделя с понедельника,
 * стрелки и клавиатура (стрелки по дням, PageUp/PageDown по месяцам, Home/End по неделе).
 */
/** Классы календаря по частям; можно взять и дополнить (мини-календарь броней) */
export const calendarClassNames = {
  months: 'relative',
  month: '',
  nav: 'pointer-events-none absolute inset-x-0 top-0 z-1 flex h-10 items-center justify-between',
  button_previous: 'pointer-events-auto grid size-9 place-items-center rounded-[10px] text-muted-foreground not-disabled:hover:bg-surface-2 not-disabled:hover:text-foreground disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary',
  button_next: '',
  month_caption: 'flex h-10 items-center justify-center',
  caption_label: 'text-[15px] font-bold capitalize',
  month_grid: 'mt-1 w-full border-collapse',
  weekdays: '',
  weekday: 'py-1 text-[11px] font-bold text-faint capitalize',
  weeks: '',
  week: '',
  // Ячейка дня: react-day-picker ставит data-selected, data-today, data-outside, data-disabled, data-hidden
  day: 'p-px text-center data-hidden:invisible',
  day_button: [
    'inline-flex size-[38px] flex-col items-center justify-center gap-0.5 rounded-[10px] text-[14px] text-foreground tabular-nums [transition:background_0.15s] hover:bg-surface-2',
    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary',
    '[[data-today]_&]:shadow-[inset_0_0_0_1.5px_var(--accent)] [[data-selected]_&]:bg-primary [[data-selected]_&]:font-bold [[data-selected]_&]:text-white [[data-outside]_&]:text-faint',
    '[[data-disabled]_&]:cursor-not-allowed [[data-disabled]_&]:text-faint [[data-disabled]_&]:opacity-45 [[data-disabled]_&]:hover:bg-transparent',
  ].join(' '),
};
calendarClassNames.button_next = calendarClassNames.button_previous;

export function Calendar({ className, classNames, components, showOutsideDays = true, ...props }: DayPickerProps) {
  return (
    <DayPicker
      {...props}
      locale={ru}
      weekStartsOn={1}
      showOutsideDays={showOutsideDays}
      className={cn('relative select-none', className)}
      classNames={{ ...calendarClassNames, ...classNames }}
      components={{
        Chevron: ({ orientation }) => <Icon name={orientation === 'left' ? 'chevronLeft' : 'chevronRight'} size={20} />,
        ...components,
      }}
    />
  );
}
