import type { ZodType } from 'zod';
import {
  damageSchema,
  materialSchema,
  paintWorkSchema,
  repairWorkSchema,
  sparePartSchema,
} from '@/features/reports/schema/step4.schema';
import type { Step4Data } from '../types';

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' || v === 0 || Array.isArray(v);

/**
 * Поля раздела с неверным значением (по схеме формы): их черновик не
 * сохраняет, на сервере остаётся прежнее значение. Пустое поле неверным не
 * считается — стереть значение можно. Списки шага 4 проверяются построчно
 * в {@link draftStep4}.
 */
export function invalidFields(schema: ZodType, data: object): string[] {
  const result = schema.safeParse(data);
  if (result.success) return [];
  const values = data as Record<string, unknown>;
  const names = new Set<string>();
  for (const issue of result.error.issues) {
    const key = issue.path[0];
    if (typeof key === 'string' && !isEmpty(values[key])) names.add(key);
  }
  return [...names];
}

/** Имя поля формы → имя на сервере: `vin_code` → `vinCode`. */
export const apiFieldName = (formName: string) =>
  formName.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/** Черновик без неверных полей (имена — как в форме). */
export function withoutFields(
  payload: Record<string, unknown>,
  formNames: readonly string[],
): Record<string, unknown> {
  const drop = new Set(formNames.flatMap((n) => [n, apiFieldName(n)]));
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !drop.has(key)));
}

/**
 * Черновик шага 4 для фонового сохранения. Строки, которые ещё не дописаны
 * (нет названия, нормо-часов, цены), сервер не примет, поэтому они
 * придерживаются в браузере, пока их не заполнят. `held` — сколько начатых, но
 * недописанных строк придержано; совсем пустая новая строка ошибкой не
 * считается (в неё ещё ничего не вводили).
 */
export function draftStep4(step4: Step4Data): { data: Step4Data; held: number } {
  let held = 0;
  const keep = <T>(rows: T[], ok: (row: T) => boolean, blank: (row: T) => boolean) =>
    rows.filter((row) => {
      if (ok(row)) return true;
      if (!blank(row)) held++;
      return false;
    });
  const empty = (v: string | undefined) => !v?.trim();

  const tqy = step4.tqy
    ? {
        ...step4.tqy,
        elements: keep(
          step4.tqy.elements,
          (e) => Boolean(e.code),
          () => true,
        ),
      }
    : step4.tqy;

  return {
    data: {
      ...step4,
      hourly_sources: keep(
        step4.hourly_sources ?? [],
        (s) => !empty(s.name),
        (s) => !s.rate,
      ),
      tqy,
      damages: keep(
        step4.damages ?? [],
        (d) => damageSchema.safeParse(d).success,
        (d) => empty(d.part) && empty(d.damage) && empty(d.note),
      ),
      repair_works: keep(
        step4.repair_works,
        (r) => repairWorkSchema.safeParse(r).success,
        (r) => empty(r.part_name) && !r.hours,
      ),
      paint_works: keep(
        step4.paint_works,
        (r) => paintWorkSchema.safeParse(r).success,
        (r) => empty(r.part_name) && !r.paint_hours && !r.polish_hours,
      ),
      spare_parts: keep(
        step4.spare_parts,
        (r) => sparePartSchema.safeParse(r).success,
        (r) => empty(r.name) && !r.price,
      ),
      materials: keep(
        step4.materials,
        (r) => materialSchema.safeParse(r).success,
        (r) => empty(r.name) && !r.price,
      ),
    },
    held,
  };
}
