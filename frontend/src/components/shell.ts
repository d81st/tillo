/**
 * Каркас приложения: шапка, нижние вкладки, выдвижное и боковое меню (классы Tailwind).
 * Шапку использует и страница платформы, поэтому классы — здесь, а не внутри AppShell.
 * На компьютере (lg, ≥1024px) шапка — одна строка: меню · раздел · показатели; слева — боковое меню.
 */

export const app = 'min-h-dvh';
/** Шапка: липкая, полупрозрачная с размытием; при печати не нужна */
export const appHeader =
  'sticky top-0 z-30 border-b border-border bg-[rgba(10,14,20,0.9)] pt-[env(safe-area-inset-top,0px)] backdrop-blur-[12px] print:hidden! in-data-[theme=light]:bg-[rgba(255,255,255,0.92)] lg:flex lg:min-h-16 lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-0 lg:px-7 lg:py-0';
export const hdrRow = 'mx-auto flex max-w-[1100px] items-center gap-2 px-4 pt-2 pb-1 lg:contents';
/** Квадратная кнопка шапки (меню, закрыть) */
export const hdrBtn = 'grid size-[var(--tap)] shrink-0 place-items-center rounded-md text-foreground active:bg-surface-2';
export const hdrTitle = 'min-w-0 flex-1 lg:max-w-[280px] lg:min-w-[140px] lg:flex-[0_1_auto]';
export const hdrSection = 'truncate font-heading text-[17px] leading-[1.2] font-bold tracking-[0.005em] max-[601px]:text-[15px]';
export const hdrSub = 'flex min-w-0 items-center gap-2 text-[12px] text-muted-foreground';
export const hdrClub = 'min-w-0 truncate';
/** Кружок с инициалами (в шапке телефона и в боковом меню) */
export const avatarSm = 'grid size-[38px] shrink-0 place-items-center rounded-full bg-primary p-0 text-[14px] leading-none font-bold text-white';
export const appMain =
  'mx-auto max-w-[1100px] px-4 pt-3 pb-[calc(var(--tabbar-h)+var(--safe-b)+24px)] max-[381px]:px-3 print:max-w-none print:p-0 lg:max-w-[var(--content-w)] lg:px-7 lg:pt-5 lg:pb-10';
/** Карточка пользователя: крупный аватар, имя, логин и роль */
export const userCard = 'flex items-center gap-3';
export const userName = 'text-[17px] font-bold';

/** Вход, смена пароля, настройка клуба: карточка по центру на мягком свечении */
export const loginPage = 'grid min-h-dvh place-items-center bg-[radial-gradient(600px_400px_at_50%_20%,rgba(79,140,255,0.12),transparent_70%)] p-4';
export const loginCard = 'flex w-full max-w-[380px] flex-col gap-4';
export const loginBrand = 'mb-1 flex items-center justify-center gap-2.5 font-heading text-[22px] font-bold tracking-[0.005em] [&_.icon]:text-primary';
