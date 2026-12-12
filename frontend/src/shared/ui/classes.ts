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
