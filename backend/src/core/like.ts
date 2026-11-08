/** Максимальная длина строки поиска: длинный ввод обрезается, а не превращается в тяжёлый запрос */
export const MAX_SEARCH = 100;

/** Символы шаблона LIKE из ввода — буквально, а не как «любой символ» (в SQL — ESCAPE '\') */
export function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Шаблон «содержит» для LIKE: обрезанный, в нижнем регистре, со спецсимволами как обычными буквами */
export function likeContains(raw: string, max = MAX_SEARCH): string {
  return `%${likeEscape(raw.trim().slice(0, max).toLowerCase())}%`;
}
