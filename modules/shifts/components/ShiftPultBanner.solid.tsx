/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { useAuth } from '@/solid/shared/auth';
import { Icon } from '@/solid/shared/icons.solid';
import { useSummary, useSummaryRefresh } from '@/solid/shared/summary';
import { Button } from '@/solid/shared/ui';
import OpenShiftSheet from './OpenShiftSheet.solid';

/**
 * Часть пульта от «Смены» (место banner, учебник, глава 10): полоса «Смена не открыта» над пультом и окно открытия.
 * Видна тому, кто может открыть смену, пока смены нет; после открытия пульт обновляет сводку.
 */
export default function ShiftPultBanner() {
  const { can } = useAuth();
  const sm = useSummary();
  const refreshSummary = useSummaryRefresh();
  const [open, setOpen] = createSignal(false);
  return (
    <>
      <Show when={sm() && !sm()?.shift && can('shift.open')}>
        <div class="flex min-h-[var(--tap)] w-full items-center gap-3 rounded-lg border border-[rgba(79,140,255,0.35)] bg-[var(--accent-soft)] px-3.5 py-3 text-left text-primary">
          <Icon name="shift" size={24} />
          <span class="min-w-0 flex-1 text-foreground">
            <b>Смена не открыта.</b> Старт сессий и продажи недоступны.
          </span>
          <Button tone="primary" size="sm" onClick={() => setOpen(true)}>
            Открыть смену
          </Button>
        </div>
      </Show>
      <Show when={open()}>
        <OpenShiftSheet
          onClose={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            void refreshSummary();
          }}
        />
      </Show>
    </>
  );
}
