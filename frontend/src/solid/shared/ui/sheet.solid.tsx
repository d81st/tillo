/** @jsxImportSource solid-js */
import { onCleanup, onMount, Show, untrack, type JSX } from 'solid-js';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog.solid';
import { sheetActions } from '../../../shared/ui/classes';
import type { IconName } from '../icons.solid';
import { Button, IconButton, type Tone } from './button.solid';

export interface SheetProps {
  title: JSX.Element;
  onClose: () => void;
  children: JSX.Element;
  footer?: JSX.Element;
  wide?: boolean;
  /** Пока идёт отправка — закрыть нельзя */
  locked?: boolean;
  /** Кнопки в шапке перед крестиком (например, «ⓘ Подробнее») */
  actions?: JSX.Element;
}

/** Нажатие по уведомлению не должно закрывать открытое окно */
const fromToast = (e: { detail: { originalEvent: Event } }) => !!(e.detail.originalEvent.target as Element | null)?.closest?.('[data-sonner-toaster]');

/**
 * Единый диалог проекта (как shared/ui/sheet.tsx): шторка снизу на телефоне, окно по центру на планшете, панель справа
 * на компьютере. Закрытие: крестик, тап по фону, свайп вниз, Esc. Фокус держится внутри окна и возвращается на кнопку,
 * которая его открыла. Клавиатура телефона сама не выскакивает: при открытии фокус встаёт на окно, а не на первое поле.
 */
export function Sheet(props: SheetProps) {
  let body!: HTMLDivElement;
  let panel!: HTMLDivElement;
  let drag: { y: number; dy: number } | null = null;
  // Окна открываются из кода, без кнопки-триггера: запоминаем, где был фокус, и возвращаем его туда
  const returnTo = document.activeElement as HTMLElement | null;
  onMount(() => {
    body.scrollTop = 0;
    // Как FocusScope у Radix: кнопку с фокусом убрали из окна (выбрали товар в списке поиска, строка пропала
    // по живым данным) — фокус уходит на само окно, а не на страницу; иначе Esc и Tab перестали бы работать в окне
    const mo = new MutationObserver((ms) => {
      if (document.activeElement === document.body && panel.isConnected && ms.some((m) => m.removedNodes.length)) panel.focus({ preventScroll: true });
    });
    mo.observe(panel, { childList: true, subtree: true });
    onCleanup(() => mo.disconnect());
  });

  const onTouchStart = (e: TouchEvent) => {
    drag = { y: e.touches[0].clientY, dy: 0 };
  };
  const onTouchMove = (e: TouchEvent) => {
    if (!drag) return;
    const dy = Math.max(0, e.touches[0].clientY - drag.y);
    drag.dy = dy;
    panel.style.transform = `translateY(${dy}px)`;
  };
  const onTouchEnd = () => {
    if (!drag) return;
    const { dy } = drag;
    panel.style.transform = '';
    drag = null;
    if (dy > 90 && !props.locked) props.onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !props.locked) props.onClose();
      }}
    >
      <DialogContent
        ref={panel}
        class={props.wide ? 'min-[720px]:max-w-[640px]' : undefined}
        onOpenAutoFocus={(e: Event) => {
          e.preventDefault();
          // Вне отслеживания: Kobalte вызывает это внутри своего эффекта, и всё, что прочтут обработчики фокуса
          // (подсказка на кнопке, с которой ушёл фокус), стало бы его зависимостью — эффект перезапустился бы
          // и «закрыл» окно для фокуса, вернув его на кнопку
          // Не сразу, а сразу после текущих эффектов: у вложенного окна Kobalte ставит родительское на паузу эффектом,
          // и до его срабатывания ловушка фокуса родителя возвращала бы фокус на кнопку, открывшую это окно.
          // Поле с автофокусом (autofocus) к этому моменту уже в фокусе — его не перебиваем
          untrack(() =>
            queueMicrotask(() => {
              if (panel.isConnected && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
            }),
          );
        }}
        onCloseAutoFocus={(e: Event) => {
          e.preventDefault();
          if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
        }}
        onPointerDownOutside={(e) => fromToast(e) && e.preventDefault()}
        onFocusOutside={(e) => fromToast(e) && e.preventDefault()}
      >
        <DialogHeader onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
          <DialogTitle>{props.title}</DialogTitle>
          {props.actions}
          <IconButton icon="close" label="Закрыть" onClick={() => props.onClose()} disabled={props.locked} />
        </DialogHeader>
        <DialogBody ref={body}>{props.children}</DialogBody>
        <Show when={props.footer}>
          <DialogFooter>{props.footer}</DialogFooter>
        </Show>
      </DialogContent>
    </Dialog>
  );
}

/** Стандартный футер: слева «Отмена», справа основное действие */
export function SheetActions(props: {
  onCancel: () => void;
  cancelText?: string;
  primaryText?: JSX.Element;
  onPrimary?: () => void;
  tone?: Tone;
  loading?: boolean;
  disabled?: boolean;
  primaryIcon?: IconName;
  extra?: JSX.Element;
}) {
  return (
    <div class={sheetActions}>
      <Button tone="secondary" onClick={() => props.onCancel()} disabled={props.loading}>
        {props.cancelText ?? 'Отмена'}
      </Button>
      {props.extra}
      <Show when={props.primaryText}>
        <Button tone={props.tone ?? 'primary'} onClick={() => props.onPrimary?.()} loading={props.loading} disabled={props.disabled} icon={props.primaryIcon}>
          {props.primaryText}
        </Button>
      </Show>
    </div>
  );
}
