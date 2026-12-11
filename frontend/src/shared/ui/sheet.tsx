import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { IconName } from '../icons';
import { Button, IconButton, type Tone } from './button';

/**
 * Кнопки внизу окна — в равновесии: каждая растёт от своей ширины на равную долю свободного места,
 * поэтому «Отмена» и «Сохранить» почти одной ширины, а длинная надпись с суммой («Принять · 1 250 000 сум») своё место сохраняет.
 */
export const sheetActions =
  'flex gap-2.5 [&_[data-slot=button]]:min-w-24 [&_[data-slot=button]]:flex-[1_1_auto] [&_[data-slot=button]]:text-center [&_[data-slot=button]]:leading-[1.2] [&_[data-slot=button]]:whitespace-normal';
/** Корзина бара: плавающая кнопка над нижними вкладками (на компьютере — у правого края рабочей области); «Корзина · N шт» слева, сумма справа */
export const cartBar =
  'fixed inset-x-3 bottom-[calc(var(--tabbar-h)+var(--safe-b)+10px)] z-25 mx-auto max-w-[700px] print:hidden! lg:right-7 lg:bottom-[calc(16px+var(--safe-b))] lg:left-[calc(var(--side-w)+28px)] [&_[data-slot=button]]:min-h-[54px] [&_[data-slot=button]]:w-full [&_[data-slot=button]]:shadow-[var(--shadow)] [&_[data-slot=button]>span]:flex [&_[data-slot=button]>span]:w-full [&_[data-slot=button]>span]:justify-between [&_[data-slot=button]>span]:gap-3';

export interface SheetProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  /** Пока идёт отправка — закрыть нельзя */
  locked?: boolean;
  /** Кнопки в шапке перед крестиком (например, «ⓘ Подробнее») */
  actions?: ReactNode;
}

/** Нажатие по уведомлению не должно закрывать открытое окно */
const fromToast = (e: { detail: { originalEvent: Event } }) => !!(e.detail.originalEvent.target as Element | null)?.closest?.('[data-sonner-toaster]');

/**
 * Единый диалог проекта на shadcn Dialog (Radix): шторка снизу на телефоне, окно по центру на планшете, панель справа на компьютере.
 * Закрытие: крестик, тап по фону, свайп вниз, Esc. Фокус держится внутри окна и возвращается на кнопку, которая его открыла.
 * Клавиатура телефона сама не выскакивает: при открытии фокус встаёт на окно, а не на первое поле.
 */
export function Sheet({ title, onClose, children, footer, wide, locked, actions }: SheetProps) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  // Окна открываются из кода, без кнопки-триггера Radix: запоминаем, где был фокус, и возвращаем его туда
  const [returnTo] = useState(() => document.activeElement as HTMLElement | null);

  useLayoutEffect(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
  }, []);

  const onTouchStart = (e: React.TouchEvent) => {
    drag.current = { y: e.touches[0].clientY, dy: 0 };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!drag.current || !panelRef.current) return;
    const dy = Math.max(0, e.touches[0].clientY - drag.current.y);
    drag.current.dy = dy;
    panelRef.current.style.transform = `translateY(${dy}px)`;
  };
  const onTouchEnd = () => {
    if (!drag.current || !panelRef.current) return;
    const { dy } = drag.current;
    panelRef.current.style.transform = '';
    drag.current = null;
    if (dy > 90 && !lockedRef.current) closeRef.current();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !lockedRef.current) closeRef.current();
      }}
    >
      <DialogContent
        ref={panelRef}
        className={wide ? 'min-[720px]:max-w-[640px]' : undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          panelRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
        }}
        onPointerDownOutside={(e) => fromToast(e) && e.preventDefault()}
        onFocusOutside={(e) => fromToast(e) && e.preventDefault()}
      >
        <DialogHeader onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
          <DialogTitle>{title}</DialogTitle>
          {actions}
          <IconButton icon="close" label="Закрыть" onClick={onClose} disabled={locked} />
        </DialogHeader>
        <DialogBody ref={bodyRef}>{children}</DialogBody>
        {footer && <DialogFooter>{footer}</DialogFooter>}
      </DialogContent>
    </Dialog>
  );
}

/** Стандартный футер: слева «Отмена», справа основное действие */
export function SheetActions({
  onCancel,
  cancelText = 'Отмена',
  primaryText,
  onPrimary,
  tone = 'primary',
  loading,
  disabled,
  primaryIcon,
  extra,
}: {
  onCancel: () => void;
  cancelText?: string;
  primaryText?: ReactNode;
  onPrimary?: () => void;
  tone?: Tone;
  loading?: boolean;
  disabled?: boolean;
  primaryIcon?: IconName;
  extra?: ReactNode;
}) {
  return (
    <div className={sheetActions}>
      <Button tone="secondary" onClick={onCancel} disabled={loading}>
        {cancelText}
      </Button>
      {extra}
      {primaryText && (
        <Button tone={tone} onClick={onPrimary} loading={loading} disabled={disabled} icon={primaryIcon}>
          {primaryText}
        </Button>
      )}
    </div>
  );
}
