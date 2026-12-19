/** Классы панелей пульта — без разметки, общие для React и Solid */

/** Появление блока пульта: подъём снизу, по очереди (--i — номер блока) */
export const rise = 'animate-rise [animation-delay:calc(var(--i,0)*50ms)] motion-reduce:animate-none';
/** Шапка панели: заголовок слева, действия справа */
export const panelHead = 'flex flex-wrap items-center gap-2.5';
export const panelTitle =
  'mr-auto flex items-center gap-2 font-heading text-[13px] font-extrabold uppercase tracking-[0.06em] max-[601px]:font-sans';
export const panelActions = 'flex flex-wrap items-center gap-2';
