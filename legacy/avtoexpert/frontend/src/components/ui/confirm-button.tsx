import type * as React from 'react';
import { useId, useState } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Кнопка с подтверждением (shadcn AlertDialog) вместо системного confirm():
 * понятное окно с вопросом и двумя кнопками, одинаковое на телефоне и ПК.
 * С `confirmText` действие доступно, только когда этот текст введён в поле
 * (защита от случайного удаления важного). С `reasonLabel` нужно ещё указать
 * причину (не короче `reasonMinLength`), она передаётся в `onConfirm`.
 */
export function ConfirmButton({
  children,
  title,
  description,
  confirmLabel = 'Удалить',
  confirmText,
  reasonLabel,
  reasonMinLength = 5,
  onConfirm,
}: {
  /** Кнопка-триггер (например, `<Button variant="destructive">Удалить</Button>`). */
  children: React.ReactNode;
  title: string;
  description?: string;
  confirmLabel?: string;
  /** Что нужно ввести для подтверждения (например, номер заключения). */
  confirmText?: string;
  /** Подпись поля «причина» (например, для удаления выданного заключения). */
  reasonLabel?: string;
  reasonMinLength?: number;
  onConfirm: (reason?: string) => void | Promise<void>;
}) {
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');
  const inputId = useId();
  const reasonId = useId();
  const blocked =
    (confirmText !== undefined && typed.trim() !== confirmText.trim()) ||
    (reasonLabel !== undefined && reason.trim().length < reasonMinLength);

  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          setTyped('');
          setReason('');
        }
      }}
    >
      <AlertDialogTrigger asChild>{children}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        {reasonLabel !== undefined && (
          <div className="flex flex-col gap-2">
            <Label htmlFor={reasonId}>{reasonLabel}</Label>
            <textarea
              id={reasonId}
              value={reason}
              maxLength={500}
              rows={3}
              onChange={(e) => setReason(e.target.value)}
              className="min-h-16 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
            <p className="text-xs text-muted-foreground">
              Не короче {reasonMinLength} символов. Причина сохранится в журнале действий.
            </p>
          </div>
        )}
        {confirmText !== undefined && (
          <div className="flex flex-col gap-2">
            <Label htmlFor={inputId}>
              Для подтверждения введите: <span className="font-semibold">{confirmText}</span>
            </Label>
            <Input
              id={inputId}
              value={typed}
              autoComplete="off"
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>Отмена</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={blocked}
            onClick={() => void onConfirm(reasonLabel !== undefined ? reason.trim() : undefined)}
          >
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
