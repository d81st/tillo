import { For, onCleanup, Show } from 'solid-js';
import { Portal } from 'solid-js/web';
import type { ShiftReport } from '../../shared/types';
import { Button } from '../../shared/ui';
import { reportRows, reportTitle } from './report';

/** X- или Z-отчёт: чек на экране и та же лента на печать (стили .receipt и @media print — index.css) */
export function ReportSheet(props: { report: ShiftReport; onClose: () => void }) {
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
  window.addEventListener('keydown', onKey);
  onCleanup(() => window.removeEventListener('keydown', onKey));

  return (
    <div class="fixed inset-0 z-50 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={reportTitle(props.report)}>
      <div class="animate-fade absolute inset-0 bg-black/60" onClick={() => props.onClose()} />
      <div class="animate-toast relative flex max-h-[calc(100dvh-32px)] w-full max-w-[360px] flex-col gap-3">
        <div class="min-h-0 overflow-y-auto rounded-[8px] shadow-[0_10px_40px_rgba(0,0,0,0.45)]">
          <Receipt report={props.report} />
        </div>
        <div class="grid shrink-0 grid-cols-[1fr_2fr] gap-2">
          <Button onClick={() => props.onClose()}>Закрыть</Button>
          <Button variant="primary" onClick={() => window.print()}>
            Печать
          </Button>
        </div>
      </div>
      <Portal ref={(el) => el.classList.add('print-sheet')}>
        <Receipt report={props.report} />
      </Portal>
    </div>
  );
}

function Receipt(props: { report: ShiftReport }) {
  return (
    <div class="receipt">
      <For each={reportRows(props.report)}>
        {(r) => (
          <div class={`receipt-${r.kind}`}>
            <Show when={r.left}>
              <span>{r.left}</span>
            </Show>
            <Show when={r.right !== undefined}>
              <span>{r.right}</span>
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}
