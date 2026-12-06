import { repairShareOfValue, TOTAL_LOSS_PCT } from '../lib/calculations';

/**
 * Предупреждение по п. 104 MBS-15: ремонт стоит 85% рыночной стоимости или
 * больше — машина считается погибшей, ущерб считается от её стоимости с
 * учётом годных остатков (п. 101–105).
 */
export function TotalLossWarning({
  repairCost,
  marketPrice,
}: {
  repairCost: number;
  marketPrice: number | null | undefined;
}) {
  const share = repairShareOfValue(repairCost, marketPrice);
  if (share === null || share < TOTAL_LOSS_PCT) return null;
  return (
    <div
      role="alert"
      className="col-span-full rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800"
    >
      <strong>Ремонт стоит {share}% от стоимости машины.</strong> По п. 104 стандарта MBS-15 (от{' '}
      {TOTAL_LOSS_PCT}%) машина считается погибшей: ущерб определяется от её рыночной стоимости с
      учётом годных остатков (п. 101–105). Проверьте расчёт.
    </div>
  );
}
