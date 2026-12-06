/**
 * Ф.И.О. или название организации: кириллица (с ў, қ, ғ, ҳ) или латиница
 * (с oʻ, gʻ), не меньше двух слов. Та же функция, что в форме
 * (`features/reports/lib/vehicleIds.ts`).
 */
export const OWNER_NAME_RE = /^[\p{L}"«„][\p{L}\p{M}0-9 .,'ʻʼ’‘`"«»„“()&№-]*$/u;

export function ownerNameError(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'Укажите Ф.И.О. владельца';
  if (!OWNER_NAME_RE.test(v)) {
    return 'Только буквы (кириллица или латиница), пробелы, дефис и апостроф';
  }
  if (v.split(/\s+/).filter((w) => /\p{L}/u.test(w)).length < 2) {
    return 'Укажите фамилию и имя полностью';
  }
  return null;
}
