/** @jsxImportSource solid-js */
import { Dialog as K } from '@kobalte/core/dialog';
import { splitProps, type JSX, type ComponentProps } from 'solid-js';
import { cn } from '@/lib/utils';
import { dialogBody, dialogFooter, dialogHandle, dialogHeader, panelOverlay, panelSide, sheetOverlay, sheetPanel, sheetTitle } from '@/components/ui/classes';

/**
 * Окно на Kobalte Dialog — то же, что components/ui/dialog.tsx на Radix: шторка снизу на телефоне, окно по центру
 * на планшете, панель справа на компьютере. Окно лежит внутри подложки: подложка прокручивает высокое окно,
 * а нажатие по ней считается «снаружи». Kobalte держит фокус внутри окна, закрывает по Esc и блокирует прокрутку страницы.
 */
export const Dialog = K;

type ContentProps = ComponentProps<typeof K.Content> & { class?: string; overlayClass?: string; children?: JSX.Element };

export function DialogContent(props: ContentProps) {
  const [local, rest] = splitProps(props, ['class', 'overlayClass', 'children']);
  return (
    <K.Portal>
      <K.Overlay data-slot="sheet-overlay" class={cn(sheetOverlay, panelOverlay, local.overlayClass)}>
        <K.Content data-slot="sheet" class={cn(sheetPanel, panelSide, local.class)} {...rest}>
          {local.children}
        </K.Content>
      </K.Overlay>
    </K.Portal>
  );
}

export function DialogTitle(props: ComponentProps<typeof K.Title> & { class?: string }) {
  const [local, rest] = splitProps(props, ['class']);
  return <K.Title class={cn(sheetTitle, local.class)} {...rest} />;
}

type Div = JSX.HTMLAttributes<HTMLDivElement>;

export function DialogHeader(props: Div) {
  const [local, rest] = splitProps(props, ['class', 'children']);
  return (
    <div data-slot="dialog-header" class={cn(dialogHeader, local.class)} {...rest}>
      <div class={dialogHandle} aria-hidden="true" />
      {local.children}
    </div>
  );
}

export function DialogBody(props: Div) {
  const [local, rest] = splitProps(props, ['class']);
  return <div data-slot="dialog-body" class={cn(dialogBody, local.class)} {...rest} />;
}

export function DialogFooter(props: Div) {
  const [local, rest] = splitProps(props, ['class']);
  return <div data-slot="dialog-footer" class={cn(dialogFooter, local.class)} {...rest} />;
}
