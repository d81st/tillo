import { useState } from 'react';
import { formatNumber, formatPhone, formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Badge, ErrorState, Segmented, Sheet, Skeleton, lineLabel, lineRow, lineStack, lineValue } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as trustApi from '../trust.api';

type Filter = 'all' | 'below' | 'debtors';

/**
 * У кого сколько баллов: перед включением программы видно, кто окажется ниже порога — особенно те, у кого уже есть долг.
 * Считается по текущим настройкам, даже если программа ещё выключена.
 */
export default function TrustOverviewSheet({ onClose }: { onClose: () => void }) {
  const q = usePolling(() => trustApi.overview(), 0);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const d = q.data;
  const needle = search.trim().toLowerCase();
  const rows = (d?.rows ?? [])
    .filter((r) => (filter === 'below' ? !r.debtOpen : filter === 'debtors' ? !r.debtOpen && r.debt > 0 : true))
    .filter((r) => !needle || r.name.toLowerCase().includes(needle) || (r.phone ?? '').replace(/\D/g, '').includes(needle.replace(/\D/g, '') || '\u0000'));
  return (
    <Sheet title="У кого сколько баллов" onClose={onClose}>
      {q.error ? (
        <ErrorState message={q.error} onRetry={q.refresh} />
      ) : !d ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <div className="text-[14px] text-muted-foreground">
            Порог для долга — {formatNumber(d.debtMin)} баллов. {d.on ? '' : 'Программа выключена: так будет, когда её включите. '}
            Ниже порога: <b className="text-foreground">{d.below}</b> из {d.total}
            {d.debtorsBelow > 0 && (
              <>
                , из них с долгом <b className="text-money-out">{d.debtorsBelow}</b> — им новый долг будет закрыт.
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {d.byLevel.map((l) => (
              <Badge key={l.name} tone="neutral">
                {l.name}: {l.count}
              </Badge>
            ))}
          </div>
          <Segmented
            block
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Все' },
              { value: 'below', label: 'Ниже порога' },
              { value: 'debtors', label: 'С долгом ниже' },
            ]}
          />
          <Input type="search" value={search} placeholder="Имя или телефон" aria-label="Поиск клиента" onChange={(e) => setSearch(e.target.value)} />
          {rows.length === 0 ? (
            <div className="py-6 text-center text-muted-foreground">{d.total === 0 ? 'Клиентов пока нет' : 'Никого не найдено'}</div>
          ) : (
            <div className={lineStack}>
              {rows.map((r) => (
                <div {...lineRow('sub')} key={r.id}>
                  <span className={lineLabel}>
                    {r.name}
                    <small>
                      {r.level}
                      {r.phone ? ` · ${formatPhone(r.phone)}` : ''}
                      {r.debt > 0 ? ` · долг ${formatUZS(r.debt)}` : ''}
                    </small>
                  </span>
                  <span className={cn(lineValue, 'flex items-center gap-2')}>
                    {!r.debtOpen && <Badge tone={r.debt > 0 ? 'danger' : 'neutral'}>ниже порога</Badge>}
                    <b className="tabular-nums">{formatNumber(r.points)}</b>
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}
