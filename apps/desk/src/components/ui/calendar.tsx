import { DayPicker, type DayPickerProps } from 'react-day-picker';
import { ru } from 'react-day-picker/locale';
import { cn } from '@/lib/utils';
import { Icon } from '@/shared/icons';
import { calendarClassNames, calendarRoot } from './classes';

/**
 * Календарь shadcn (react-day-picker) в нашем оформлении: русский язык, неделя с понедельника,
 * стрелки и клавиатура (стрелки по дням, PageUp/PageDown по месяцам, Home/End по неделе).
 */
/** Классы календаря по частям (classes.ts); можно взять и дополнить (мини-календарь броней) */
export { calendarClassNames } from './classes';

export function Calendar({ className, classNames, components, showOutsideDays = true, ...props }: DayPickerProps) {
  return (
    <DayPicker
      {...props}
      locale={ru}
      weekStartsOn={1}
      showOutsideDays={showOutsideDays}
      className={cn(calendarRoot, className)}
      classNames={{ ...calendarClassNames, ...classNames }}
      components={{
        Chevron: ({ orientation }) => <Icon name={orientation === 'left' ? 'chevronLeft' : 'chevronRight'} size={20} />,
        ...components,
      }}
    />
  );
}
