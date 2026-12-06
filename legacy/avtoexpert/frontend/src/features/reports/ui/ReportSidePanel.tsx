import { ArrowRight, CircleCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useLiveTotals } from '../hooks/useLiveTotals';
import { fieldLabel, firstIncompleteStep, missingBySection, SECTIONS } from '../lib/sections';
import type { ExplainInput } from '../lib/totalsExplain';
import { TotalsBreakdown } from './TotalsBreakdown';

interface ReportSidePanelProps {
  /** Незаполненные поля по сохранённым данным; `null` — заключение ещё не создано. */
  missing: string[] | null;
  currentStep: number;
  onGoTo: (step: number) => void;
}

/**
 * Боковая панель мастера: что осталось заполнить (по сохранённым данным) и
 * итоговые суммы по введённым данным. На ПК стоит справа, на телефоне — под
 * формой. Суммы те же, что на шаге 5; строку можно раскрыть и увидеть расчёт.
 */
export function ReportSidePanel({ missing, currentStep, onGoTo }: ReportSidePanelProps) {
  const { valuation, tqy, tqyAmount, partsWearPct, laborMarkupPct, totals } = useLiveTotals();
  const by = missing ? missingBySection(missing) : null;
  const next = missing ? firstIncompleteStep(missing) : null;
  const showTqy = Boolean(tqy?.applicable && tqyAmount > 0);
  const explain: ExplainInput = {
    marketPrice: valuation?.market.marketPrice ?? null,
    averagePrice: valuation?.market.averagePrice ?? null,
    vehicleWearPct: valuation?.vehicleWearPct ?? null,
    partsWearPct,
    repairTotal: totals?.repairTotal ?? 0,
    laborMarkupPct,
    laborMarkupSum: totals?.laborMarkup ?? 0,
    paintTotal: totals?.paintTotal ?? 0,
    worksTotal: totals?.totalWorks ?? 0,
    sparePartsTotal: totals?.totalSparePartsFull ?? 0,
    sparePartsWithWear: totals?.totalSparePartsWithWear ?? 0,
    materialsTotal: totals?.totalMaterials ?? 0,
    tqyPct: showTqy ? (tqy?.totalPct ?? null) : null,
    tqyAmount: showTqy ? tqyAmount : 0,
    grandTotal: totals?.grandTotal ?? 0,
    priced: totals !== null,
  };

  return (
    <div className="space-y-4">
      <Card className="gap-0 p-4">
        <h3 className="mb-3 font-semibold">Что осталось</h3>
        {!missing ? (
          <p className="text-sm text-muted-foreground">
            Заполните раздел «Основное» и нажмите «Далее» — заключение сохранится, и здесь появится
            список оставшихся полей.
          </p>
        ) : missing.length === 0 ? (
          <p className="flex items-start gap-2 text-sm text-success">
            <CircleCheck className="mt-0.5 size-4 shrink-0" />
            Все обязательные поля заполнены. Заключение можно скачать в разделе «Фото и документ».
          </p>
        ) : (
          <div className="space-y-3">
            <ul className="space-y-2 text-sm">
              {SECTIONS.filter((s) => (by?.[s.step]?.length ?? 0) > 0).map((s) => (
                <li key={s.step}>
                  <button
                    type="button"
                    onClick={() => onGoTo(s.step)}
                    className="w-full rounded-md p-1.5 text-left hover:bg-muted/60"
                  >
                    <span className="font-medium">{s.title}: </span>
                    <span className="text-muted-foreground">
                      {by?.[s.step]?.map(fieldLabel).join(', ')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {next !== null && next !== currentStep && (
              <Button size="sm" variant="outline" className="w-full" onClick={() => onGoTo(next)}>
                Следующее незаполненное
                <ArrowRight />
              </Button>
            )}
            <p className="text-xs text-muted-foreground">
              Список обновляется после сохранения раздела.
            </p>
          </div>
        )}
      </Card>

      <Card className="gap-0 p-4">
        <h3 className="mb-3 font-semibold">Итоги</h3>
        <TotalsBreakdown input={explain} />
      </Card>
    </div>
  );
}
