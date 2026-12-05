import type { ReactNode } from 'react';
import { IconButton } from '../../../shared/ui';

/** Строка списка в форме (работа, запчасть, материал): поля и кнопка «убрать» */
export function RowCard({ children, onRemove, disabled, label }: { children: ReactNode; onRemove: () => void; disabled?: boolean; label: string }) {
  return (
    <div className="flex items-start gap-2 rounded-md border border-border bg-surface-2 p-2.5">
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-2">{children}</div>
      {!disabled && <IconButton icon="trash" label={`Убрать: ${label}`} onClick={onRemove} />}
    </div>
  );
}

/** Заменить элемент списка по номеру */
export function patchAt<T>(list: readonly T[], i: number, patch: Partial<T>): T[] {
  return list.map((x, j) => (j === i ? { ...x, ...patch } : x));
}
export function removeAt<T>(list: readonly T[], i: number): T[] {
  return list.filter((_, j) => j !== i);
}
