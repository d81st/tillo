import { useState } from 'react';
import { BRAND } from '../../shared/brand';
import { useAuth } from '../../shared/auth';
import { usePolling, useStoredState } from '../../shared/hooks';
import { addDays, isoDate, todayISO } from '../../shared/format';
import { usePageRefresh, useSummary } from '../../shared/summary';
import { Button, Chips, ErrorState, Field, SkeletonGrid, Toolbar, periodPanel } from '../../shared/ui';
import type { MasterEarning } from '../../industries/salon';
import type { Report } from './reports.types';
import { period } from '../../shared/validate';
import DatePicker from '../../shared/DatePicker';
import { exportCsv, type ReportModules } from './components/parts';
import { ReportBody } from './components/ReportBody';
import * as reportsApi from './reports.api';
import { salonApi } from '../../industries/salon';

type Preset = 'shift' | 'today' | 'yesterday' | '7d' | 'month' | 'prev_month' | 'custom';

function presetRange(p: Preset, custom: { from: string; to: string }): string {
  const today = todayISO();
  const d = new Date();
  switch (p) {
    case 'shift':
      return 'shift=current';
    case 'today':
      return `from=${today}&to=${today}`;
    case 'yesterday':
      return `from=${addDays(today, -1)}&to=${addDays(today, -1)}`;
    case '7d':
      return `from=${addDays(today, -6)}&to=${today}`;
    case 'month':
      return `from=${isoDate(new Date(d.getFullYear(), d.getMonth(), 1))}&to=${today}`;
    case 'prev_month':
      return `from=${isoDate(new Date(d.getFullYear(), d.getMonth() - 1, 1))}&to=${isoDate(new Date(d.getFullYear(), d.getMonth(), 0))}`;
    case 'custom':
      return `from=${custom.from}&to=${custom.to}`;
  }
}

export default function ReportsPage() {
  const { summary } = useSummary();
  const { hasModule } = useAuth();
  const m: ReportModules = {
    st: hasModule('stations'),
    bar: hasModule('bar'),
    exp: hasModule('expenses'),
    // Деньги в кассе есть у любого направления, которое принимает оплату (у гостиницы и учебного центра бара может не быть)
    sales: (['stations', 'bar', 'hotel', 'school', 'salon', 'cafe', 'shop'] as const).some((k) => hasModule(k)),
    debts: hasModule('debts'),
  };
  const [preset, setPreset] = useStoredState<Preset>('tillo.reports.preset', 'today');
  const [custom, setCustom] = useState({ from: addDays(todayISO(), -6), to: todayISO() });
  const effective: Preset = preset === 'shift' && summary && !summary.shift ? 'today' : preset;
  const query = presetRange(effective, custom);
  const rep = usePolling(() => reportsApi.loadReportByQuery<Report>(query), 60000, [query]);
  // Салон: заработок мастеров за тот же период
  const earnings = usePolling(
    () => (hasModule('salon') ? salonApi.listEarningsFor<MasterEarning[]>(query) : Promise.resolve([] as MasterEarning[])),
    60000,
    [query],
  );
  usePageRefresh(rep.refresh);
  const r = rep.data;
  // С чем сравниваем: «вчера», «позавчера» или «прошлые 7 дн.»
  const prevWord = (() => {
    if (!r) return '';
    const days = Math.max(1, Math.round((new Date(r.to).getTime() - new Date(r.from).getTime()) / 86_400_000));
    if (days > 1) return `прошлые ${days} дн.`;
    const day = isoDate(new Date(new Date(r.to).getTime() - 1));
    if (day === todayISO()) return 'вчера';
    if (day === addDays(todayISO(), -1)) return 'позавчера';
    return 'днём раньше';
  })();

  return (
    <div>
      <Toolbar updatedAt={rep.updatedAt} onRefresh={rep.refresh}>
        <Button tone="secondary" size="sm" icon="printer" onClick={() => window.print()} disabled={!r}>
          Печать
        </Button>
        <Button tone="secondary" size="sm" icon="download" onClick={() => r && exportCsv(r, m)} disabled={!r}>
          CSV
        </Button>
      </Toolbar>

      <Chips scroll
        options={[
          ...(summary?.shift ? [{ value: 'shift' as Preset, label: 'Текущая смена' }] : []),
          { value: 'today', label: 'Сегодня' },
          { value: 'yesterday', label: 'Вчера' },
          { value: '7d', label: '7 дней' },
          { value: 'month', label: 'Этот месяц' },
          { value: 'prev_month', label: 'Прошлый месяц' },
          { value: 'custom', label: 'Период' },
        ]}
        value={effective}
        onChange={setPreset}
      />
      {effective === 'custom' && (
        <div className={periodPanel}>
          <Field label="С">
            {/* «С» позже «По» не бывает: вторая дата подстраивается */}
            <DatePicker value={custom.from} max={custom.to} ariaLabel="Период с" onChange={(v) => setCustom({ from: v, to: v > custom.to ? v : custom.to })} />
          </Field>
          <Field label="По" error={period(custom.from, custom.to) || undefined}>
            <DatePicker value={custom.to} min={custom.from} ariaLabel="Период по" onChange={(v) => setCustom({ from: v < custom.from ? v : custom.from, to: v })} />
          </Field>
        </div>
      )}

      <div className="hidden print:block" style={{ margin: '8px 0 12px' }}>
        <h2>{summary?.business.name ?? BRAND.name} — отчёт: {r?.label}</h2>
      </div>

      {rep.error && <div className="mt-3"><ErrorState message={rep.error} onRetry={rep.refresh} /></div>}
      {rep.loading && !r ? (
        <div className="mt-3"><SkeletonGrid count={4} className="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4" /></div>
      ) : r ? (
        <ReportBody r={r} m={m} query={query} prevWord={prevWord} earnings={earnings.data ?? []} />
      ) : null}
    </div>
  );
}
