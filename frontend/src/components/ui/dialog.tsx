import * as React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { cn } from '@/lib/utils';
import { dialogBody, dialogFooter, dialogHandle, dialogHeader, panelOverlay, panelSide, sheetOverlay, sheetPanel, sheetTitle } from './classes';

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

export { sheetOverlay, sheetPanel, sheetTitle } from './classes';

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
  <div ref={ref} data-slot="dialog-header" className={cn(dialogHeader, className)} {...props}>
    <div className={dialogHandle} aria-hidden />
    {children}
  </div>
));
DialogHeader.displayName = 'DialogHeader';

export const DialogBody = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} data-slot="dialog-body" className={cn(dialogBody, className)} {...props} />
));
DialogBody.displayName = 'DialogBody';

export const DialogFooter = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(({ className, ...props }, ref) => (
  <div ref={ref} data-slot="dialog-footer" className={cn(dialogFooter, className)} {...props} />
));
DialogFooter.displayName = 'DialogFooter';
