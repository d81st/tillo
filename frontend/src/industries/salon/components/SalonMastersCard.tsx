import { usePolling } from '../../../shared/hooks';
import { formatUZS, plural } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { cardItem, cardList, itemMain, itemSub, itemTitle } from '../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import type { MasterEarning } from '../salon.types';
import * as salonApi from '../salon.api';

/** Отчёт: заработок мастеров за тот же период */
export default function SalonMastersCard({ query }: { query: string }) {
  const earnings = usePolling(() => salonApi.listEarningsFor<MasterEarning[]>(query), 60000, [query]).data ?? [];
  if (!earnings.length) return null;
  return (
    <Card>
      <CardTitle><Icon name="scissors" size={20} /> Мастера</CardTitle>
      <div className={cardList}>
        {earnings.map((e) => (
          <div {...cardItem()} key={e.masterId} style={{ background: 'var(--surface-2)' }}>
            <div className={itemMain}>
              <div className={itemTitle}>{e.name}</div>
              <div className={itemSub}>
                {e.visits} {plural(e.visits, 'клиент', 'клиента', 'клиентов')} · услуги {formatUZS(e.services)}
                {e.products ? ` · товары ${formatUZS(e.products)}` : ''}
              </div>
            </div>
            <div className="flex flex-col items-end">
              <b className="tabular-nums">{formatUZS(e.commission)}</b>
              <span className="text-[12px] text-muted-foreground">мастеру</span>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
