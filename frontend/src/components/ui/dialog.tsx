import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';

/**
 * Диалог shadcn (Radix Dialog) в нашем оформлении: на телефоне — шторка снизу, на планшете — окно по центру,
 * на компьютере (от 1024px) — панель справа на всю высоту: страница слева остаётся видна (лёгкое затемнение, без размытия).
 * Подтверждения (AlertDialog) остаются окном по центру — это короткий вопрос, ему место перед глазами.
 * Окно лежит внутри подложки — так подложка прокручивает высокое окно, а клик по ней считается «снаружи».
 * Radix держит фокус внутри окна, закрывает по Esc и подписывает окно для экранных дикторов.
 */
export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogPortal = DialogPrimitive.Portal;

/** Подложка окна: затемняет и размывает страницу; data-slot="sheet-overlay" — признак открытого окна */
export const sheetOverlay =
  'fixed inset-0 z-80 flex animate-fade items-end justify-center bg-[rgba(3,6,10,0.66)] backdrop-blur-[4px] in-data-[theme=light]:bg-[rgba(15,22,35,0.4)] min-[720px]:items-center min-[720px]:p-6';
/** Само окно: шторка со скруглением сверху; с 720px — карточка по центру шириной 480px */
export const sheetPanel =
  'flex max-h-[92dvh] w-full max-w-[100vw] min-w-0 animate-sheet-up flex-col rounded-t-[22px] border border-b-0 border-border bg-card shadow-[var(--shadow)] [transition:transform_0.12s] focus:outline-none min-[720px]:max-h-[88vh] min-[720px]:max-w-[480px] min-[720px]:overflow-hidden min-[720px]:rounded-[22px] min-[720px]:border-b';
export const sheetTitle = 'flex min-w-0 flex-1 items-center gap-2 text-[17px] font-extrabold max-[601px]:text-[16px]';

/** Компьютер: подложка почти прозрачная и без размытия, панель прижата к правому краю на всю высоту */
const panelOverlay =
  'lg:items-stretch lg:justify-end lg:p-0 lg:bg-[rgba(3,6,10,0.32)] lg:backdrop-blur-none in-data-[theme=light]:lg:bg-[rgba(15,22,35,0.18)]';
const panelSide =
  'lg:h-dvh lg:max-h-none lg:animate-panel-in lg:rounded-none lg:rounded-l-[18px] lg:border-y-0 lg:border-r-0 lg:border-l lg:shadow-[-12px_0_40px_rgba(0,0,0,0.35)]';

export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & { overlayClassName?: string }
>(({ className, overlayClassName, children, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay data-slot="sheet-overlay" className={cn(sheetOverlay, panelOverlay, overlayClassName)}>
      <DialogPrimitive.Content ref={ref} data-slot="sheet" aria-describedby={undefined} className={cn(sheetPanel, panelSide, className)} {...props}>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Overlay>
  </DialogPrimitive.Portal>
));
DialogContent.displayName = DialogPrimitive.Content.displayName;

export const DialogTitle = React.forwardRef<React.ElementRef<typeof DialogPrimitive.Title>, React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>>(
  ({ className, ...props }, ref) => <DialogPrimitive.Title ref={ref} className={cn(sheetTitle, className)} {...props} />,
);
DialogTitle.displayName = DialogPrimitive.Title.displayName;

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => <DialogPrimitive.Description ref={ref} className={cn('text-muted-foreground', className)} {...props} />);
DialogDescription.displayName = DialogPrimitive.Description.displayName;

/**
 * Части окна (как DialogHeader / DialogFooter в shadcn); общие для Dialog и AlertDialog.
 * Шапка — с «ручкой» для свайпа вниз на телефоне; тело прокручивается; низ — с кнопками, над вырезом экрана.
 */
export const DialogHeader = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, children, ...props }, ref) => (
  <div ref={ref} data-slot="dialog-header" className={cn('relative flex touch-none items-center gap-2 border-b border-border pt-3.5 pr-2 pb-2.5 pl-[18px]', className)} {...props}>
    <div className="absolute top-1.5 left-1/2 h-1 w-10 [transform:translateX(-50%)] rounded-[4px] bg-border-strong min-[720px]:hidden" aria-hidden />
    {children}
  </div>
));
DialogHeader.displayName = 'DialogHeader';

export const DialogBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} data-slot="dialog-body" className={cn('flex min-w-0 flex-1 flex-col gap-3.5 overflow-x-hidden overflow-y-auto overscroll-contain px-[18px] py-4', className)} {...props} />
));
DialogBody.displayName = 'DialogBody';

export const DialogFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} data-slot="dialog-footer" className={cn('border-t border-border bg-card px-[18px] pt-3 pb-[calc(12px+var(--safe-b))]', className)} {...props} />
));
DialogFooter.displayName = 'DialogFooter';
