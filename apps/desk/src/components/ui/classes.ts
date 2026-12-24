import { cva } from 'class-variance-authority';
import { cn } from '@/lib/utils';

/**
 * Классы деталей shadcn — один источник для solid/components/ui/*.solid.tsx.
 * Пока сайт переходит на Solid по разделам, обе версии детали выглядят одинаково, потому что берут классы отсюда.
 */

/* ---------- Кнопка ---------- */

/** Наведение на залитую кнопку — чуть ярче (только где есть мышь) */
const brighter = 'not-disabled:hover:[filter:brightness(1.08)]';

export const buttonCva = cva(
  [
    'inline-flex min-h-[var(--tap)] items-center justify-center gap-2 rounded-md border border-transparent px-4 text-[15px] font-bold tracking-[0.005em] whitespace-nowrap select-none',
    // Непрозрачность — с задержкой: пока сервер отвечает быстро, соседние кнопки не моргают
    '[transition:filter_0.15s,background_0.15s,transform_0.12s_var(--ease),box-shadow_0.2s,opacity_0.12s_0.15s] motion-reduce:transition-none',
    'not-disabled:active:[filter:brightness(1.15)] not-disabled:active:[transform:scale(0.97)] disabled:cursor-not-allowed disabled:opacity-50',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
  ],
  {
    variants: {
      variant: {
        primary: ['bg-primary text-white shadow-[0_8px_24px_-12px_color-mix(in_srgb,var(--accent)_90%,transparent)]', brighter],
        success: ['bg-money-in text-[#052412] shadow-[0_8px_24px_-12px_rgba(52,194,111,0.8)] in-data-[theme=light]:text-white', brighter],
        destructive: ['bg-money-out text-white shadow-[0_8px_24px_-12px_rgba(255,93,93,0.8)]', brighter],
        warning: ['bg-money-debt text-[#1b1300] in-data-[theme=light]:text-white', brighter],
        secondary: 'border-border bg-surface-2 text-foreground not-disabled:hover:border-border-strong not-disabled:hover:bg-surface-3',
        ghost: 'px-2.5 text-muted-foreground not-disabled:hover:bg-surface-2 not-disabled:hover:text-foreground',
      },
      size: {
        default: '',
        sm: 'min-h-10 px-3 text-[14px] lg:min-h-9',
        lg: 'min-h-[52px] text-[16px]',
      },
      block: { true: 'w-full', false: '' },
    },
    defaultVariants: { variant: 'secondary', size: 'default', block: false },
  },
);

/** Классы кнопки; через cn, чтобы размер (sm/lg) перебивал базовую высоту и отступы и без компонента */
export const buttonVariants = (props?: Parameters<typeof buttonCva>[0]) => cn(buttonCva(props));

/* ---------- Окно (Dialog): шторка на телефоне, окно по центру на планшете, панель справа на компьютере ---------- */

/** Подложка окна: затемняет и размывает страницу; data-slot="sheet-overlay" — признак открытого окна */
export const sheetOverlay =
  'fixed inset-0 z-80 flex animate-fade items-end justify-center bg-[rgba(3,6,10,0.66)] backdrop-blur-[4px] in-data-[theme=light]:bg-[rgba(15,22,35,0.4)] min-[720px]:items-center min-[720px]:p-6';
/** Само окно: шторка со скруглением сверху; с 720px — карточка по центру шириной 480px */
export const sheetPanel =
  'flex max-h-[92dvh] w-full max-w-[100vw] min-w-0 animate-sheet-up flex-col rounded-t-[22px] border border-b-0 border-border bg-card shadow-[var(--shadow)] [transition:transform_0.12s] focus:outline-none min-[720px]:max-h-[88vh] min-[720px]:max-w-[480px] min-[720px]:overflow-hidden min-[720px]:rounded-[22px] min-[720px]:border-b';
export const sheetTitle = 'flex min-w-0 flex-1 items-center gap-2 text-[17px] font-extrabold max-[601px]:text-[16px]';

/** Компьютер: подложка почти прозрачная и без размытия, панель прижата к правому краю на всю высоту */
export const panelOverlay =
  'lg:items-stretch lg:justify-end lg:p-0 lg:bg-[rgba(3,6,10,0.32)] lg:backdrop-blur-none in-data-[theme=light]:lg:bg-[rgba(15,22,35,0.18)]';
export const panelSide =
  'lg:h-dvh lg:max-h-none lg:animate-panel-in lg:rounded-none lg:rounded-l-[18px] lg:border-y-0 lg:border-r-0 lg:border-l lg:shadow-[-12px_0_40px_rgba(0,0,0,0.35)]';

export const dialogHeader = 'relative flex touch-none items-center gap-2 border-b border-border pt-3.5 pr-2 pb-2.5 pl-[18px]';
/** «Ручка» для свайпа вниз на телефоне */
export const dialogHandle = 'absolute top-1.5 left-1/2 h-1 w-10 [transform:translateX(-50%)] rounded-[4px] bg-border-strong min-[720px]:hidden';
/** Окно на тесном экране прокручивается, а не сжимает содержимое: без shrink-0 переключатель (overflow: hidden) становился полоской в 5 точек */
export const dialogBody = '[&>*]:shrink-0 flex min-w-0 flex-1 flex-col gap-3.5 overflow-x-hidden overflow-y-auto overscroll-contain px-[18px] py-4';
export const dialogFooter = 'border-t border-border bg-card px-[18px] pt-3 pb-[calc(12px+var(--safe-b))]';

/* ---------- Подсказка (Tooltip) ---------- */

export const tooltipContent =
  'z-[120] max-w-64 animate-pop-in rounded-md border border-border-strong bg-popover px-2.5 py-1.5 text-[12.5px] font-semibold text-foreground shadow-[var(--shadow)] print:hidden';

/* ---------- Пустой список (Empty) ---------- */

export const empty = 'flex flex-col items-center gap-2 px-4 py-9 text-center';
/** Значок в пунктирном кружке */
export const emptyMedia =
  'grid size-16 place-items-center rounded-full border border-dashed border-border-strong bg-[radial-gradient(circle_at_50%_35%,var(--surface-3),var(--surface-2))] text-primary';
export const emptyTitle = 'font-extrabold';
export const emptyDescription = 'max-w-80 text-[14px] text-muted-foreground';
export const emptyContent = 'mt-1.5';

/* ---------- Плашка (Alert): жёлтая — предупреждение, синяя — подсказка, красная — запрет ---------- */

export const alertVariants = cva('flex items-start gap-2.5 rounded-md px-3 py-2.5 text-[14px] [&_.icon]:mt-px', {
  variants: {
    variant: {
      warning: 'bg-[var(--debt-soft)] text-money-debt [&>span]:text-foreground',
      info: 'bg-[var(--accent-soft)]',
      danger: 'bg-[var(--out-soft)] [&_.icon]:text-money-out',
    },
  },
  defaultVariants: { variant: 'info' },
});

/* ---------- Заглушка загрузки (Skeleton) и карточка (Card) ---------- */

export const skeletonBar =
  'h-3.5 animate-shimmer rounded-[6px] bg-[linear-gradient(90deg,var(--surface-2)_0%,var(--surface-3)_50%,var(--surface-2)_100%)] bg-[length:200%_100%]';

export const card =
  'rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] p-3.5 [transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:animate-none! motion-reduce:[transition:none]! print:break-inside-avoid print:border-[#ccc]';
export const cardTitle = 'mb-2 flex items-center gap-2 text-[15px] font-extrabold tracking-[0.005em] max-[601px]:text-[14.5px] [&_[data-slot=badge]]:ml-auto';

/* ---------- Таблица ---------- */

export const tableWrap = 'overflow-x-auto rounded-lg border border-border bg-card';
export const table = 'w-full border-collapse text-[14px]';
/** Шапка колонки: прилипает при прокрутке, мелкие капсом */
export const tableHead =
  'sticky top-0 z-1 border-b border-border bg-surface-2 px-3.5 py-2.5 text-[11.5px] font-extrabold tracking-[0.05em] whitespace-nowrap text-muted-foreground uppercase';
/** Ячейка; у последней строки и у раскрытой строки нижней линии нет */
export const tableCell = 'border-b border-border px-3.5 py-[11px] align-middle [tbody>tr:last-child>&]:border-b-0 [tr[data-open]>&]:border-b-transparent';
export const tableCaption = 'sr-only';

/* ---------- Группа переключателей: segmented — «Карта / Карточки», chips — фильтры-«таблетки» ---------- */

export const toggleGroupVariants = cva('', {
  variants: {
    variant: {
      segmented: 'inline-flex max-w-full gap-0.5 overflow-x-auto rounded-[12px] border border-border bg-card p-[3px] [scrollbar-width:none]',
      chips: 'flex flex-wrap gap-2 [&::-webkit-scrollbar]:hidden',
    },
  },
  defaultVariants: { variant: 'segmented' },
});

const focusRing = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
/** «Таблетка»: общий вид и для вкладок-«таблеток» (Tabs variant="chips"); выбранная — залита акцентом и светится */
const chipItem = cn(
  'min-h-10 lg:min-h-[38px] rounded-full border border-border bg-card px-3.5 text-[14px] font-semibold whitespace-nowrap text-muted-foreground [transition:background_0.2s,color_0.2s,border-color_0.2s]',
  focusRing,
);

export const toggleItemVariants = cva('', {
  variants: {
    variant: {
      segmented: cn(
        'inline-flex min-h-10 lg:min-h-[38px] items-center justify-center gap-1.5 rounded-[9px] px-3 text-[14px] font-semibold whitespace-nowrap text-muted-foreground [transition:background_0.2s,color_0.2s,border-color_0.2s]',
        'hover:not-data-[state=on]:text-foreground disabled:opacity-40 data-[state=on]:bg-primary data-[state=on]:text-white data-[state=on]:shadow-[0_8px_24px_-12px_color-mix(in_srgb,var(--accent)_90%,transparent)]',
        focusRing,
      ),
      chips: cn(chipItem, 'data-[state=off]:hover:text-foreground data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-white data-[state=on]:shadow-[0_8px_24px_-12px_color-mix(in_srgb,var(--accent)_90%,transparent)]'),
    },
  },
  defaultVariants: { variant: 'segmented' },
});

/* ---------- Поле ввода ---------- */

/** Общий вид полей ввода: высота под палец, заметный фокус, ошибку подсвечивает Field */
export const inputBase =
  'w-full min-h-[var(--tap)] rounded-md border border-border bg-surface-2 px-3 py-2.5 outline-none [transition:border-color_0.15s,box-shadow_0.15s] placeholder:text-faint focus:border-primary focus:shadow-[0_0_0_3px_var(--accent-soft)]';

/* ---------- Метка ---------- */

export const badgeCva = cva(
  'inline-flex items-center gap-1 rounded-full bg-surface-3 px-2 py-[3px] text-[12px] font-bold tracking-[0.01em] whitespace-nowrap text-muted-foreground',
  {
    variants: {
      variant: {
        neutral: '',
        success: 'bg-[var(--in-soft)] text-money-in',
        danger: 'bg-[var(--out-soft)] text-money-out',
        warning: 'bg-[var(--debt-soft)] text-money-debt',
        info: 'bg-[var(--card-soft)] text-money-card',
        accent: 'bg-[var(--accent-soft)] text-primary',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

/** Классы бейджа для своего элемента; через cn, как у кнопки */
export const badgeVariants = (props?: Parameters<typeof badgeCva>[0]) => cn(badgeCva(props));

/* ---------- Поле формы: подпись, поле, подсказка или ошибка ---------- */

export const label = 'text-[11.5px] font-bold tracking-[0.04em] text-muted-foreground uppercase select-none';
export const fieldRoot = 'flex flex-col gap-1.5';
/** Поле с ошибкой: рамка полей внутри красная (включая группы — сумму и степперы — и дату) */
export const fieldInvalid =
  '[&_input]:border-money-out! [&_select]:border-money-out! [&_textarea]:border-money-out! [&_[data-slot=input-group]]:border-money-out! [&_[data-slot=date-picker]]:border-money-out [&_[data-slot=time-picker]]:border-money-out';
export const fieldDescription = 'text-[12px] text-faint';
export const fieldError = 'text-[13px] text-money-out';

/* ---------- Поле с подписью внутри рамки («сум», «%») ---------- */

export const inputGroup =
  'relative flex min-h-[var(--tap)] w-full min-w-0 items-center rounded-md border border-border bg-surface-2 [transition:border-color_0.15s,box-shadow_0.15s] focus-within:border-primary focus-within:shadow-[0_0_0_3px_var(--accent-soft)]';
export const inputGroupInput = 'min-h-[calc(var(--tap)-2px)] w-full min-w-0 flex-1 border-0 bg-transparent px-3 py-2.5 outline-none placeholder:text-faint';
export const inputGroupAddon = 'text-[14px] text-muted-foreground';

/* ---------- Всплывающее окно рядом с полем (выбор даты) ---------- */

/** Начало анимации — от поля: переменная точки начала у Radix и у Kobalte своя, её добавляет деталь */
export const popoverContent = 'z-110 animate-pop-in rounded-[16px] border border-border-strong bg-card p-2.5 shadow-[var(--shadow)] focus:outline-none';

/* ---------- Календарь ---------- */

/** Классы календаря по частям; можно взять и дополнить (мини-календарь броней) */
export const calendarClassNames = {
  months: 'relative',
  month: '',
  nav: 'pointer-events-none absolute inset-x-0 top-0 z-1 flex h-10 items-center justify-between',
  button_previous:
    'pointer-events-auto grid size-9 place-items-center rounded-[10px] text-muted-foreground not-disabled:hover:bg-surface-2 not-disabled:hover:text-foreground disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary',
  button_next: '',
  month_caption: 'flex h-10 items-center justify-center',
  caption_label: 'text-[15px] font-bold capitalize',
  month_grid: 'mt-1 w-full border-collapse',
  weekdays: '',
  weekday: 'py-1 text-[11px] font-bold text-faint capitalize',
  weeks: '',
  week: '',
  // Ячейка дня: календарь ставит data-selected, data-today, data-outside, data-disabled, data-hidden
  day: 'p-px text-center data-hidden:invisible',
  day_button: [
    'inline-flex size-[38px] flex-col items-center justify-center gap-0.5 rounded-[10px] text-[14px] text-foreground tabular-nums [transition:background_0.15s] hover:bg-surface-2',
    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary',
    '[[data-today]_&]:shadow-[inset_0_0_0_1.5px_var(--accent)] [[data-selected]_&]:bg-primary [[data-selected]_&]:font-bold [[data-selected]_&]:text-white [[data-outside]_&]:text-faint',
    '[[data-disabled]_&]:cursor-not-allowed [[data-disabled]_&]:text-faint [[data-disabled]_&]:opacity-45 [[data-disabled]_&]:hover:bg-transparent',
  ].join(' '),
};
calendarClassNames.button_next = calendarClassNames.button_previous;
/** Корень календаря */
export const calendarRoot = 'relative select-none';

/* ---------- Выпадающее меню ---------- */

/** Окно меню «⋯» (без origin — у Radix и Kobalte своя переменная) */
export const menuContent = 'z-100 max-w-[min(320px,calc(100vw_-_24px))] min-w-[220px] animate-pop-in rounded-[14px] border border-border-strong bg-card p-1.5 shadow-[var(--shadow)]';
/** Пункт меню; data-variant=destructive — опасное действие */
export const menuItem = [
  'flex min-h-10 cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 text-[14px] font-semibold text-foreground outline-none select-none pointer-coarse:min-h-12 pointer-coarse:text-[15px] [&_svg]:flex-none [&_svg]:text-muted-foreground',
  'data-highlighted:bg-surface-2 data-disabled:pointer-events-none data-disabled:opacity-45 data-[variant=destructive]:text-money-out data-[variant=destructive]:[&_svg]:text-money-out data-[variant=destructive]:data-highlighted:bg-[var(--out-soft)]',
].join(' ');
export const menuLabel = 'truncate px-2.5 pt-1.5 pb-1 text-[12px] font-bold text-muted-foreground';
export const menuSeparator = 'mx-0.5 my-1 h-px bg-border';

/* ---------- Переключатель, список выбора, кружок с именем ---------- */

export const switchRoot =
  'relative h-7 w-[46px] shrink-0 cursor-pointer rounded-full border border-border bg-surface-3 p-0 [transition:background_0.15s] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed data-[state=checked]:border-primary data-[state=checked]:bg-primary';
export const switchThumb =
  'absolute top-[3px] left-[3px] block size-5 rounded-full bg-muted-foreground [transition:transform_0.15s,background_0.15s] data-[state=checked]:bg-white data-[state=checked]:[transform:translateX(18px)]';

export const nativeSelectWrapper = 'relative w-full has-[select:disabled]:opacity-50';
export const nativeSelect = 'block cursor-pointer appearance-none pr-9 disabled:cursor-not-allowed';
export const nativeSelectIcon = 'pointer-events-none absolute top-1/2 right-3 [transform:translateY(-50%)] text-muted-foreground';

/** Кружок с буквами имени: soft — мягкий синий (списки), solid — залитый (аккаунт, шапка) */
export const avatarVariants = cva('grid shrink-0 place-items-center rounded-full font-bold', {
  variants: {
    tone: {
      soft: 'bg-[linear-gradient(135deg,color-mix(in_srgb,var(--accent)_22%,transparent),color-mix(in_srgb,var(--accent)_8%,transparent))] text-primary',
      solid: 'bg-primary text-white',
    },
    size: {
      sm: 'size-10 p-0 lg:size-[38px] text-[14px] leading-none',
      md: 'size-11 group-data-[variant=debtor]/item:size-[38px] group-data-[variant=debtor]/item:text-[15px]',
      lg: 'size-[52px] text-[18px]',
    },
  },
  defaultVariants: { tone: 'soft', size: 'md' },
});
export const avatarFallback = 'leading-[inherit]';

/* ---------- Карточка выбора, многострочное поле ---------- */

/** Вид карточки выбора (RadioCard, выбранный клиент): active — синяя рамка и подложка */
export const radioCard = 'flex min-h-[52px] w-full items-center gap-3 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left';
export const radioCardActive = 'border-primary bg-[var(--accent-soft)]';
export const textarea = 'min-h-20 resize-y';
/** Группа карточек выбора (RadioGroup) и сама карточка с кружком слева */
export const radioGroup = 'flex flex-col gap-2';
export const radioCardItem =
  'data-[state=checked]:border-primary data-[state=checked]:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
export const radioDot =
  'size-5 shrink-0 rounded-full border-2 border-border-strong group-data-[state=checked]/radio:border-primary group-data-[state=checked]/radio:shadow-[inset_0_0_0_4px_var(--surface),inset_0_0_0_10px_var(--accent)]';

/* Вкладки (tabs.solid.tsx): bar — плашка с равными вкладками, chips — «таблетки» (Настройки) */
export const tabsListBar =
  'grid auto-cols-[minmax(max-content,1fr)] grid-flow-col gap-1 overflow-x-auto overscroll-x-contain rounded-[14px] border border-border bg-card p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';
export const tabsListChips = 'flex flex-wrap gap-2 [&::-webkit-scrollbar]:hidden';
export const tabsTriggerBar =
  'inline-flex min-h-10 items-center justify-center gap-1.5 rounded-[11px] px-3 text-[14px] whitespace-nowrap font-bold text-muted-foreground [transition:background_0.2s,color_0.2s] data-[state=active]:bg-surface-3 data-[state=active]:text-foreground data-[state=active]:shadow-[inset_0_0_0_1px_var(--border-strong)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
export const tabsTriggerChips = cn(
  chipItem,
  'data-[state=inactive]:hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-primary data-[state=active]:text-white data-[state=active]:shadow-[0_8px_24px_-12px_color-mix(in_srgb,var(--accent)_90%,transparent)]',
);
