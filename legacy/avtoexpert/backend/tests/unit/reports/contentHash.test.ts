import { describe, expect, it } from 'vitest';
import {
  type ContentParts,
  contentHash,
  editedAfterIssue,
} from '../../../src/modules/reports/reports.hash.js';

const parts = (): ContentParts => ({
  report: {
    id: 'r1',
    status: 'complete',
    updatedAt: new Date('2026-10-05T10:00:00Z'),
    version: 3,
    ownerName: 'Каримов',
    tqy: { b: 1, a: 2 },
  },
  collections: {
    repairWorksList: [
      { id: 'w1', reportId: 'r1', partName: 'Бампер', hours: 2 },
      { id: 'w2', reportId: 'r1', partName: 'Крыло', hours: 1 },
    ],
    paintWorksList: [],
    sparePartsList: [],
    materialsList: [],
  },
  photos: [
    { id: 'p1', caption: null, position: 1 },
    { id: 'p2', caption: 'Вид спереди', position: 2 },
  ],
});

describe('contentHash', () => {
  it('ignores service fields, re-created row ids and row order', () => {
    const base = contentHash(parts());
    const other = parts();
    other.report = { ...other.report, status: 'incomplete', version: 9, updatedAt: new Date() };
    other.collections.repairWorksList = [
      { id: 'x2', reportId: 'r1', partName: 'Крыло', hours: 1 },
      { id: 'x1', reportId: 'r1', partName: 'Бампер', hours: 2 },
    ];
    expect(contentHash(other)).toBe(base);
  });

  it('changes when data in the document changes', () => {
    const base = contentHash(parts());
    const owner = parts();
    owner.report = { ...owner.report, ownerName: 'Каримова' };
    expect(contentHash(owner)).not.toBe(base);

    const caption = parts();
    caption.photos = [{ id: 'p1', caption: 'Новая', position: 1 }, caption.photos[1]!];
    expect(contentHash(caption)).not.toBe(base);

    const order = parts();
    order.photos = [
      { id: 'p1', caption: null, position: 2 },
      { id: 'p2', caption: 'Вид спереди', position: 1 },
    ];
    expect(contentHash(order)).not.toBe(base);
  });
});

describe('contentHash и ФИО эксперта', () => {
  it('учитывает ФИО эксперта, а без него даёт прежний отпечаток', () => {
    const legacy = contentHash(parts());
    const withName = contentHash({ ...parts(), expertName: 'Taev Z.K.' });
    expect(withName).not.toBe(legacy);
    expect(contentHash({ ...parts(), expertName: 'Ivanov I.I.' })).not.toBe(withName);
    expect(contentHash({ ...parts(), expertName: undefined })).toBe(legacy);
  });
});

describe('editedAfterIssue', () => {
  it('is set only when a downloaded report changed since', () => {
    expect(editedAfterIssue({ issuedHash: null, contentHash: 'a' })).toBe(false);
    expect(editedAfterIssue({ issuedHash: 'a', contentHash: 'a' })).toBe(false);
    expect(editedAfterIssue({ issuedHash: 'a', contentHash: 'b' })).toBe(true);
  });
});
