import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';

/**
 * Числовое поле формы: пока человек печатает («12,» или «0,»), показывается то, что набрано; наружу уходит число или null.
 * Целые — только цифры; дробные — с запятой или точкой.
 */
export function NumField({ value, onChange, decimal, disabled, placeholder, label, max = 1_000_000_000 }: { value: number | null; onChange: (v: number | null) => void; decimal?: boolean; disabled?: boolean; placeholder?: string; label?: string; max?: number }) {
  const [text, setText] = useState(value === null ? '' : String(value).replace('.', ','));
  useEffect(() => {
    const cur = text.trim() === '' ? null : Number(text.replace(',', '.'));
    if (cur !== value) setText(value === null ? '' : String(value).replace('.', ','));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <Input
      type="text"
      inputMode={decimal ? 'decimal' : 'numeric'}
      value={text}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => {
        const raw = e.target.value.replace(decimal ? /[^\d.,]/g : /\D/g, '');
        setText(raw);
        if (raw === '' || raw === ',' || raw === '.') return onChange(null);
        const n = Number(raw.replace(',', '.'));
        if (Number.isFinite(n)) onChange(Math.min(n, max));
      }}
    />
  );
}

export const yesNo = (v: boolean | null) => (v === null ? '' : v ? 'yes' : 'no');
