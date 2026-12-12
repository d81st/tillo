/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../../components/ui/dropdown-menu.solid';
import { Icon, type IconName } from '../icons.solid';
import { IconButton } from './button.solid';

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/**
 * Меню «⋯» (как shared/ui/menu.tsx): выпадает рядом с кнопкой, работает со стрелками и Esc.
 * Пункт выполняется после закрытия меню, когда фокус уже вернулся на «⋯» — окно, которое он откроет,
 * после закрытия вернёт фокус на эту же кнопку.
 */
export function Menu(props: { items: MenuItem[]; label?: string }) {
  let pending: (() => void) | null = null;
  const label = () => props.label ?? 'Ещё';
  const visible = () => props.items.filter(Boolean);
  return (
    <Show when={visible().length}>
      <DropdownMenu modal={false}>
        {/* Как у Radix: кнопка объявляет меню (aria-haspopup="menu"), data-state — состояние меню, а не подсказки */}
        <DropdownMenuTrigger as={(p: Record<string, unknown>) => <IconButton {...p} aria-haspopup="menu" data-state={p['aria-expanded'] ? 'open' : 'closed'} icon="more" label={label()} />} />
        <DropdownMenuContent
          // Клик внутри меню не «проваливается» в строку или карточку под ним: события из портала Solid
          // доносит до родителя-компонента, как React
          onClick={(e: MouseEvent) => e.stopPropagation()}
          onCloseAutoFocus={() => {
            const run = pending;
            pending = null;
            if (run) setTimeout(run, 0);
          }}
        >
          <DropdownMenuLabel>{label()}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <For each={visible()}>
            {(it) => (
              <DropdownMenuItem
                variant={it.danger ? 'destructive' : 'default'}
                disabled={it.disabled}
                onSelect={() => {
                  pending = it.onClick;
                }}
              >
                <Show when={it.icon}>
                  <Icon name={it.icon!} size={20} />
                </Show>
                <span>{it.label}</span>
              </DropdownMenuItem>
            )}
          </For>
        </DropdownMenuContent>
      </DropdownMenu>
    </Show>
  );
}
