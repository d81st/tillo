import { formatDateTime, formatUZS, plural } from '../../../shared/format';
import { IconButton, kvGrid } from '../../../shared/ui';
import { cn } from '@/lib/utils';
import type { EntryKind, PayrollEntry, PayrollRow } from '../payroll.types';

const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

/** «2026-11» → «Ноябрь 2026» */
export function monthTitle(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

/** Соседний месяц: shiftMonth('2026-01', -1) → '2025-12' */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const ENTRY_LABEL: Record<EntryKind, string> = { bonus: 'Премия', penalty: 'Штраф', advance: 'Аванс', payout: 'Выплата' };

/** Из чего сложилась зарплата: оклад, смены, процент, премии и штрафы — и что уже выдано */
export function PayBreakdown({ r }: { r: PayrollRow }) {
  return (
    <dl className={cn(kvGrid, 'text-[14px]')}>
      <dt>Оклад{!r.isActive && r.monthly ? ' (отключён — не начисляется)' : ''}</dt>
      <dd>{formatUZS(r.isActive ? r.monthly : 0)}</dd>
      <dt>
        Смены: {r.shifts} × {formatUZS(r.perShift)}
      </dt>
      <dd>{formatUZS(r.shiftsPay)}</dd>
      {(r.commission > 0 || r.visits > 0) && (
        <>
          <dt>
            Процент мастера ({r.visits} {plural(r.visits, 'визит', 'визита', 'визитов')})
          </dt>
          <dd>{formatUZS(r.commission)}</dd>
        </>
      )}
      {r.bonus > 0 && (
        <>
          <dt>Премии</dt>
          <dd className="text-money-in">+{formatUZS(r.bonus)}</dd>
        </>
      )}
      {r.penalty > 0 && (
        <>
          <dt>Штрафы</dt>
          <dd className="text-money-out">−{formatUZS(r.penalty)}</dd>
        </>
      )}
      <dt className="font-semibold text-foreground!">Начислено</dt>
      <dd className="font-semibold">{formatUZS(r.accrued)}</dd>
      {r.advance > 0 && (
        <>
          <dt>Авансы</dt>
          <dd>−{formatUZS(r.advance)}</dd>
        </>
      )}
      {r.payout > 0 && (
        <>
          <dt>Выплачено</dt>
          <dd>−{formatUZS(r.payout)}</dd>
        </>
      )}
      <dt className="font-semibold text-foreground!">{r.due < 0 ? 'Переплата' : 'К выплате'}</dt>
      <dd className={cn('font-bold', r.due > 0 ? 'text-money-debt' : r.due < 0 ? 'text-money-out' : 'text-money-in')}>{formatUZS(Math.abs(r.due))}</dd>
    </dl>
  );
}

/** История записей месяца: премии, штрафы, авансы, выплаты; отменённые — зачёркнуты */
export function EntryList({ entries, onVoid }: { entries: PayrollEntry[]; onVoid?: (e: PayrollEntry) => void }) {
  if (!entries.length) return <div className="text-[13px] text-muted-foreground">Записей за месяц нет</div>;
  return (
    <div className="flex flex-col divide-y divide-border rounded-md border border-border">
      {entries.map((e) => (
        <div key={e.id} className={cn('flex items-center gap-3 px-3 py-2 text-[14px]', e.voidedAt && 'opacity-55')}>
          <div className="min-w-0 flex-1">
            <span className={cn('font-semibold', e.voidedAt && 'line-through')}>
              {ENTRY_LABEL[e.kind]}
              {e.method ? ` · ${e.method === 'cash' ? 'наличные из кассы' : 'перевод'}` : ''}
            </span>
            <small className="block text-[12.5px] text-muted-foreground">
              {formatDateTime(e.createdAt)}
              {e.createdBy ? ` · ${e.createdBy}` : ''}
              {e.note ? ` · ${e.note}` : ''}
              {e.voidedAt ? ` · отменено ${formatDateTime(e.voidedAt)}` : ''}
            </small>
          </div>
          <b className={cn('tabular-nums', e.kind === 'penalty' ? 'text-money-out' : e.kind === 'bonus' ? 'text-money-in' : '')}>
            {e.kind === 'penalty' ? '−' : e.kind === 'bonus' ? '+' : ''}
            {formatUZS(e.amount)}
          </b>
          {onVoid && !e.voidedAt && <IconButton icon="undo" label={`Отменить: ${ENTRY_LABEL[e.kind].toLowerCase()} ${formatUZS(e.amount)}`} onClick={() => onVoid(e)} />}
        </div>
      ))}
    </div>
  );
}
