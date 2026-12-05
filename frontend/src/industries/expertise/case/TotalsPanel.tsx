import { formatUZS } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Alert } from '@/components/ui/alert';
import type { Draft } from './useCaseDraft';

/** Итоги заключения: рыночная стоимость, износ, работы с надбавкой, запчасти с износом, материалы, УТС и общий ущерб */
export default function TotalsPanel({ draft }: { draft: Draft }) {
  const t = draft.totals;
  const v = t.valuation;
  const row = (label: string, value: string, sub?: string, strong?: boolean) => (
    <div className={strong ? 'flex items-baseline justify-between gap-3 border-t border-border pt-2 text-[16px]' : 'flex items-baseline justify-between gap-3 py-1'}>
      <span className="min-w-0">
        <span className="block">{label}</span>
        {sub && <small className="block text-[12px] text-muted-foreground">{sub}</small>}
      </span>
      <span className="shrink-0 font-semibold tabular-nums">{strong ? <b>{value}</b> : value}</span>
    </div>
  );
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2 p-3.5">
      <b>Итоги</b>
      <div className="flex flex-col">
        {row('Рыночная стоимость', t.marketPrice ? formatUZS(t.marketPrice) : '—', v.vehicleWearPct === null ? undefined : `износ автомобиля ${v.vehicleWearPct}%`)}
        {row('Ремонтные работы', formatUZS(t.repairTotal))}
        {t.laborMarkupPct > 0 && row(`Надбавка ${t.laborMarkupPct}%`, formatUZS(t.laborMarkupSum), 'машине больше 5 лет')}
        {row('Окраска и полировка', formatUZS(t.paintTotal))}
        {row('Запчасти', formatUZS(t.sparePartsWithWear), v.partsWearPct > 0 ? `${formatUZS(t.sparePartsTotal)} − износ ${v.partsWearPct}%` : undefined)}
        {row('Материалы', formatUZS(t.materialsTotal))}
        {t.tqy?.applicable && row('УТС', t.tqyAmount ? formatUZS(t.tqyAmount) : '—', `${String(t.tqy.totalPct).replace('.', ',')}% от рыночной`)}
        {row('Общая сумма ущерба', formatUZS(t.grandTotal), undefined, true)}
      </div>
      {t.marketPrice > 0 && t.grandTotal >= t.marketPrice && (
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span>Ущерб не меньше рыночной стоимости — возможна полная гибель автомобиля. Проверьте цены и объём работ.</span>
        </Alert>
      )}
    </section>
  );
}
