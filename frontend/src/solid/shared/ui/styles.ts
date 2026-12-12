import * as s from '../../../shared/ui/styles';

/**
 * Стили списков, карточек и строк — те же, что shared/ui/styles.ts. Помощники, которые там отдают свойства для React
 * (className), здесь отдают их для Solid (class).
 */
export * from '../../../shared/ui/styles';

const solid = <T extends { className: string }>(p: T) => {
  const { className, ...rest } = p;
  return { ...rest, class: className };
};

export const cardItem = (o?: Parameters<typeof s.cardItem>[0]) => solid(s.cardItem(o));
export const lineRow = (...a: Parameters<typeof s.lineRow>) => solid(s.lineRow(...a));
