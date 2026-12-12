/** @jsxImportSource solid-js */
import { createMemo, createSignal, Show } from 'solid-js';
import { BRAND } from '../../shared/brand';
import { addDays, isoDate, todayISO } from '../../shared/format';
import { screens } from '../../shared/screens';
import { period } from '../../shared/validate';
import { createCashLines } from '../shift/shift.lines.solid';
import DatePicker from '../../solid/shared/DatePicker.solid';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery, createStoredSignal } from '../../solid/shared/hooks';
import { usePageRefresh, useSummary } from '../../solid/shared/summary';
import { Button, Chips, ErrorState, Field, SkeletonGrid, Toolbar, periodPanel } from '../../solid/shared/ui';
import { createReportScreens, ReportBody } from './components/ReportBody.solid';
import { exportCsv, type ReportModules } from './reports.csv';
import type { Report } from './reports.types';
import * as reportsApi from './reports.api';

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

/** Всё, что меняет деньги, — отчёт перечитывается сам */
const MONEY_TOPICS = ['sessions', 'sales', 'shifts', 'expenses', 'payroll', 'debts', 'payments', 'products', 'bookings', 'salon', 'cafe', 'hotel', 'shop', 'delivery', 'school', 'tournaments', 'expertise', 'memberships', 'pc-hall'];

/**
 * Отчёты: выручка, прибыль, касса и карта, долги, направления, расходы, по дням и часам, сотрудники (как reports.page.tsx).
 * Живые данные: продажа, оплата сессии, расход или погашение долга меняют цифры открытого отчёта сразу — раньше он
 * обновлялся раз в минуту; опрос остался запасным. Раскрытые строки и выбранный столбик при этом остаются на месте.
 */
export default function ReportsPage() {
  const summary = useSummary();
  const { hasModule } = useAuth();
  const m = createMemo(
    (): ReportModules => ({
      bar: hasModule('bar'),
      exp: hasModule('expenses'),
      // Деньги в кассе есть у любого направления, которое принимает оплату (у гостиницы и учебного центра бара может не быть)
      sales: screens().some((s) => (s.sellsWith ?? []).some((k) => hasModule(k))),
      debts: hasModule('debts'),
    }),
  );
  const [preset, setPreset] = createStoredSignal<Preset>('tillo.reports.preset', 'today');
  const [custom, setCustom] = createSignal({ from: addDays(todayISO(), -6), to: todayISO() });
  const effective = (): Preset => (preset() === 'shift' && summary() && !summary()!.shift ? 'today' : preset());
  const query = createMemo(() => presetRange(effective(), custom()));
  const rep = createLiveQuery({ source: query, fetch: (q) => reportsApi.loadReportByQuery<Report>(q), topics: MONEY_TOPICS, pollMs: 60000, key: 'key' });
  const mods = createReportScreens();
  const cashLines = createCashLines();
  usePageRefresh(() => rep.refresh());
  const r = () => rep.data();
  // С чем сравниваем: «вчера», «позавчера» или «прошлые 7 дн.»
  const prevWord = () => {
    const x = r();
    if (!x) return '';
    const days = Math.max(1, Math.round((new Date(x.to).getTime() - new Date(x.from).getTime()) / 86_400_000));
    if (days > 1) return `прошлые ${days} дн.`;
    const day = isoDate(new Date(new Date(x.to).getTime() - 1));
    if (day === todayISO()) return 'вчера';
    if (day === addDays(todayISO(), -1)) return 'позавчера';
    return 'днём раньше';
  };

  return (
    <div>
      <Toolbar updatedAt={rep.updatedAt()} onRefresh={rep.refresh}>
        <Button tone="secondary" size="sm" icon="printer" onClick={() => window.print()} disabled={!r()}>
          Печать
        </Button>
        <Button
          tone="secondary"
          size="sm"
          icon="download"
          onClick={() =>
            r() &&
            exportCsv(
              JSON.parse(JSON.stringify(r())) as Report,
              m(),
              mods()
                .filter((x) => x.on)
                .map((x) => x.rep),
              cashLines(),
            )
          }
          disabled={!r()}
        >
          CSV
        </Button>
      </Toolbar>

      <Chips
        scroll
        options={[
          ...(summary()?.shift ? [{ value: 'shift' as Preset, label: 'Текущая смена' }] : []),
          { value: 'today' as Preset, label: 'Сегодня' },
          { value: 'yesterday' as Preset, label: 'Вчера' },
          { value: '7d' as Preset, label: '7 дней' },
          { value: 'month' as Preset, label: 'Этот месяц' },
          { value: 'prev_month' as Preset, label: 'Прошлый месяц' },
          { value: 'custom' as Preset, label: 'Период' },
        ]}
        value={effective()}
        onChange={setPreset}
      />
      <Show when={effective() === 'custom'}>
        <div class={periodPanel}>
          <Field label="С">
            {/* «С» позже «По» не бывает: вторая дата подстраивается */}
            <DatePicker value={custom().from} max={custom().to} ariaLabel="Период с" onChange={(v) => setCustom({ from: v, to: v > custom().to ? v : custom().to })} />
          </Field>
          <Field label="По" error={period(custom().from, custom().to) || undefined}>
            <DatePicker value={custom().to} min={custom().from} ariaLabel="Период по" onChange={(v) => setCustom({ from: v < custom().from ? v : custom().from, to: v })} />
          </Field>
        </div>
      </Show>

      <div class="hidden print:block" style={{ margin: '8px 0 12px' }}>
        <h2>
          {summary()?.business.name ?? BRAND.name} — отчёт: {r()?.label}
        </h2>
      </div>

      <Show when={rep.error()}>
        <div class="mt-3">
          <ErrorState message={rep.error()} onRetry={rep.refresh} />
        </div>
      </Show>
      <Show
        when={!(rep.loading() && !r())}
        fallback={
          <div class="mt-3">
            <SkeletonGrid count={4} class="grid grid-cols-2 gap-2.5 min-[720px]:grid-cols-4" />
          </div>
        }
      >
        <Show when={r()}>
          {(x) => <ReportBody r={x()} m={m()} query={query()} prevWord={prevWord()} />}
        </Show>
      </Show>
    </div>
  );
}
