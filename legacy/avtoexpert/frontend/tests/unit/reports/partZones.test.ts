import { describe, expect, it } from 'vitest';
import { ALL_PARTS, groupPartsByZone, zoneOfPart } from '@/features/reports/lib/partZones';

const parts = [
  { uz: 'Капот', ru: 'Капот', zone: 'front' },
  { uz: 'Чап олд эшик', ru: 'Дверь', zone: 'side' },
  { uz: 'Орқа бампер', ru: 'Бампер задний', zone: 'rear' },
  { uz: 'Своя деталь', ru: 'без зоны' },
];

describe('зоны частей', () => {
  it('раскладывает справочник по зонам и оставляет чужие в «Другое»', () => {
    const groups = groupPartsByZone(parts);
    expect(groups.map((group) => group.id)).toEqual(['front', 'side', 'rear', 'other']);
    expect(groups[0]?.options.map((part) => part.uz)).toEqual(['Капот']);
    expect(groups.at(-1)?.options.map((part) => part.uz)).toEqual(['Своя деталь']);
  });

  it('узнаёт зону выбранной части, а своё название оставляет на всём списке', () => {
    expect(zoneOfPart(parts, 'Капот')).toBe('front');
    expect(zoneOfPart(parts, 'как в акте')).toBe(ALL_PARTS);
  });
});
