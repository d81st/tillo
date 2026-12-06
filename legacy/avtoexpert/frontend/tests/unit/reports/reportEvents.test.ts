import { describe, expect, it } from 'vitest';
import type { ReportEvent } from '@/features/reports/types';
import { describeEvent, eventTime } from '@/features/reports/ui/ReportEvents';

const base: ReportEvent = {
  id: 1,
  reportId: 'r',
  reportNumber: '05-1/10/07',
  action: 'created',
  details: null,
  createdAt: '2026-10-05T10:00:00.000Z',
  updatedAt: '2026-10-05T10:25:00.000Z',
  actorId: 'a',
  actorName: 'Али',
  actorRole: 'creator',
  ownerId: 'a',
  ownerName: 'Али',
};

describe('report journal lines', () => {
  it('describes every action in plain words', () => {
    expect(describeEvent(base)).toBe('Создал(а) заключение');
    expect(describeEvent({ ...base, action: 'edited', details: { count: 1 } })).toBe('Изменил(а) данные');
    expect(describeEvent({ ...base, action: 'edited', details: { count: 7 } })).toMatch(/7 сохранений/);
    expect(describeEvent({ ...base, action: 'downloaded', details: { issued: true } })).toMatch(/выдан клиенту/);
    expect(describeEvent({ ...base, action: 'downloaded', details: { issued: false } })).toMatch(/не выдача/);
    expect(
      describeEvent({ ...base, action: 'transferred', details: { from_name: 'Админ', to_name: 'Али' } }),
    ).toBe('Передал(а) заключение: Админ → Али');
    expect(
      describeEvent({ ...base, action: 'deleted', details: { issued: true, reason: 'Клиент отказался' } }),
    ).toBe('Удалил(а) скачанное заключение. Причина: Клиент отказался');
    expect(describeEvent({ ...base, action: 'deleted', details: { issued: false } })).toMatch(/не скачивалось/);
  });

  it('shows the last save time for merged edits', () => {
    expect(eventTime({ ...base, action: 'edited' })).toBe(base.updatedAt);
    expect(eventTime(base)).toBe(base.createdAt);
    expect(eventTime({ ...base, action: 'downloaded' })).toBe(base.updatedAt);
    expect(describeEvent({ ...base, action: 'downloaded', details: { issued: true, count: 3 } })).toMatch(/3 раз/);
  });
});
