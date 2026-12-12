/** @jsxImportSource solid-js */
import { DropdownMenu as K } from '@kobalte/core/dropdown-menu';
import { splitProps, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { topLayer } from './layer';
import { menuContent, menuItem, menuLabel, menuSeparator } from '@/components/ui/classes';

/**
 * Выпадающее меню (как components/ui/dropdown-menu.tsx на Radix): стрелки, Enter, Esc, фокус возвращается на кнопку.
 * Снизу, по правому краю кнопки, отступ 6 px, не ближе 12 px к краю экрана; переворачивается только по высоте
 * (сбоку окно сдвигается к краю экрана, как у Radix — см. popover.solid.tsx).
 */
export function DropdownMenu(props: { children: JSX.Element; modal?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  return (
    <K modal={props.modal} open={props.open} onOpenChange={props.onOpenChange} placement="bottom-end" flip="top-end" gutter={6} overflowPadding={12}>
      {props.children}
    </K>
  );
}

export const DropdownMenuTrigger = K.Trigger;

export function DropdownMenuContent(props: Parameters<typeof K.Content>[0] & { class?: string; children: JSX.Element }) {
  const [local, rest] = splitProps(props, ['class', 'children']);
  return (
    <K.Portal ref={topLayer}>
      <K.Content aria-orientation="vertical" class={cn(menuContent, 'origin-[var(--kb-menu-content-transform-origin)]', local.class)} {...rest}>
        {local.children}
      </K.Content>
    </K.Portal>
  );
}

export function DropdownMenuItem(props: Parameters<typeof K.Item>[0] & { class?: string; variant?: 'default' | 'destructive'; children: JSX.Element }) {
  const [local, rest] = splitProps(props, ['class', 'variant']);
  return <K.Item data-variant={local.variant ?? 'default'} class={cn(menuItem, local.class)} {...rest} />;
}

/** Подпись меню — простой блок, как Label у Radix (не группа) */
export function DropdownMenuLabel(props: { class?: string; children: JSX.Element }) {
  return <div class={cn(menuLabel, props.class)}>{props.children}</div>;
}

export function DropdownMenuSeparator(props: { class?: string }) {
  return <div role="separator" aria-orientation="horizontal" class={cn(menuSeparator, props.class)} />;
}
