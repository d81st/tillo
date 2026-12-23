import { cn } from '@/lib/utils';

/** Цвета денег: приход, расход, долг, безнал. При печати — чёрные */
export const moneyTone = {
  in: 'text-money-in print:text-black',
  out: 'text-money-out print:text-black',
  debt: 'text-money-debt print:text-black',
  card: 'text-money-card print:text-black',
} as const;

/** Строки чека или отчёта: подпись слева, сумма справа, тонкая линия между строками */
export const lineStack = 'flex flex-col';
const LINE = {
  base: 'group/line flex min-h-10 items-center gap-2.5 border-b border-border py-1.5 last:border-b-0',
  sub: 'min-h-10 pl-[18px] text-[14px] lg:min-h-8',
  total: 'mt-1 border-t border-b-0 border-t-border-strong',
  boxed: 'mt-1.5 rounded-md border-0 bg-surface-2 px-3 py-2',
};
type LineVariant = 'sub' | 'total' | 'boxed';
/** Строка: вложенная (sub), итоговая (total) или на плашке (boxed). Подпись и сумма читают вариант через data-variant */
export const lineRow = (variant?: LineVariant, className?: string) => ({
  'data-variant': variant,
  className: cn(LINE.base, variant && LINE[variant], className),
});
export const lineLabel =
  'flex min-w-0 flex-1 items-center gap-2 text-foreground [overflow-wrap:anywhere] [&_small]:text-[12px] [&_small]:text-muted-foreground group-data-[variant=sub]/line:text-muted-foreground group-data-[variant=total]/line:font-bold';
export const lineValue = 'font-semibold whitespace-nowrap tabular-nums group-data-[variant=total]/line:text-[18px]';

/** Список карточек; карточки въезжают по очереди */
export const cardList =
  'flex flex-col gap-2 [&>[data-slot=item]]:animate-card-in [&>[data-slot=item]:nth-child(2)]:[animation-delay:30ms] [&>[data-slot=item]:nth-child(3)]:[animation-delay:60ms] [&>[data-slot=item]:nth-child(4)]:[animation-delay:90ms] [&>[data-slot=item]:nth-child(n+5)]:[animation-delay:120ms] motion-reduce:[&>[data-slot=item]]:animate-none';
/** На компьютере — колонками не уже 330px и не больше трёх в ряд; должники в ряду одной высоты */
export const cardListCols =
  'lg:grid lg:grid-cols-[repeat(auto-fill,minmax(max(330px,calc((100%_-_20px)/3)),1fr))] lg:items-start lg:has-[>[data-variant=debtor]]:items-stretch lg:[&>[data-slot=empty]]:col-span-full lg:[&>[data-loading]]:col-span-full lg:[&>[data-variant=debtor]]:h-full';

const ITEM = {
  base: 'group/item flex min-w-0 items-start gap-3 rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] p-3 [transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:transition-none',
  button:
    'w-full text-left hover:border-border-strong hover:[transform:translateY(-1px)] dark:hover:shadow-[0_10px_24px_-16px_rgba(0,0,0,0.9)] in-data-[theme=light]:hover:shadow-[0_10px_22px_-16px_rgba(22,34,56,0.45)]',
  debtor: 'flex-col items-stretch gap-2 px-3 py-2.5',
};
/** Карточка в списке. button — вся карточка нажимается; debtor — компактная карточка должника */
export const cardItem = ({ button, debtor, className }: { button?: boolean; debtor?: boolean; className?: string } = {}) => ({
  'data-slot': 'item',
  'data-variant': debtor ? 'debtor' : undefined,
  className: cn(ITEM.base, button && ITEM.button, debtor && ITEM.debtor, className),
});
export const itemMain = 'min-w-0 flex-1';
export const itemTitle =
  'font-semibold [overflow-wrap:anywhere] group-data-[variant=debtor]/item:line-clamp-2 group-data-[variant=debtor]/item:leading-[1.25]';
export const itemSub = 'text-[13px] text-muted-foreground [overflow-wrap:anywhere] group-data-[variant=debtor]/item:whitespace-nowrap';
export const itemSide = 'flex flex-col items-end gap-1 text-right';
/** Три цифры в ряд: «брал · вернул · осталось» */
export const statGrid = 'grid grid-cols-3 gap-2';
export const miniStat =
  'flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-surface-2 px-2.5 py-2 [&>b]:text-[14px] [&>b]:[overflow-wrap:anywhere] [&>span]:text-[12px] [&>span]:text-muted-foreground';
/** На узком телефоне декоративный кружок уступает место имени и телефону */
export const hideNarrow = 'max-[401px]:hidden!';

/* ============================== Карточки и плитки ============================== */

/** Цифра-плитка: подпись, крупное значение табло и пояснение. Цвет значения — по тону плитки.
 *  На телефоне размер цифр — по ширине плитки (cqi), чтобы «3 645 300 сум» умещалось в одну строку */
export const kpi = (tone?: 'in' | 'out' | 'card' | 'debt') =>
  cn(
    '@container flex min-h-24 min-w-0 flex-col gap-1 rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] px-4 pt-3.5 pb-3 text-left',
    '[transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:animate-none! motion-reduce:[transition:none]! print:break-inside-avoid print:border-[#ccc] max-[601px]:min-h-0 max-[601px]:p-3',
    tone && { in: '[--kpi-c:var(--in)]', out: '[--kpi-c:var(--out)]', card: '[--kpi-c:var(--card)]', debt: '[--kpi-c:var(--debt)]' }[tone],
  );
export const kpiLabel =
  'flex items-center gap-1.5 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase max-[601px]:block max-[601px]:max-w-full max-[601px]:truncate max-[601px]:text-[12.5px] max-[601px]:tracking-normal max-[601px]:normal-case max-[601px]:[&_.icon]:mr-1.5 max-[601px]:[&_.icon]:inline-block max-[601px]:[&_.icon]:align-[-3px]';
export const kpiValue =
  'font-mono text-[22px] leading-[1.15] font-bold tracking-[-0.01em] text-(--kpi-c) tabular-nums [word-break:break-word] max-[481px]:text-[clamp(14px,11.5cqi,18px)] print:text-black!';
export const kpiSub = 'text-[12px] text-muted-foreground max-[601px]:line-clamp-2 max-[601px]:max-w-full max-[601px]:leading-[1.3]';
/** Список «название — значение» на <dl> */
export const kvGrid = 'grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[14px] [&_dd]:text-right [&_dd]:tabular-nums [&_dt]:text-muted-foreground';
/** Заголовок раздела: широкий Unbounded капсом, на телефоне — плотный Manrope; метка section-title — для раскладок */
export const sectionTitle =
  'section-title mt-[22px] mb-2.5 flex items-center gap-2 font-heading text-[12.5px] font-bold tracking-[0.06em] uppercase max-[601px]:font-sans max-[601px]:font-extrabold max-[601px]:tracking-[0.05em]';
/** Ссылка справа в заголовке раздела; -my-2/py-2 — палец попадает, а строка не становится выше */
export const sectionLink = '-my-3 inline-flex items-center gap-1 py-3 font-sans text-[14px] font-semibold tracking-normal text-primary normal-case no-underline';

/* ============================== Бар и выбор ============================== */

/** Сетка товаров: 2 → 3 (≥560) → 5 (≥900) колонок; с боковым меню на 1024–1279 — 4, на ≥1500 — 6 */
export const productGrid = 'grid grid-cols-2 gap-2 min-[560px]:grid-cols-3 min-[900px]:grid-cols-5 lg:max-[1280px]:grid-cols-4 min-[1500px]:grid-cols-6';
/** Плитка товара; в корзине — синяя рамка и подложка. Нажатие без мыши подсвечивает рамку */
/** minus — на плитке есть «− 2»: снизу место под него. Без него выбранная плитка не растёт, и соседние не прыгают под пальцем */
export const productCard = (inCart?: boolean, minus = true) =>
  cn(
    'relative flex min-h-[84px] min-w-0 flex-col gap-1 rounded-lg border border-border bg-card bg-[linear-gradient(180deg,rgba(255,255,255,0.022),rgba(255,255,255,0)_42%)] p-3 text-left',
    '[transition:border-color_0.2s,transform_0.2s_var(--ease),box-shadow_0.2s,background-color_0.3s] motion-reduce:transition-none disabled:opacity-45 enabled:not-hover:active:border-primary',
    inCart && 'border-primary bg-[linear-gradient(0deg,var(--accent-soft),var(--accent-soft))]',
    inCart && minus && 'pb-[52px]',
    'enabled:hover:border-border-strong enabled:hover:[transform:translateY(-1px)] dark:enabled:hover:shadow-[0_10px_24px_-16px_rgba(0,0,0,0.9)] in-data-[theme=light]:enabled:hover:shadow-[0_10px_22px_-16px_rgba(22,34,56,0.45)]',
  );
export const productName = 'pr-[22px] leading-[1.25] font-semibold [overflow-wrap:anywhere]';
export const productPrice = 'mt-auto font-mono font-bold tracking-[-0.01em] tabular-nums';
export const productStock = (tone?: 'low' | 'out' | '') =>
  cn('text-[12px] text-muted-foreground', tone === 'low' && 'text-money-debt', tone === 'out' && 'text-money-out');
/** Сколько штук уже в корзине — кружок в углу плитки */
export const productQty = 'absolute top-2 right-2 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-[13px] font-bold text-white';
/** На плитке в корзине: «− 2» в правом нижнем углу; нажатие на саму плитку добавляет ещё одну */
export const productMinus =
  'absolute right-2 bottom-2 inline-flex items-center gap-0.5 rounded-full bg-primary p-0.5 pr-2.5 text-white shadow-[var(--shadow)] [&>b]:min-w-4 [&>b]:text-center [&>b]:font-mono [&>b]:text-[14px] [&>b]:tabular-nums [&>button]:grid [&>button]:size-9 [&>button]:place-items-center [&>button]:rounded-full [&>button]:bg-[rgba(255,255,255,0.18)] [&>button:active]:bg-[rgba(255,255,255,0.32)]';
/** «− 2 +» в строке корзины */
export const qtyBox =
  'inline-flex items-center gap-1 [&>b]:min-w-7 [&>b]:text-center [&>b]:font-mono [&>b]:tracking-[-0.01em] [&>b]:tabular-nums [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button]:rounded-[10px] [&>button]:bg-surface-3';
export const cartLine = 'flex items-center gap-2.5 border-b border-border py-2 last:border-b-0';
/** Подпись варианта с пояснением в <small> */
export const radioText = 'flex flex-col leading-[1.25] [&_small]:text-[12px] [&_small]:font-medium [&_small]:text-muted-foreground';

/* ============================== Отчёты ============================== */

/** «С — По» под фильтром периода */
export const periodPanel = 'mt-2.5 grid grid-cols-[1fr_1fr] gap-2.5';
/** Полосы-сравнения: подпись · полоса · сумма. Ширину полосы задаёт style у barFill */
export const barList = 'flex flex-col gap-2';
export const barRow = 'bar-row grid grid-cols-[minmax(80px,1fr)_2fr_auto] items-center gap-2.5 text-[14px]';
export const barTrack = 'bar-track h-2.5 overflow-hidden rounded-full bg-surface-3';
export const barFill = 'h-full rounded-full bg-primary';
