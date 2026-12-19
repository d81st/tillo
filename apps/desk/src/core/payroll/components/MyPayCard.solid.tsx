/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { todayISO } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card } from '../../../solid/components/ui/parts.solid';
import { PeriodNav, Skeleton } from '../../../solid/shared/ui';
import type { PayrollRow } from '../payroll.types';
import { monthTitle, shiftMonth } from '../payroll.format';
import { EntryList, PayBreakdown } from './PayBreakdown.solid';
import * as payrollApi from '../payroll.api';

/**
 * Своя зарплата в аккаунте (как MyPayCard.tsx): из чего сложилась за месяц и сколько осталось получить.
 * Живые данные (тема payroll): премия, аванс или выплата, записанные сейчас, появляются сами.
 */
export default function MyPayCard() {
  const [month, setMonth] = createSignal(todayISO().slice(0, 7));
  const data = createLiveQuery({ source: month, fetch: (m) => payrollApi.loadMine<{ month: string; row: PayrollRow | null }>(m), topics: ['payroll'] });
  return (
    <Card class="flex flex-col gap-2.5">
      {/* Узкий телефон: месяц уходит на вторую строку, а не за край карточки */}
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Icon name="wallet" size={20} />
        <b class="flex-1 whitespace-nowrap">Моя зарплата</b>
        <PeriodNav
          class="ml-auto"
          unit="month"
          label={monthTitle(month())}
          onPrev={() => setMonth(shiftMonth(month(), -1))}
          onNext={() => setMonth(shiftMonth(month(), 1))}
          nextDisabled={month() >= todayISO().slice(0, 7)}
        />
      </div>
      <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={3} />}>
        <Show when={data.data()?.row} fallback={<div class="text-[13px] text-muted-foreground">За этот месяц начислений нет.</div>}>
          {(row) => (
            <>
              <PayBreakdown r={row()} />
              <Show when={row().entries.length > 0}>
                <EntryList entries={row().entries} />
              </Show>
            </>
          )}
        </Show>
      </Show>
    </Card>
  );
}
