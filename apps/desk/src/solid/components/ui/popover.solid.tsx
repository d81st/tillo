/** @jsxImportSource solid-js */
import { Popover as K } from '@kobalte/core/popover';
import { splitProps, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { topLayer } from './layer';
import { popoverContent } from '@/components/ui/classes';

/**
 * Всплывающее окно рядом с полем (как components/ui/popover.tsx на Radix): снизу, от левого края поля, отступ 6 px,
 * не ближе 12 px к краю экрана; не помещается снизу — переворачивается наверх.
 * flip="top-start": Kobalte по умолчанию при нехватке места сбоку меняет и выравнивание (окно встаёт по правому
 * краю поля), а Radix сдвигает окно к краю экрана. Оставляем переворот только по высоте — сдвиг сделает slide.
 */
export function Popover(props: { open: boolean; onOpenChange: (open: boolean) => void; children: JSX.Element }) {
  return (
    <K open={props.open} onOpenChange={props.onOpenChange} placement="bottom-start" flip="top-start" gutter={6} overflowPadding={12}>
      {props.children}
    </K>
  );
}

export const PopoverTrigger = K.Trigger;

export function PopoverContent(props: Parameters<typeof K.Content>[0] & { class?: string; children: JSX.Element }) {
  const [local, rest] = splitProps(props, ['class', 'children']);
  return (
    <K.Portal ref={topLayer}>
      <K.Content class={cn(popoverContent, 'origin-[var(--kb-popover-content-transform-origin)]', local.class)} {...rest}>
        {local.children}
      </K.Content>
    </K.Portal>
  );
}
