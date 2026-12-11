import { useState } from 'react';
import { todayISO } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { PeriodNav, Skeleton } from '../../../shared/ui';
import { Card } from '@/components/ui/card';
import type { PayrollRow } from '../payroll.types';
import { EntryList, PayBreakdown, monthTitle, shiftMonth } from './PayBreakdown';
import * as payrollApi from '../payroll.api';

/** Своя зарплата в аккаунте: из чего сложилась за месяц и сколько осталось получить */
export default function MyPayCard() {
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const data = usePolling(() => payrollApi.loadMine<{ month: string; row: PayrollRow | null }>(month), 0, [month]);
  const row = data.data?.row;
  return (
    <Card className="flex flex-col gap-2.5">
      {/* Узкий телефон: месяц уходит на вторую строку, а не за край карточки */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Icon name="wallet" size={20} />
        <b className="flex-1 whitespace-nowrap">Моя зарплата</b>
        <PeriodNav className="ml-auto" unit="month" label={monthTitle(month)} onPrev={() => setMonth(shiftMonth(month, -1))} onNext={() => setMonth(shiftMonth(month, 1))} nextDisabled={month >= todayISO().slice(0, 7)} />
      </div>
      {data.loading && !data.data ? (
        <Skeleton lines={3} />
      ) : row ? (
        <>
          <PayBreakdown r={row} />
          {row.entries.length > 0 && <EntryList entries={row.entries} />}
        </>
      ) : (
        <div className="text-[13px] text-muted-foreground">За этот месяц начислений нет.</div>
      )}
    </Card>
  );
}
