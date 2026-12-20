/** @jsxImportSource solid-js */
import { createMemo, Show } from 'solid-js';
import { formatDateTime, formatTime } from '@/shared/format';
import type { ActivityItem, PultCtx } from '@/shared/screens';
import type { Summary } from '@/shared/types';
import { rpc } from '@/shared/rpc';
import { createLiveQuery } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { useNavigate } from '@/solid/shared/router';
import { useSummary } from '@/solid/shared/summary';
import { Button } from '@/solid/shared/ui';
import { Panel, calm } from '@modules/pult/components/parts.solid';
import { noteHead, noteMeta, noteText } from '../shifts.classes';
import type { Handover } from '../shifts.types';
import { HANDOVER_TOPICS } from './OpenShiftSheet.solid';

/**
 * Часть пульта от «Смены» (место team, учебник, глава 10): панель «Смена» — кто на смене, чек-лист, кто ещё работал
 * сегодня, записка прошлой смены. Пульт про смену ничего не знает: часть приносит модуль (shifts.screen.ts).
 */
export default function ShiftPultTeam(props: PultCtx) {
  const navigate = useNavigate();
  const sm = useSummary();
  const shift = () => sm()?.shift ?? null;
  // Номер смены — отдельно: сводка обновляется часто, а записку перечитываем, только когда сменилась смена
  const shiftId = createMemo(() => shift()?.id ?? null);
  const ho = createLiveQuery({ queryKey: ['shifts.handover'], source: shiftId, fetch: () => rpc.shifts.handover(), topics: HANDOVER_TOPICS });
  return (
    <Panel
      title="Смена"
      icon="shift"
      i={3}
      actions={
        <Button tone="ghost" size="sm" onClick={() => navigate('/shift')}>
          Касса
        </Button>
      }
    >
      <ShiftTeam shift={shift()} handover={ho.data() ?? null} activity={props.activity} />
    </Panel>
  );
}

/** Кто на смене и с какого часа, отметки чек-листа, записка прошлой смены и кто ещё работал сегодня */
function ShiftTeam(props: { shift: Summary['shift']; handover: Handover | null; activity: ActivityItem[] | null }) {
  const others = () => [...new Set((props.activity ?? []).map((r) => r.by).filter((b): b is string => !!b && b !== props.shift?.openedBy))].slice(0, 4);
  return (
    <div class="flex flex-col gap-2.5">
      <Show when={props.shift} fallback={<div class={calm}>Смена не открыта.</div>}>
        {(sh) => (
          <div class="flex min-w-0 items-center gap-2.5">
            <span class="grid size-9 flex-none place-items-center rounded-full bg-[var(--in-soft)] font-extrabold text-money-in" aria-hidden="true">
              {(sh().openedBy ?? '?').slice(0, 1).toUpperCase()}
            </span>
            <span class="flex min-w-0 flex-1 flex-col text-[14px]">
              <b class="truncate">{sh().openedBy ?? '—'}</b>
              <span class="text-muted-foreground text-[12.5px]">на смене с {formatTime(sh().openedAt)}</span>
            </span>
            <Show when={sh().checklist.total > 0}>
              <span
                class={`inline-flex items-center gap-1 rounded-full px-2 py-[3px] text-[12.5px] font-bold tabular-nums ${
                  sh().checklist.done === sh().checklist.total ? 'bg-[var(--in-soft)] text-money-in' : 'bg-surface-2 text-muted-foreground'
                }`}
                title="Чек-лист открытия"
              >
                <Icon name="check" size={16} />
                {sh().checklist.done}/{sh().checklist.total}
              </span>
            </Show>
          </div>
        )}
      </Show>
      <Show when={others().length > 0}>
        <div class="text-muted-foreground text-[12.5px]">
          Ещё в работе: {others().join(', ')}
          {others().length === 4 ? '…' : ''}
        </div>
      </Show>
      <Show when={props.handover?.note}>
        {(n) => (
          <div class="rounded-[var(--radius-sm)] bg-[var(--debt-soft)] px-3 py-2.5">
            <div class={noteHead}>
              <Icon name="edit" size={16} />
              Записка прошлой смены
              <span class={noteMeta}>
                {n().by ? `${n().by} · ` : ''}
                {formatDateTime(n().closedAt)}
              </span>
            </div>
            <p class={noteText}>{n().text}</p>
          </div>
        )}
      </Show>
    </div>
  );
}
