import { createEffect, createMemo, onCleanup } from 'solid-js';
import { formatAgo, formatDateTime, formatUZS } from '@/shared/format';
import type { AlertItem, PultCtx } from '@/shared/screens';
import { createLiveQuery } from '@/solid/shared/hooks';
import { useNavigate } from '@/solid/shared/router';
import { pcHall } from '../pchall.data';

/** Недостачу последней смены показываем сутки: дальше она — в списке смен */
const SHORTAGE_MS = 24 * 3_600_000;

/** Пульт, «Требует внимания»: касса зала пропала со связи, её ключ пришёл с другого компьютера, недостача в смене */
export default function PcHallPultAlerts(props: PultCtx & { report(items: AlertItem[]): void }) {
  const navigate = useNavigate();
  const q = createLiveQuery(pcHall);
  const open = () => navigate('/settings?tab=pchall');
  const items = createMemo(
    (): AlertItem[] => {
      const v = q.data();
      if (!v) return [];
      const out: AlertItem[] = [];
      for (const a of v.apps) {
        if (a.status !== 'active') continue;
        if (a.suspectMachine) out.push({ id: `pc-key-${a.id}`, tone: 'danger', title: `«${a.name}»: ключ с другого компьютера`, sub: `«${a.suspectMachine}» — если вы его не меняли, отключите кассу`, action: 'Проверить', run: open });
        if (!a.online) {
          const ago = a.lastSeenAt ? `была ${formatAgo(props.now - new Date(a.lastSeenAt).getTime())} · ` : '';
          out.push({ id: `pc-off-${a.id}`, tone: 'warning', title: `«${a.name}» не на связи`, sub: `${ago}зал работает сам, данные придут, когда связь вернётся`, action: 'Открыть', run: open });
        }
      }
      const last = v.shifts[0];
      if (last && last.discrepancy < 0 && props.now - new Date(last.closedAt).getTime() < SHORTAGE_MS) {
        out.push({ id: `pc-short-${last.id}`, tone: 'warning', title: `Недостача ${formatUZS(-last.discrepancy)} в ПК-зале`, sub: `смена до ${formatDateTime(last.closedAt)} · ${last.closedBy || last.openedBy}`, action: 'Смены', run: open });
      }
      return out;
    },
    undefined,
    // Пульту сообщаем, только когда текст изменился, а не каждые 5 секунд
    { equals: (a, b) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.sub === b[i].sub) },
  );
  createEffect(() => props.report(items()));
  onCleanup(() => props.report([]));
  return null;
}
