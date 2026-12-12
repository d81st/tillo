/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, onMount, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { calendarClassNames as k, calendarRoot } from '@/components/ui/classes';
import { Icon } from '../../shared/icons.solid';

/**
 * Календарь на Solid — своя замена react-day-picker 9 (у Solid такой библиотеки нет): та же разметка, роли, подписи
 * для читалки экрана и классы (calendarClassNames), поэтому выглядит так же, как календарь React-экранов.
 * Неделя с понедельника, дни соседних месяцев видны. Клавиатура как у react-day-picker: стрелки — по дням и неделям,
 * PageUp/PageDown — по месяцам (с Shift — по годам), Home/End — к началу и концу недели; недоступные дни пропускаются.
 */

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAYS = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const WEEKDAYS_SHORT = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
/** Порядок дней недели: с понедельника */
const WEEK = [1, 2, 3, 4, 5, 6, 0];

const day0 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const same = (a: Date | undefined, b: Date | undefined) => !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Как addMonths у date-fns: 31 января + 1 месяц = 28 (29) февраля */
const addMonths = (d: Date, n: number) => {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
};
const startOfMonth = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
/** Понедельник недели */
const weekStart = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const caption = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
const fullLabel = (d: Date) => `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTHS_GEN[d.getMonth()]} ${d.getFullYear()} г.`;

export function Calendar(props: {
  selected?: Date;
  /** Месяц при открытии; иначе — месяц выбранного дня или сегодняшний */
  defaultMonth?: Date;
  min?: Date;
  max?: Date;
  onSelect: (d: Date) => void;
  /** Фокус на день сразу при появлении (выбранный, сегодня или первый доступный) */
  autofocus?: boolean;
  class?: string;
  /** Выбор нельзя снять повторным нажатием (как required у react-day-picker) */
  required?: boolean;
  /** Месяц снаружи (как month / onMonthChange у react-day-picker): страница сама решает, какой месяц показан */
  month?: Date;
  onMonthChange?: (d: Date) => void;
  /** Дни соседних месяцев (по умолчанию видны); false — пустые клетки, как showOutsideDays={false} */
  showOutsideDays?: boolean;
  /** Содержимое кнопки дня вместо числа (число и точки броней) */
  renderDay?: (d: Date) => JSX.Element;
  /** Подпись дня для читалки экрана вместо стандартной */
  dayLabel?: (d: Date) => string;
  /** Дополнительный класс клетки дня (как modifiersClassNames) */
  dayClass?: (d: Date) => string | false | undefined;
  /** Дополнительные классы сетки и кнопки дня (как classNames у react-day-picker) */
  gridClass?: string;
  dayButtonClass?: string;
}) {
  const today = day0(new Date());
  const [ownMonth, setOwnMonth] = createSignal(startOfMonth(props.defaultMonth ?? props.selected ?? today));
  const month = () => (props.month ? startOfMonth(props.month) : ownMonth());
  const setMonth = (d: Date) => {
    if (props.onMonthChange) props.onMonthChange(d);
    if (!props.month) setOwnMonth(d);
  };
  /** День с фокусом клавиатуры (пока фокус внутри сетки) */
  const [focused, setFocused] = createSignal<Date | null>(null);
  const buttons = new Map<string, HTMLButtonElement>();

  const disabled = (d: Date) => (!!props.min && d < day0(props.min)) || (!!props.max && d > day0(props.max));
  const weeks = createMemo(() => {
    const m = month();
    const first = weekStart(m);
    const last = addDays(weekStart(new Date(m.getFullYear(), m.getMonth() + 1, 0)), 6);
    const out: Date[][] = [];
    for (let d = first; d <= last; d = addDays(d, 7)) out.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
    return out;
  });
  const inMonth = (d: Date) => d.getMonth() === month().getMonth() && d.getFullYear() === month().getFullYear();
  /** Куда встаёт Tab: день с фокусом, выбранный, сегодня или первый доступный день месяца */
  const target = createMemo(() => {
    const f = focused();
    if (f && inMonth(f)) return f;
    const days = weeks()
      .flat()
      .filter((d) => inMonth(d) && !disabled(d));
    return days.find((d) => same(d, props.selected)) ?? days.find((d) => same(d, today)) ?? days[0];
  });

  const focusDay = (d: Date) => {
    if (!inMonth(d)) setMonth(startOfMonth(d));
    setFocused(d);
    queueMicrotask(() => buttons.get(iso(d))?.focus());
  };
  /** Шаг клавиатуры; недоступный день пропускается тем же шагом (не дальше года) */
  const move = (from: Date, step: (d: Date) => Date) => {
    let d = step(from);
    for (let i = 0; i < 365 && disabled(d); i++) d = step(d);
    if (!disabled(d)) focusDay(d);
  };
  const onKeyDown = (e: KeyboardEvent, d: Date) => {
    const steps: Record<string, (x: Date) => Date> = {
      ArrowLeft: (x) => addDays(x, -1),
      ArrowRight: (x) => addDays(x, 1),
      ArrowUp: (x) => addDays(x, -7),
      ArrowDown: (x) => addDays(x, 7),
      PageUp: (x) => addMonths(x, e.shiftKey ? -12 : -1),
      PageDown: (x) => addMonths(x, e.shiftKey ? 12 : 1),
      Home: (x) => weekStart(x),
      End: (x) => addDays(weekStart(x), 6),
    };
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    e.stopPropagation();
    // Home и End — один шаг, без пропуска (как у react-day-picker): недоступный конец недели — остаёмся
    if (e.key === 'Home' || e.key === 'End') {
      const t = step(d);
      if (!disabled(t)) focusDay(t);
      return;
    }
    move(d, step);
  };

  onMount(() => {
    if (props.autofocus) {
      const t = target();
      if (t) focusDay(t);
    }
  });

  return (
    <div class={cn('rdp-root', calendarRoot, props.class)} lang="ru" data-mode="single" data-required={props.required ? 'true' : undefined}>
      <div class={k.months}>
        <nav class={k.nav} aria-label="Панель навигации">
          <button type="button" class={k.button_previous} aria-label="Перейти к предыдущему месяцу" onClick={() => setMonth(addMonths(month(), -1))}>
            <Icon name="chevronLeft" size={20} />
          </button>
          <button type="button" class={k.button_next} aria-label="Перейти к следующему месяцу" onClick={() => setMonth(addMonths(month(), 1))}>
            <Icon name="chevronRight" size={20} />
          </button>
        </nav>
        <div class={k.month}>
          <div class={k.month_caption}>
            <span class={k.caption_label} role="status" aria-live="polite">
              {caption(month())}
            </span>
          </div>
          <table role="grid" aria-multiselectable="false" aria-label={caption(month())} class={cn(k.month_grid, props.gridClass)}>
            <thead aria-hidden="true">
              <tr class={k.weekdays}>
                <For each={WEEK}>
                  {(w) => (
                    <th aria-label={WEEKDAYS[w]} class={k.weekday} scope="col">
                      {WEEKDAYS_SHORT[w]}
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody class={k.weeks}>
              <For each={weeks()}>
                {(week) => (
                  <tr class={k.week}>
                    <For each={week}>
                      {(d) => {
                        const isSel = () => same(d, props.selected);
                        const isToday = same(d, today);
                        const outside = () => !inMonth(d);
                        const off = () => disabled(d);
                        const isFocused = () => same(d, focused() ?? undefined);
                        const hidden = () => outside() && props.showOutsideDays === false;
                        // Пометки ячейки — в порядке react-day-picker: признаки дня, затем выбор
                        const mods = () =>
                          [isFocused() && 'rdp-focused', off() && 'rdp-disabled', hidden() && 'rdp-hidden', outside() && 'rdp-outside', isToday && 'rdp-today', isSel() && 'rdp-selected', props.dayClass?.(d)]
                            .filter(Boolean)
                            .join(' ');
                        const label = () => props.dayLabel?.(d) ?? `${isToday ? 'Сегодня, ' : ''}${fullLabel(d)}${isSel() ? ', выбрано' : ''}`;
                        return (
                          <td
                            class={cn(k.day, mods())}
                            role="gridcell"
                            aria-selected={isSel() ? 'true' : undefined}
                            data-day={iso(d)}
                            data-month={outside() ? monthIso(d) : undefined}
                            data-selected={isSel() ? 'true' : undefined}
                            data-disabled={off() ? 'true' : undefined}
                            data-outside={outside() ? 'true' : undefined}
                            data-focused={isFocused() ? 'true' : undefined}
                            data-today={isToday ? 'true' : undefined}
                            data-hidden={hidden() ? 'true' : undefined}
                          >
                            <Show when={!hidden()}>
                            <button
                              ref={(el) => buttons.set(iso(d), el)}
                              class={cn(k.day_button, props.dayButtonClass)}
                              type="button"
                              disabled={off()}
                              tabindex={same(d, target()) ? 0 : -1}
                              aria-label={label()}
                              onClick={() => {
                                if (off()) return;
                                if (outside()) setMonth(startOfMonth(d));
                                props.onSelect(d);
                              }}
                              onFocus={() => setFocused(d)}
                              onBlur={() => setFocused(null)}
                              onKeyDown={(e) => onKeyDown(e, d)}
                            >
                              {props.renderDay ? props.renderDay(d) : d.getDate()}
                            </button>
                            </Show>
                          </td>
                        );
                      }}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
