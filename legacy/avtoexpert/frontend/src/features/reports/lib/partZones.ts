/**
 * Зоны акта осмотра. В справочнике у части уже есть `zone`; в документ
 * по-прежнему пишется узбекское название, зона только сужает список.
 */
export const PART_ZONES = [
  { id: 'front', label: 'Перед' },
  { id: 'side', label: 'Бок' },
  { id: 'rear', label: 'Зад' },
  { id: 'chassis', label: 'Ходовая' },
  { id: 'engine', label: 'Двигатель' },
  { id: 'interior', label: 'Салон' },
] as const;

export const ALL_PARTS = 'all';

export interface PartZoneGroup<T> {
  id: string;
  label: string;
  options: T[];
}

const KNOWN = new Set<string>(PART_ZONES.map((zone) => zone.id));

/** Части справочника по зонам, в фиксированном порядке. Чужая зона — в «Другое». */
export function groupPartsByZone<T extends { zone?: string }>(
  parts: readonly T[],
): PartZoneGroup<T>[] {
  const buckets = new Map<string, T[]>();
  const extra: T[] = [];
  for (const part of parts) {
    if (part.zone && KNOWN.has(part.zone)) {
      const list = buckets.get(part.zone) ?? [];
      list.push(part);
      buckets.set(part.zone, list);
    } else {
      extra.push(part);
    }
  }
  const groups: PartZoneGroup<T>[] = PART_ZONES.filter(
    (zone) => (buckets.get(zone.id)?.length ?? 0) > 0,
  ).map((zone) => ({
    id: zone.id,
    label: zone.label,
    options: buckets.get(zone.id) ?? [],
  }));
  if (extra.length > 0) groups.push({ id: 'other', label: 'Другое', options: extra });
  return groups;
}

/** Зона уже выбранной части; своё название и пустое поле — весь список. */
export function zoneOfPart(parts: readonly { uz: string; zone?: string }[], uz: string): string {
  const zone = parts.find((part) => part.uz === uz)?.zone;
  return zone && KNOWN.has(zone) ? zone : ALL_PARTS;
}
