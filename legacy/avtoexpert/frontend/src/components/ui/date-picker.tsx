import { CalendarIcon } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/** 'YYYY-MM-DD' ↔ Date в местном времени (без сдвига часового пояса). */
export function parseIsoDate(value: string | null | undefined): Date | undefined {
  const m = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return undefined;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function toIsoDate(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** '2026-10-04' → «04.10.2026». */
export function formatRuDate(value: string | null | undefined): string {
  const m = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/** Маска «ДД.ММ.ГГГГ»: точки ставятся сами. */
export function maskRuDate(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}.${d.slice(2)}`;
  return `${d.slice(0, 2)}.${d.slice(2, 4)}.${d.slice(4)}`;
}

/** «04.10.2026» → '2026-10-04'; `null`, если такой даты нет (31.02). */
export function ruDateToIso(text: string): string | null {
  const m = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (!m) return null;
  const date = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  if (date.getDate() !== Number(m[1]) || date.getMonth() !== Number(m[2]) - 1) return null;
  if (date.getFullYear() < 1950) return null;
  return toIsoDate(date);
}

/**
 * Дата: поле с маской «ДД.ММ.ГГГГ» и кнопка календаря shadcn. Значение
 * хранится строкой 'YYYY-MM-DD', как в формах мастера.
 */
export function DatePicker({
  id,
  value,
  onChange,
  onBlur,
  placeholder = 'ДД.ММ.ГГГГ',
  invalid,
  toDate,
}: {
  id?: string;
  value: string | undefined;
  onChange: (value: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  invalid?: boolean;
  /** Последняя доступная дата (например, сегодня). */
  toDate?: Date;
}) {
  const [open, setOpen] = useState(false);
  const selected = parseIsoDate(value);
  const [text, setText] = useState(() => formatRuDate(value));

  // Дата пришла снаружи (календарь, загрузка заключения): показать её.
  useEffect(() => {
    setText((current) =>
      ruDateToIso(current) === (value || null) ? current : formatRuDate(value),
    );
  }, [value]);

  return (
    <div className="relative">
      <Input
        id={id}
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        className="pr-10 tabular-nums"
        value={text}
        onChange={(e) => {
          const masked = maskRuDate(e.target.value);
          setText(masked);
          const iso = ruDateToIso(masked);
          if (iso) onChange(iso);
          else if (masked === '') onChange('');
        }}
        onBlur={() => {
          // Недописанная или несуществующая дата: вернуть последнюю верную.
          if (text && !ruDateToIso(text)) setText(formatRuDate(value));
          onBlur?.();
        }}
      />
      <Popover
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) onBlur?.();
        }}
      >
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Открыть календарь"
            className="absolute top-1/2 right-0.5 size-8 -translate-y-1/2 text-muted-foreground"
          >
            <CalendarIcon />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="end">
          <Calendar
            mode="single"
            selected={selected}
            defaultMonth={selected}
            captionLayout="dropdown"
            startMonth={new Date(2015, 0)}
            endMonth={toDate}
            disabled={toDate ? { after: toDate } : undefined}
            onSelect={(d) => {
              if (d) onChange(toIsoDate(d));
              setOpen(false);
              onBlur?.();
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
