import { createEffect, createMemo, onCleanup } from 'solid-js';
import { formatDateTime, formatUZS, plural } from '@/shared/format';
import type { AlertItem, PultCtx } from '@/shared/screens';
import { createLiveQuery } from '@/solid/shared/hooks';
import { useNavigate } from '@/solid/shared/router';
import { rpc } from '@/shared/rpc';

/** Пульт, «Требует внимания»: сданные смены ждут подтверждения; в кассе или товаре недостача — сразу с суммой */
export default function ShiftPultAlerts(props: PultCtx & { report(items: AlertItem[]): void }) {
  const navigate = useNavigate();
  const q = createLiveQuery({ queryKey: ['shifts.waiting'], fetch: () => rpc.shifts.waiting(), topics: ['shifts'] });
  const items = createMemo(
    (): AlertItem[] => {
      const list = q.data() ?? [];
      if (!list.length) return [];
      const cash = list.reduce((s, x) => s + Math.max(0, -x.discrepancy), 0);
      const goods = list.reduce((s, x) => s + Math.max(0, x.barShortage), 0);
      const short = [cash ? `в кассе не хватает ${formatUZS(cash)}` : '', goods ? `товара — на ${formatUZS(goods)}` : ''].filter(Boolean).join(', ');
      const last = list[0];
      const who = list.length === 1 ? `${last.closedBy ?? 'кассир'} · ${formatDateTime(last.closedAt)}` : '';
      return [
        {
          id: 'shift-waiting',
          tone: short ? 'warning' : 'info',
          title: list.length === 1 ? 'Сданная смена ждёт подтверждения' : `${list.length} ${plural(list.length, 'смена ждёт', 'смены ждут', 'смен ждут')} подтверждения`,
          sub: [short, who].filter(Boolean).join(' · ') || 'касса сошлась',
          action: 'Проверить',
          run: () => navigate('/shift'),
        },
      ];
    },
    undefined,
    { equals: (a, b) => a.length === b.length && a.every((x, i) => x.title === b[i].title && x.sub === b[i].sub) },
  );
  createEffect(() => props.report(items()));
  onCleanup(() => props.report([]));
  return null;
}
