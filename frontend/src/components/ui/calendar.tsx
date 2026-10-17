import { DayPicker, type DayPickerProps } from 'react-day-picker';
import { ru } from 'react-day-picker/locale';
import { cn } from '@/lib/utils';
import { Icon } from '@/shared/icons';

/**
 * Календарь shadcn (react-day-picker) в нашем оформлении: русский язык, неделя с понедельника,
 * стрелки и клавиатура (стрелки по дням, PageUp/PageDown по месяцам, Home/End по неделе).
 */
export function Calendar({ className, classNames, components, showOutsideDays = true, ...props }: DayPickerProps) {
  return (
    <DayPicker
      {...props}
      locale={ru}
      weekStartsOn={1}
      showOutsideDays={showOutsideDays}
      className={cn('cal', className)}
      classNames={{
        months: 'cal-months',
        month: 'cal-month',
        nav: 'cal-nav',
        button_previous: 'cal-nav-btn',
        button_next: 'cal-nav-btn',
        month_caption: 'cal-caption',
        caption_label: 'cal-caption-label',
        month_grid: 'cal-grid',
        weekdays: 'cal-weekdays',
        weekday: 'cal-weekday',
        weeks: 'cal-weeks',
        week: 'cal-week',
        day: 'cal-day',
        day_button: 'cal-day-btn',
        selected: 'is-selected',
        today: 'is-today',
        outside: 'is-outside',
        disabled: 'is-disabled',
        hidden: 'is-hidden',
        range_start: 'is-range-start',
        range_middle: 'is-range-middle',
        range_end: 'is-range-end',
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) => <Icon name={orientation === 'left' ? 'chevronLeft' : 'chevronRight'} size={20} />,
        ...components,
      }}
    />
  );
}
