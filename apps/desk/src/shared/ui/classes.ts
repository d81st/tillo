/**
 * Классы деталей экрана проекта — один источник для React (shared/ui/*.tsx) и Solid (solid/shared/ui/*.solid.tsx).
 */

/** Круглая крутилка загрузки цветом текста */
export const spinner = 'size-[18px] animate-spinner rounded-full border-2 border-current border-r-transparent';
/** Квадратная кнопка-значок: крестик, меню «⋯», показать пароль */
export const iconBtn =
  'grid size-[var(--tap)] shrink-0 place-items-center rounded-md text-muted-foreground active:bg-surface-2 active:text-foreground disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

/**
 * Кнопки внизу окна — в равновесии: каждая растёт от своей ширины на равную долю свободного места,
 * поэтому «Отмена» и «Сохранить» почти одной ширины, а длинная надпись с суммой («Принять · 1 250 000 сум») своё место сохраняет.
 */
export const sheetActions =
  'flex gap-2.5 [&_[data-slot=button]]:min-w-24 [&_[data-slot=button]]:flex-[1_1_auto] [&_[data-slot=button]]:text-center [&_[data-slot=button]]:leading-[1.2] [&_[data-slot=button]]:whitespace-normal';
/** Корзина бара: плавающая кнопка над нижними вкладками (на компьютере — у правого края рабочей области); «Корзина · N шт» слева, сумма справа */
export const cartBar =
  'fixed inset-x-3 bottom-[calc(var(--tabbar-h)+var(--safe-b)+10px)] z-25 mx-auto max-w-[700px] print:hidden! lg:right-7 lg:bottom-[calc(16px+var(--safe-b))] lg:left-[calc(var(--side-w)+28px)] [&_[data-slot=button]]:min-h-[54px] [&_[data-slot=button]]:w-full [&_[data-slot=button]]:shadow-[var(--shadow)] [&_[data-slot=button]>span]:flex [&_[data-slot=button]>span]:w-full [&_[data-slot=button]>span]:justify-between [&_[data-slot=button]>span]:gap-3';

/** Колонка полей формы */
export const formStack = 'flex flex-col gap-3.5';
/** Два поля в строку. Класс form-row — только метка: внутри неё кнопки «−/+» степпера уже (in-[.form-row]:) */
export const formRow = 'form-row grid grid-cols-2 gap-2.5';
/** Текст ошибки под полем или над кнопками */
export const fieldMsg = 'text-[13px] text-money-out';

export const chipsScroll = [
  'max-[721px]:-mx-3 max-[721px]:scroll-px-3 max-[721px]:flex-nowrap max-[721px]:overflow-x-auto max-[721px]:px-3 max-[721px]:[scrollbar-width:none] max-[721px]:[&>*]:shrink-0',
  'max-[721px]:[-webkit-mask-image:linear-gradient(90deg,transparent_0,#000_14px,#000_calc(100%_-_28px),transparent)] max-[721px]:[mask-image:linear-gradient(90deg,transparent_0,#000_14px,#000_calc(100%_-_28px),transparent)]',
  'max-[721px]:in-data-[slot=sheet]:-mx-[18px] max-[721px]:in-data-[slot=sheet]:px-[18px]',
];
export const CHIP_TONE = {
  warning: 'data-[state=off]:border-[rgba(242,179,61,0.4)] data-[state=off]:text-money-debt',
  danger: 'data-[state=off]:border-[rgba(255,93,93,0.4)] data-[state=off]:text-money-out',
} as const;

/** Строка над разделом: «обновлено N сек назад» и кнопки раздела */
export const toolbar = 'toolbar mb-3 flex flex-wrap items-center justify-between gap-2 print:hidden!';
export const toolbarRefresh = 'inline-flex min-h-10 items-center gap-1.5 px-1 lg:min-h-9 text-[13px] text-muted-foreground';
export const toolbarRefreshSpin = '[&_.icon]:animate-refresh';
export const toolbarActions = 'ml-auto flex flex-wrap gap-2';
export const toolbarFill = '[&>[data-slot=button]]:flex-[1_1_auto]';

/** Ошибка загрузки — красная плашка с кнопкой «Повторить» */
export const errorState =
  'mb-3 flex-wrap items-center rounded-lg px-3.5 py-3 text-[16px] text-money-out [&_.icon]:mt-0 [&_[data-slot=button]_.icon]:text-current';
export const errorText = 'min-w-40 flex-1 text-foreground';

/** Заглушка загрузки: полосы в колонку или внутри карточки */
export const skeletonStack = 'flex flex-col gap-2.5 py-1';
export const skeletonCard = 'flex min-h-24 flex-col gap-2.5';
/** Ширина полосы заглушки — разная, чтобы было похоже на текст */
export const skeletonWidth = (i: number) => `${90 - ((i * 17) % 40)}%`;

/** Текст кнопки: длинная надпись обрезается многоточием */
export const buttonLabel = 'overflow-hidden text-ellipsis';

/* ---------- Поля формы ---------- */

/** Поле выбора даты (кнопка, открывающая календарь) */
export const datePickerTrigger = [
  '@container flex min-h-[var(--tap)] w-full items-center gap-2.5 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left text-foreground [transition:border-color_0.15s,box-shadow_0.15s] [&_svg]:flex-none [&_svg]:text-muted-foreground',
  'focus-visible:border-primary focus-visible:shadow-[0_0_0_3px_var(--accent-soft)] focus-visible:outline-none aria-invalid:border-money-out data-[state=open]:border-primary data-[state=open]:shadow-[0_0_0_3px_var(--accent-soft)] data-[state=open]:outline-none',
].join(' ');
/** День недели в поле даты — в узком поле прячется */
export const datePickerWeekday = 'text-muted-foreground @max-[176px]:hidden';
/** Сумма: цифры моноширинным, «сум» — подписью справа */
export const moneyInput = 'font-mono text-[17px] font-semibold tracking-[-0.01em] tabular-nums';
export const moneyAddon = 'pr-3';
/** Переключатель во всю ширину: варианты в одну строку и равной ширины; не помещаются — листаются, а не переносятся «лесенкой» */
export const segmentedBlock = 'grid w-full auto-cols-[minmax(max-content,1fr)] grid-flow-col [&>*]:px-1.5 max-[401px]:[&>*]:px-1 max-[401px]:[&>*]:text-[13px]';
/** Число у варианта переключателя */
export const segmentCount = 'rounded-full bg-[rgba(255,255,255,0.12)] px-1.5 text-[12px] opacity-80 in-data-[theme=light]:bg-[rgba(0,0,0,0.08)]';
/** «‹ период ›»: обёртка и надпись (нажимается, если показан не текущий период) */
export const periodNav = 'inline-flex max-w-full items-center gap-1';
export const periodNavText = 'inline-flex min-h-[var(--tap)] min-w-[120px] items-center justify-center rounded-md px-2 text-center text-[15px] font-bold first-letter:uppercase tabular-nums';
export const periodNavReset = 'hover:bg-surface-2';
/** «−  значение  +»: в строке из двух полей (form-row) кнопки уже */
export const stepperRoot = 'flex w-full items-stretch gap-2 in-[.form-row]:gap-1.5';
export const stepperDisabled = 'opacity-55';
export const stepperBtn =
  'grid min-h-[var(--tap)] w-[var(--tap)] shrink-0 place-items-center rounded-md bg-surface-3 text-foreground enabled:active:bg-[var(--accent-soft)] enabled:active:text-primary disabled:opacity-35 in-[.form-row]:w-10';
export const stepperInput = 'text-center text-[17px] font-bold tabular-nums';
export const stepperInputSuffix = 'px-11 @max-[121px]:px-1.5';
export const stepperSuffix = 'pointer-events-none absolute right-3 @max-[121px]:hidden';
/** Шаг длинной формы: номер в кружке, название, пометка справа */
export const formStep = 'flex flex-col gap-2.5';
export const formStepHead = 'flex items-center gap-2';
export const formStepNum = 'grid size-6 shrink-0 place-items-center rounded-full bg-primary text-[12.5px] font-bold text-white';
export const formStepTitle = 'min-w-0 flex-1 text-[15px]';
export const formStepAside = 'shrink-0 text-[13px] text-muted-foreground';
/** Строка с переключателем: название и пояснение слева, переключатель справа */
export const switchRow = 'flex min-h-[var(--tap)] cursor-pointer items-center gap-3 py-1.5';
export const switchRowDisabled = 'cursor-not-allowed opacity-55';
export const switchRowText = 'flex min-w-0 flex-1 flex-col';
export const switchRowLabel = 'font-semibold';
export const switchRowDesc = 'text-[13px] text-muted-foreground';
/** Поле времени (кнопка, открывающая часы и минуты) и клетка часа или минуты */
export const timePickerTrigger = [
  'flex min-h-[var(--tap)] w-full items-center gap-2.5 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left text-foreground [transition:border-color_0.15s,box-shadow_0.15s] disabled:cursor-not-allowed disabled:opacity-55 [&_svg]:flex-none [&_svg]:text-muted-foreground',
  'focus-visible:border-primary focus-visible:shadow-[0_0_0_3px_var(--accent-soft)] focus-visible:outline-none data-[state=open]:border-primary data-[state=open]:shadow-[0_0_0_3px_var(--accent-soft)]',
];
export const timePickerCell =
  'grid h-10 place-items-center rounded-md font-mono text-[15px] font-semibold tabular-nums text-foreground hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary aria-pressed:bg-primary aria-pressed:text-white';
export const timePickerContent = 'w-[min(300px,calc(100vw-24px))]';
export const timePickerHead = 'px-1 pb-1.5 text-[11.5px] font-bold tracking-[0.04em] text-muted-foreground uppercase';
export const timePickerGrid = 'grid grid-cols-6 gap-1';

/* ---------- Итог к оплате (TotalDue) ---------- */
export const totalDue = 'flex items-center justify-between gap-2.5 rounded-md bg-[var(--accent-soft)] px-3.5 py-3 max-[601px]:p-3';
export const totalDueLabel = 'font-bold whitespace-nowrap';
export const totalDueValue = 'font-mono text-[22px] font-extrabold tracking-[-0.01em] whitespace-nowrap tabular-nums max-[601px]:text-[clamp(17px,5.2vw,22px)]';
