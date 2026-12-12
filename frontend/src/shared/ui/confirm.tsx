import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DialogBody, DialogFooter, DialogHeader } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from './button';
import { Field } from './fields';
import { sheetActions } from './sheet';

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  confirmText?: string;
  danger?: boolean;
  /** Требовать причину (вернётся строкой) */
  reason?: { label: string; placeholder?: string; required?: boolean; initial?: string };
}
export type ConfirmFn = (o: ConfirmOptions) => Promise<{ ok: boolean; reason: string }>;
const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: { ok: boolean; reason: string }) => void; returnTo: HTMLElement | null }) | null>(null);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const confirm = useCallback<ConfirmFn>(
    (o) =>
      new Promise((resolve) => {
        setReason(o.reason?.initial ?? '');
        setTried(false);
        setState({ ...o, resolve, returnTo: document.activeElement as HTMLElement | null });
      }),
    [],
  );
  const finish = (ok: boolean) => {
    state?.resolve({ ok, reason: reason.trim() });
    setState(null);
  };
  // Причина — как на сервере: не короче 3 символов
  const reasonMissing = !!state?.reason?.required && reason.trim().length < 3;
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {state && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) finish(false);
          }}
        >
          <AlertDialogContent
            {...(state.message ? {} : { 'aria-describedby': undefined })}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              if (state.returnTo?.isConnected) state.returnTo.focus({ preventScroll: true });
            }}
          >
            <DialogHeader>
              <AlertDialogTitle>{state.title}</AlertDialogTitle>
            </DialogHeader>
            <DialogBody>
              {state.message && (
                <AlertDialogDescription asChild>
                  <div className="text-muted-foreground">{state.message}</div>
                </AlertDialogDescription>
              )}
              {state.reason && (
                <Field label={state.reason.label} error={tried && reasonMissing ? 'Укажите причину — минимум 3 символа' : undefined}>
                  <Input type="text" value={reason} placeholder={state.reason.placeholder} onChange={(e) => setReason(e.target.value)} maxLength={200} />
                </Field>
              )}
            </DialogBody>
            <DialogFooter>
              <div className={sheetActions}>
                <AlertDialogCancel asChild>
                  <Button tone="secondary">Отмена</Button>
                </AlertDialogCancel>
                <Button tone={state.danger ? 'danger' : 'primary'} onClick={() => (reasonMissing ? setTried(true) : finish(true))}>
                  {state.confirmText ?? 'Подтвердить'}
                </Button>
              </div>
            </DialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used within ConfirmProvider');
  return ctx;
}
