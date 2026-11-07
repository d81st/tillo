import { useRef } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Icon, type IconName } from '../icons';
import { IconButton } from './button';

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * Меню «⋯» на shadcn DropdownMenu: выпадает рядом с кнопкой, работает со стрелками и Esc.
 * Пункт выполняется после закрытия меню — так окно, которое он откроет, получает фокус.
 */
export function Menu({ items, label = 'Ещё' }: { items: MenuItem[]; label?: string }) {
  // Действие ждёт, пока меню закроется и фокус вернётся на «⋯»: тогда окно, которое оно откроет,
  // после закрытия вернёт фокус на эту же кнопку
  const pending = useRef<(() => void) | null>(null);
  const visible = items.filter(Boolean);
  if (!visible.length) return null;
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <IconButton icon="more" label={label} onClick={(e) => e.stopPropagation()} />
      </DropdownMenuTrigger>
      {/* Клик внутри меню не должен «проваливаться» в строку или карточку под ним */}
      <DropdownMenuContent
        onClick={(e) => e.stopPropagation()}
        onCloseAutoFocus={() => {
          const run = pending.current;
          pending.current = null;
          if (run) setTimeout(run, 0);
        }}
      >
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {visible.map((it) => (
          <DropdownMenuItem
            key={it.label}
            variant={it.danger ? 'destructive' : 'default'}
            disabled={it.disabled}
            onSelect={() => {
              pending.current = it.onClick;
            }}
          >
            {it.icon && <Icon name={it.icon} size={20} />}
            <span>{it.label}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
