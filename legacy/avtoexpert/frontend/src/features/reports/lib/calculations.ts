import type { Material, PaintWork, RepairWork, SparePart } from '../types';
import { workAmount } from './works';

/** Снятие-установка, ремонт и геометрия: на эти работы идёт надбавка. */
export function calcRepairWorksTotal(repairWorks: RepairWork[], hourlyRate: number): number {
  return repairWorks.reduce((sum, w) => sum + workAmount(w.hours, w.qty, hourlyRate), 0);
}

/** Окраска и полировка (без надбавки). */
export function calcPaintWorksTotal(paintWorks: PaintWork[], hourlyRate: number): number {
  return paintWorks.reduce(
    (sum, w) =>
      sum + workAmount(w.paint_hours, 1, hourlyRate) + workAmount(w.polish_hours, 1, hourlyRate),
    0,
  );
}

export function calcSparePartsTotal(spareParts: SparePart[]): number {
  return spareParts.reduce(
    (sum, part) => sum + (part.qty > 0 && part.price >= 0 ? part.qty * part.price : 0),
    0,
  );
}

export function calcSparePartsWithWear(total: number, wearPct: number): number {
  return Math.round(total * (1 - wearPct / 100));
}

export function calcMaterialsTotal(materials: Material[]): number {
  return Math.round(
    materials.reduce(
      (sum, mat) => sum + (mat.qty > 0 && mat.price >= 0 ? mat.qty * mat.price : 0),
      0,
    ),
  );
}

/**
 * Итоги заключения. `partsWearPct` и `laborMarkupPct` приходят из расчёта по
 * MBS-15 (`valuation.ts`): износ запчастей и надбавка к ремонтным работам для
 * машин старше 5 лет (на окраску не начисляется).
 */
export function calcGrandTotal(params: {
  hourlyRate: number;
  repairWorks: RepairWork[];
  paintWorks: PaintWork[];
  spareParts: SparePart[];
  materials: Material[];
  partsWearPct: number;
  laborMarkupPct: number;
  /** Сумма УТС (MBS-15 п. 88–100), входит в итог. */
  tqyAmount?: number;
}): {
  repairTotal: number;
  paintTotal: number;
  laborMarkup: number;
  totalWorks: number;
  totalSparePartsFull: number;
  totalSparePartsWithWear: number;
  totalMaterials: number;
  grandTotal: number;
} {
  const repairTotal = calcRepairWorksTotal(params.repairWorks, params.hourlyRate);
  const paintTotal = calcPaintWorksTotal(params.paintWorks, params.hourlyRate);
  const laborMarkup = Math.round((repairTotal * params.laborMarkupPct) / 100);
  const totalWorks = repairTotal + laborMarkup + paintTotal;
  const totalSparePartsFull = calcSparePartsTotal(params.spareParts);
  const totalSparePartsWithWear = calcSparePartsWithWear(totalSparePartsFull, params.partsWearPct);
  const totalMaterials = calcMaterialsTotal(params.materials);
  const grandTotal =
    totalWorks + totalSparePartsWithWear + totalMaterials + (params.tqyAmount ?? 0);

  return {
    repairTotal,
    paintTotal,
    laborMarkup,
    totalWorks,
    totalSparePartsFull,
    totalSparePartsWithWear,
    totalMaterials,
    grandTotal,
  };
}

/**
 * MBS-15, п. 104: машина считается погибшей, если восстановление с учётом
 * износа стоит 85% её рыночной стоимости или больше.
 */
export const TOTAL_LOSS_PCT = 85;

/** Доля ремонта (работы + запчасти с износом + материалы) от стоимости, %. */
export function repairShareOfValue(
  repairCost: number,
  marketPrice: number | null | undefined,
): number | null {
  if (!marketPrice || marketPrice <= 0) return null;
  return Math.round((repairCost / marketPrice) * 100);
}
