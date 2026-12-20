// Не @kobalte/core/alert-dialog: его модуль при подключении делает Object.assign(DialogRoot, …) и подменяет Content
// у обычного Dialog — все окна сайта получали бы роль alertdialog. Роль задаём сами на обычном окне.
import { Dialog as K } from '@kobalte/core/dialog';
import { createSignal, Show } from 'solid-js';
import { sheetOverlay, sheetPanel, sheetTitle } from '@/components/ui/classes';
import { dialogBody, dialogFooter, dialogHandle, dialogHeader } from '@/components/ui/classes';
import { sheetActions } from '../shared/ui/classes';
import type { ConfirmFn, ConfirmOptions } from '../shared/ui/feedback.types';
import { Input } from '../solid/components/ui/parts.solid';
import { Button, Field } from '../solid/shared/ui';

type Pending = ConfirmOptions & { resolve: (v: { ok: boolean; reason: string }) => void; returnTo: HTMLElement | null };
const [state, setState] = createSignal<Pending | null>(null);
const [reason, setReason] = createSignal('');
const [tried, setTried] = createSignal(false);

/** Подтверждение действия: окно с ролью alertdialog, по желанию — с причиной (вернётся строкой) */
export const confirm: ConfirmFn = (o) =>
  new Promise((resolve) => {
    setReason(o.reason?.initial ?? '');
    setTried(false);
    setState({ ...o, resolve, returnTo: document.activeElement as HTMLElement | null });
  });

/**
 * Окно подтверждения (роль alertdialog на окне Kobalte): фокус на кнопках, нажатие мимо окна его не закрывает — только «Отмена»,
 * «Подтвердить» или Esc. После закрытия фокус возвращается туда, где был.
 */
export function ConfirmHost() {
  const finish = (ok: boolean) => {
    const s = state();
    s?.resolve({ ok, reason: reason().trim() });
    setState(null);
  };
  // Причина — как на сервере: не короче 3 символов
  const reasonMissing = () => !!state()?.reason?.required && reason().trim().length < 3;
  return (
    <Show when={state()} keyed>
      {(s) => (
        <K open onOpenChange={(open) => !open && finish(false)}>
          <K.Portal>
            <K.Overlay data-slot="sheet-overlay" class={sheetOverlay}>
              <K.Content
                data-slot="sheet"
                role="alertdialog"
                class={sheetPanel}
                onPointerDownOutside={(e) => e.preventDefault()}
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  if (s.returnTo?.isConnected) s.returnTo.focus({ preventScroll: true });
                }}
              >
                <div data-slot="dialog-header" class={dialogHeader}>
                  <div class={dialogHandle} aria-hidden="true" />
                  <K.Title class={sheetTitle}>{s.title}</K.Title>
                </div>
                <div data-slot="dialog-body" class={dialogBody}>
                  <Show when={s.message}>
                    <K.Description as="div" class="text-muted-foreground">
                      {s.message}
                    </K.Description>
                  </Show>
                  <Show when={s.reason}>
                    {(r) => (
                      <Field label={r().label} error={tried() && reasonMissing() ? 'Укажите причину — минимум 3 символа' : undefined}>
                        <Input type="text" value={reason()} placeholder={r().placeholder} onInput={(e) => setReason(e.currentTarget.value)} maxLength={200} />
                      </Field>
                    )}
                  </Show>
                </div>
                <div data-slot="dialog-footer" class={dialogFooter}>
                  <div class={sheetActions}>
                    <K.CloseButton as={Button} tone="secondary">
                      Отмена
                    </K.CloseButton>
                    <Button tone={s.danger ? 'danger' : 'primary'} onClick={() => (reasonMissing() ? setTried(true) : finish(true))}>
                      {s.confirmText ?? 'Подтвердить'}
                    </Button>
                  </div>
                </div>
              </K.Content>
            </K.Overlay>
          </K.Portal>
        </K>
      )}
    </Show>
  );
}
