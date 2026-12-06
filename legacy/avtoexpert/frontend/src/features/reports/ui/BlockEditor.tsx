import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { notify } from '@/shared/notifications/notify';
import { flushStoreSync } from '../hooks/useDebouncedStoreSync';
import { useIsMobile } from '../hooks/useIsMobile';
import { SECTIONS } from '../lib/sections';
import { draftAutosave, useDraftStatus } from '../model/draftAutosave';
import { useStepFeedback } from '../model/stepFeedback';
import Step1 from './Step1';
import Step2 from './Step2';
import Step3 from './Step3';

interface BlockEditorProps {
  step: 1 | 2 | 3;
  /** Правка сохранена: закрыть редактор и обновить страницу. */
  onDone: () => Promise<void>;
  /** Открыть этот раздел в мастере на всю ширину. */
  onOpenWizard: () => void;
}

/**
 * Правка раздела прямо на странице просмотра: поля того же шага мастера.
 * На ПК — внутри блока, на телефоне — панель снизу. Изменения уходят фоновым
 * сохранением; «Готово» дожидается отправки и закрывает правку. «Основное»
 * без верного номера и дат не сохранить, поэтому там «Готово» показывает ошибки.
 */
export function BlockEditor({ step, onDone, onOpenWizard }: BlockEditorProps) {
  const isMobile = useIsMobile();
  const [valid, setValid] = useState(false);
  const [busy, setBusy] = useState(false);
  const draftStatus = useDraftStatus((s) => s.status);
  const held = useDraftStatus((s) => s.held);

  const finish = async () => {
    if (busy) return;
    flushStoreSync();
    const feedback = useStepFeedback.getState();
    if (step === 1 && !valid) {
      feedback.requestShowErrors();
      return;
    }
    setBusy(true);
    try {
      if (feedback.currentDirty) await draftAutosave.flush(step);
      if (useDraftStatus.getState().status === 'error') {
        notify.error('Не удалось сохранить, проверьте интернет');
        return;
      }
      await onDone();
    } finally {
      setBusy(false);
    }
  };

  const form =
    step === 1 ? (
      <Step1 embedded onValidationChange={setValid} />
    ) : step === 2 ? (
      <Step2 embedded onValidationChange={setValid} />
    ) : (
      <Step3 embedded onValidationChange={setValid} />
    );

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
      <span className="w-full text-xs text-muted-foreground sm:mr-auto sm:w-auto">
        {draftStatus === 'pending' || draftStatus === 'saving'
          ? 'Сохраняется…'
          : draftStatus === 'saved'
            ? held > 0
              ? 'Сохранено, кроме полей с ошибками'
              : 'Изменения сохранены'
            : 'Изменения сохраняются сами'}
      </span>
      <Button variant="ghost" onClick={onOpenWizard} disabled={busy}>
        {isMobile ? 'В мастере' : 'Открыть в мастере'}
      </Button>
      <Button onClick={() => void finish()} disabled={busy}>
        {busy && <Loader2 className="animate-spin" />}
        Готово
      </Button>
    </div>
  );

  if (isMobile) {
    const section = SECTIONS[step - 1];
    return (
      <Dialog open onOpenChange={(open) => !open && void finish()}>
        <DialogContent className="top-auto bottom-0 left-0 max-h-[92dvh] max-w-none translate-x-0 translate-y-0 gap-4 overflow-y-auto rounded-t-2xl p-4">
          <DialogTitle>{section?.title}</DialogTitle>
          <DialogDescription className="sr-only">Правка раздела заключения</DialogDescription>
          {form}
          <div className="sticky -bottom-4 -mx-4 -mb-4 bg-background px-4 pb-4">{footer}</div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <div className="space-y-4 rounded-lg border border-primary/30 bg-muted/20 p-4">
      {form}
      {footer}
    </div>
  );
}
