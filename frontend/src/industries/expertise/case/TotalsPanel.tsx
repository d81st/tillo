import { useState } from 'react';
import { TOTAL_LOSS_PCT, explainTotals, repairShareOfValue, totalSlices, type TotalLineId } from '@expertise-valuation';
import { formatUZS } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Alert } from '@/components/ui/alert';
import type { Draft } from './useCaseDraft';

const SLICE_COLOR: Partial<Record<TotalLineId, string>> = {
  works: 'bg-primary',
  parts: 'bg-[var(--in,#3fb27f)]',
  materials: 'bg-foreground/40',
  tqy: 'bg-primary/45',
};

/**
 * Итоги заключения: рыночная стоимость, износ, работы с надбавкой, запчасти с износом, материалы, УТС и общий ущерб. Как в AvtoExpert
 * Pro: полоска показывает, из чего сложилась общая сумма, а нажатие на строку или полоску раскрывает пояснение теми же числами.
 */
export default function TotalsPanel({ draft }: { draft: Draft }) {
  const t = draft.totals;
  const d = draft.view;
  const [open, setOpen] = useState<TotalLineId | null>(null);
  const toggle = (id: TotalLineId) => setOpen((c) => (c === id ? null : id));
  const lines = explainTotals(
    {
      marketPrice: t.marketPrice || null,
      averagePrice: t.averagePrice || null,
      vehicleWearPct: t.valuation.vehicleWearPct,
      partsWearPct: t.valuation.partsWearPct,
      repairTotal: t.repairTotal,
      laborMarkupPct: t.laborMarkupPct,
      laborMarkupSum: t.laborMarkupSum,
      paintTotal: t.paintTotal,
      worksTotal: t.worksTotal,
      sparePartsTotal: t.sparePartsTotal,
      sparePartsWithWear: t.sparePartsWithWear,
      materialsTotal: t.materialsTotal,
      tqyPct: t.tqy?.applicable ? t.tqy.totalPct : null,
      tqyAmount: t.tqyAmount,
      grandTotal: t.grandTotal,
      priced: d.works.length + d.paint.length + d.parts.length + d.materials.length > 0,
    },
    formatUZS,
  );
  const slices = totalSlices(lines);
  const share = repairShareOfValue(t.worksTotal + t.sparePartsWithWear + t.materialsTotal, t.marketPrice);
  return (
    <section className="flex flex-col gap-2 rounded-lg border border-border bg-surface-2 p-3.5">
      <b>Итоги</b>
      {slices.length > 0 && (
        <div>
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full">
            {slices.map((s) => (
              <button key={s.id} type="button" aria-label={s.label} aria-pressed={open === s.id} onClick={() => toggle(s.id)} style={{ flexGrow: s.amount }} className={`h-full min-w-1 cursor-pointer ${SLICE_COLOR[s.id] ?? ''} ${open === s.id ? 'ring-2 ring-ring ring-offset-1' : ''}`} />
            ))}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-muted-foreground">
            {slices.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => toggle(s.id)} className="inline-flex cursor-pointer items-center gap-1.5">
                  <span className={`size-2 rounded-full ${SLICE_COLOR[s.id] ?? ''}`} />
                  {s.label}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex flex-col">
        {lines.map((l) => {
          const opened = open === l.id;
          const strong = l.id === 'grand';
          return (
            <div key={l.id}>
              <button
                type="button"
                aria-expanded={opened}
                onClick={() => toggle(l.id)}
                className={`flex w-full cursor-pointer items-baseline justify-between gap-3 rounded-md px-1.5 py-1.5 text-left ${strong ? 'mt-1 border-t border-border pt-2.5 text-[16px]' : ''} ${opened ? 'bg-surface' : ''}`}
              >
                <span className={strong ? '' : 'text-muted-foreground'}>{l.label}</span>
                <span className={`shrink-0 text-right font-semibold tabular-nums ${strong ? 'text-[18px]' : ''}`}>{l.value}</span>
              </button>
              {opened && <p className="px-1.5 pb-2 text-[12px] leading-relaxed text-muted-foreground">{l.detail}</p>}
            </div>
          );
        })}
      </div>
      {open === null && <p className="text-[12px] text-muted-foreground">Нажмите строку или полоску — увидите, из чего сложилась сумма.</p>}
      {share !== null && share >= TOTAL_LOSS_PCT && (
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span>
            <b>Ремонт стоит {share}% от стоимости машины.</b> По п. 104 стандарта MBS-15 (от {TOTAL_LOSS_PCT}%) машина считается погибшей: ущерб определяется от её рыночной стоимости с учётом годных остатков (п. 101–105). Проверьте расчёт.
          </span>
        </Alert>
      )}
    </section>
  );
}
