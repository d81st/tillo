import { formatSum } from '@/shared/lib/formatters';

/**
 * Текст к уже посчитанным итогам. Суммы сюда приходят готовыми: функция их
 * не пересчитывает, только объясняет теми числами, которые показали в строке.
 */
export interface ExplainInput {
  marketPrice: number | null;
  averagePrice: number | null;
  vehicleWearPct: number | null;
  partsWearPct: number;
  repairTotal: number;
  laborMarkupPct: number;
  laborMarkupSum: number;
  paintTotal: number;
  worksTotal: number;
  sparePartsTotal: number;
  sparePartsWithWear: number;
  materialsTotal: number;
  /** `null` — строку УТС не показываем. */
  tqyPct: number | null;
  tqyAmount: number;
  grandTotal: number;
  /** Нет данных шага ремонта: суммы ущерба ещё «—», а не ноль. */
  priced?: boolean;
}

export type TotalLineId = 'market' | 'wear' | 'works' | 'parts' | 'materials' | 'tqy' | 'grand';

export interface TotalLine {
  id: TotalLineId;
  label: string;
  value: string;
  /** Сумма в сумах, если строка входит в полоску состава итога. */
  amount: number;
  inTotal: boolean;
  detail: string;
}

const pct = (v: number) => `${v.toLocaleString('ru-RU')}%`;
const money = (v: number | null) => (v ? formatSum(v) : '—');

/**
 * Строки панели итогов. Полоска состава берёт только строки с `inTotal`
 * и суммой больше нуля: рыночная стоимость и износ в ущерб не входят.
 */
export function explainTotals(input: ExplainInput): TotalLine[] {
  const priced = input.priced !== false;
  const sumOrDash = (value: number) => (priced ? formatSum(value) : '—');
  const lines: TotalLine[] = [
    {
      id: 'market',
      label: 'Рыночная стоимость',
      value: money(input.marketPrice),
      amount: 0,
      inTotal: false,
      detail: marketDetail(input),
    },
    {
      id: 'wear',
      label: 'Износ автомобиля',
      value: input.vehicleWearPct == null ? '—' : pct(input.vehicleWearPct),
      amount: 0,
      inTotal: false,
      detail: wearDetail(input),
    },
    {
      id: 'works',
      label:
        input.laborMarkupPct > 0 ? `Работы (с надбавкой ${pct(input.laborMarkupPct)})` : 'Работы',
      value: sumOrDash(input.worksTotal),
      amount: priced ? input.worksTotal : 0,
      inTotal: true,
      detail: worksDetail(input),
    },
    {
      id: 'parts',
      label: `Запчасти с износом ${pct(input.partsWearPct)}`,
      value: sumOrDash(input.sparePartsWithWear),
      amount: priced ? input.sparePartsWithWear : 0,
      inTotal: true,
      detail:
        input.priced === false
          ? 'Появится после шага «Ремонт».'
          : `Без износа ${formatSum(input.sparePartsTotal)}. После износа ${pct(input.partsWearPct)} к оплате остаётся ${formatSum(input.sparePartsWithWear)}.`,
    },
    {
      id: 'materials',
      label: 'Материалы',
      value: sumOrDash(input.materialsTotal),
      amount: priced ? input.materialsTotal : 0,
      inTotal: true,
      detail:
        input.priced === false
          ? 'Появится после шага «Ремонт».'
          : `Сумма строк материалов: количество × цена. Вместе ${formatSum(input.materialsTotal)}.`,
    },
  ];
  if (input.tqyPct != null) {
    lines.push({
      id: 'tqy',
      label: `УТС ${pct(input.tqyPct)}`,
      value: sumOrDash(input.tqyAmount),
      amount: priced ? input.tqyAmount : 0,
      inTotal: true,
      detail: `Утрата товарной стоимости — ${pct(input.tqyPct)} от рыночной стоимости: ${formatSum(input.tqyAmount)}.`,
    });
  }
  lines.push({
    id: 'grand',
    label: 'Общая сумма',
    value: sumOrDash(input.grandTotal),
    amount: priced ? input.grandTotal : 0,
    inTotal: false,
    detail: grandDetail(input),
  });
  return lines;
}

/** Куски полоски: только то, что реально вошло в итог. */
export function totalSlices(lines: readonly TotalLine[]): TotalLine[] {
  return lines.filter((line) => line.inTotal && line.amount > 0);
}

function marketDetail(input: ExplainInput): string {
  if (!input.marketPrice) {
    return 'Появится, когда будут аналоги и коэффициент торга.';
  }
  if (input.averagePrice) {
    return `Средняя цена аналогов ${formatSum(input.averagePrice)}. После коэффициента торга — ${formatSum(input.marketPrice)}.`;
  }
  return `Рыночная стоимость по аналогам: ${formatSum(input.marketPrice)}.`;
}

function wearDetail(input: ExplainInput): string {
  if (input.vehicleWearPct == null) {
    return 'Появится после расчёта на шаге «Оценка». На запчасти он применяется не больше чем на 50%, а если износ машины не больше 10% — не применяется.';
  }
  return `Износ автомобиля ${pct(input.vehicleWearPct)}. На запчасти применяется ${pct(input.partsWearPct)}: не больше 50%, а если износ машины не больше 10% — износ запчастей не берётся.`;
}

function worksDetail(input: ExplainInput): string {
  if (input.priced === false) return 'Появится после шага «Ремонт».';
  const markup =
    input.laborMarkupSum > 0
      ? `Надбавка за возраст ${pct(input.laborMarkupPct)}: ${formatSum(input.laborMarkupSum)}. Она не идёт на окраску.`
      : 'Надбавка за возраст не начисляется: она есть у машин старше 5 лет и не идёт на окраску.';
  return `Снятие, ремонт и геометрия: ${formatSum(input.repairTotal)}. ${markup} Окраска и полировка: ${formatSum(input.paintTotal)}. Вместе ${formatSum(input.worksTotal)}.`;
}

function grandDetail(input: ExplainInput): string {
  if (input.priced === false)
    return 'Общая сумма появится, когда будут работы, запчасти или материалы.';
  const parts = [
    `работы ${formatSum(input.worksTotal)}`,
    `запчасти с износом ${formatSum(input.sparePartsWithWear)}`,
    `материалы ${formatSum(input.materialsTotal)}`,
  ];
  if (input.tqyPct != null) parts.push(`УТС ${formatSum(input.tqyAmount)}`);
  return `${parts.join(' + ')}. Это общая сумма ${formatSum(input.grandTotal)}.`;
}
