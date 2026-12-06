import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

export interface ComboboxOption {
  value: string;
  /** Подсказка рядом со значением, например перевод цвета. */
  hint?: string;
}

/** Часть списка с заголовком, например зона автомобиля. */
export interface ComboboxGroup {
  label: string;
  options: readonly ComboboxOption[];
}

/**
 * Список с поиском (shadcn Combobox) и возможностью вписать своё значение:
 * если введённого нет в списке, появляется пункт «Использовать «…»».
 */
export function Combobox({
  id,
  value,
  onChange,
  onBlur,
  options = [],
  groups,
  placeholder = 'Выберите или впишите',
  searchPlaceholder = 'Поиск…',
  allowCustom = true,
  invalid,
  transform,
}: {
  id?: string;
  value: string | undefined;
  onChange: (value: string) => void;
  onBlur?: () => void;
  options?: readonly ComboboxOption[];
  /** Если заданы, список делится заголовками, а плоский `options` не показывается. */
  groups?: readonly ComboboxGroup[];
  placeholder?: string;
  searchPlaceholder?: string;
  allowCustom?: boolean;
  invalid?: boolean;
  /** Обработка введённого своего значения (например, заглавные буквы). */
  transform?: (raw: string) => string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const listed = groups ? groups.flatMap((group) => group.options) : options;
  const custom = (transform ? transform(search) : search).trim();
  const exists = listed.some((o) => o.value.toLowerCase() === custom.toLowerCase());
  const choose = (v: string) => {
    onChange(v);
    setOpen(false);
    setSearch('');
    onBlur?.();
  };
  const hint = listed.find((o) => o.value === value)?.hint;
  const item = (o: ComboboxOption) => (
    <CommandItem
      key={o.value}
      value={`${o.value} ${o.hint ?? ''}`}
      onSelect={() => choose(o.value)}
    >
      <CheckIcon className={cn(value === o.value ? 'opacity-100' : 'opacity-0')} />
      <span>{o.value}</span>
      {o.hint && <span className="text-muted-foreground">— {o.hint}</span>}
    </CommandItem>
  );

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) onBlur?.();
      }}
    >
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-invalid={invalid || undefined}
          className={cn(
            'w-full justify-between px-3 font-normal',
            !value && 'text-muted-foreground',
          )}
        >
          <span className="truncate">
            {value || placeholder}
            {hint && <span className="ml-2 text-muted-foreground">— {hint}</span>}
          </span>
          <ChevronsUpDownIcon className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command>
          <CommandInput placeholder={searchPlaceholder} value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>{allowCustom ? 'Нет в списке' : 'Ничего не найдено'}</CommandEmpty>
            {allowCustom && custom && !exists && (
              <CommandGroup>
                <CommandItem value={`__custom__${custom}`} onSelect={() => choose(custom)}>
                  <PlusIcon />
                  Использовать «{custom}»
                </CommandItem>
              </CommandGroup>
            )}
            {groups ? (
              groups.map((group) => (
                <CommandGroup key={group.label} heading={group.label}>
                  {group.options.map(item)}
                </CommandGroup>
              ))
            ) : (
              <CommandGroup>{options.map(item)}</CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
