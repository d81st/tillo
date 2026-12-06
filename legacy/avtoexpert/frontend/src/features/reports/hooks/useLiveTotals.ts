import { calcGrandTotal } from '../lib/calculations';
import { valuationFromForm } from '../lib/formValuation';
import { useFormStore } from '../model/useFormStore';
import { tqyResultOf, useTqyTable } from '../ui/TqySection';

/**
 * Итоги по данным, введённым в мастере (до сохранения): оценка, работы,
 * запчасти с износом, материалы, УТС и общая сумма. Формулы те же, что на
 * сервере; после сохранения сервер пересчитывает суммы сам.
 */
export function useLiveTotals() {
  const { step1, step2, step3, step4 } = useFormStore();
  const valuation = valuationFromForm(step1, step2, step3);
  const tqyTable = useTqyTable();
  const partsWearPct = valuation?.partsWearPct ?? 0;
  const laborMarkupPct = valuation?.laborMarkupPct ?? 0;
  const tqy = tqyResultOf(tqyTable.data, step4?.tqy, step4?.paint_works, valuation);
  const tqyAmount = tqy?.applicable ? (tqy.amount ?? 0) : 0;
  const totals = step4
    ? calcGrandTotal({
        hourlyRate: step4.hourly_rate,
        repairWorks: step4.repair_works,
        paintWorks: step4.paint_works,
        spareParts: step4.spare_parts,
        materials: step4.materials,
        partsWearPct,
        laborMarkupPct,
        tqyAmount,
      })
    : null;
  return { valuation, partsWearPct, laborMarkupPct, tqy, tqyAmount, totals, hasRepair: !!step4 };
}
