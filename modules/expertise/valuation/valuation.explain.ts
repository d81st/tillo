/**
 * Текст к уже посчитанным итогам заключения: каждая строка раскрывается пояснением тем же числами, что показаны. Суммы сюда
 * приходят готовыми, функция их не пересчитывает, только объясняет (как «Итоги» в AvtoExpert Pro). Чистый код; формат суммы
 * (`money`) передаёт вызывающий — экран и сервер форматируют по-своему.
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
  /** null — строку УТС не показываем */
  tqyPct: number | null;
  tqyAmount: number;
  grandTotal: number;
  /** Нет данных ремонта: суммы ущерба ещё «—», а не ноль */
  priced?: boolean;
}

export type TotalLineId = 'market' | 'wear' | 'works' | 'parts' | 'materials' | 'tqy' | 'grand';

export interface TotalLine {
  id: TotalLineId;
  label: string;
  value: string;
  /** Сумма в сумах, если строка входит в полоску состава итога */
  amount: number;
  inTotal: boolean;
  detail: string;
}

const pct = (v: number) => `${v.toLocaleString('ru-RU')}%`;

/** Строки панели итогов. Полоска состава берёт только строки с `inTotal` и суммой больше нуля: рыночная стоимость и износ в ущерб не входят */
export function explainTotals(input: ExplainInput, money: (v: number) => string): TotalLine[] {
  const priced = input.priced !== false;
  const sum = (v: number) => (priced ? money(v) : '—');
  const orDash = (v: number | null) => (v ? money(v) : '—');
  const wait = 'Появится после ввода работ, запчастей и материалов.';

  const marketDetail = !input.marketPrice
    ? 'Появится, когда будут аналоги и коэффициент торга.'
    : input.averagePrice
      ? `Средняя цена аналогов ${money(input.averagePrice)}. После коэффициента торга — ${money(input.marketPrice)}.`
      : `Рыночная стоимость по аналогам: ${money(input.marketPrice)}.`;
  const wearDetail =
    input.vehicleWearPct == null
      ? 'Появится после расчёта на вкладке «Оценка». На запчасти он применяется не больше чем на 50%, а если износ машины не больше 10% — не применяется.'
      : `Износ автомобиля ${pct(input.vehicleWearPct)}. На запчасти применяется ${pct(input.partsWearPct)}: не больше 50%, а если износ машины не больше 10% — износ запчастей не берётся.`;
  const markup =
    input.laborMarkupSum > 0
      ? `Надбавка за возраст ${pct(input.laborMarkupPct)}: ${money(input.laborMarkupSum)}. Она не идёт на окраску.`
      : 'Надбавка за возраст не начисляется: она есть у машин старше 5 лет и не идёт на окраску.';
  const worksDetail = !priced ? wait : `Снятие, ремонт и геометрия: ${money(input.repairTotal)}. ${markup} Окраска и полировка: ${money(input.paintTotal)}. Вместе ${money(input.worksTotal)}.`;
  const grandParts = [`работы ${money(input.worksTotal)}`, `запчасти с износом ${money(input.sparePartsWithWear)}`, `материалы ${money(input.materialsTotal)}`];
  if (input.tqyPct != null) grandParts.push(`УТС ${money(input.tqyAmount)}`);

  const lines: TotalLine[] = [
    { id: 'market', label: 'Рыночная стоимость', value: orDash(input.marketPrice), amount: 0, inTotal: false, detail: marketDetail },
    { id: 'wear', label: 'Износ автомобиля', value: input.vehicleWearPct == null ? '—' : pct(input.vehicleWearPct), amount: 0, inTotal: false, detail: wearDetail },
    {
      id: 'works',
      label: input.laborMarkupPct > 0 ? `Работы (с надбавкой ${pct(input.laborMarkupPct)})` : 'Работы',
      value: sum(input.worksTotal),
      amount: priced ? input.worksTotal : 0,
      inTotal: true,
      detail: worksDetail,
    },
    {
      id: 'parts',
      label: `Запчасти с износом ${pct(input.partsWearPct)}`,
      value: sum(input.sparePartsWithWear),
      amount: priced ? input.sparePartsWithWear : 0,
      inTotal: true,
      detail: !priced ? wait : `Без износа ${money(input.sparePartsTotal)}. После износа ${pct(input.partsWearPct)} к оплате остаётся ${money(input.sparePartsWithWear)}.`,
    },
    {
      id: 'materials',
      label: 'Материалы',
      value: sum(input.materialsTotal),
      amount: priced ? input.materialsTotal : 0,
      inTotal: true,
      detail: !priced ? wait : `Сумма строк материалов: количество × цена. Вместе ${money(input.materialsTotal)}.`,
    },
  ];
  if (input.tqyPct != null) {
    lines.push({
      id: 'tqy',
      label: `УТС ${pct(input.tqyPct)}`,
      value: sum(input.tqyAmount),
      amount: priced ? input.tqyAmount : 0,
      inTotal: true,
      detail: `Утрата товарной стоимости — ${pct(input.tqyPct)} от рыночной стоимости: ${money(input.tqyAmount)}.`,
    });
  }
  lines.push({
    id: 'grand',
    label: 'Общая сумма ущерба',
    value: sum(input.grandTotal),
    amount: priced ? input.grandTotal : 0,
    inTotal: false,
    detail: !priced ? 'Общая сумма появится, когда будут работы, запчасти или материалы.' : `${grandParts.join(' + ')}. Это общая сумма ${money(input.grandTotal)}.`,
  });
  return lines;
}

/** Куски полоски: только то, что реально вошло в итог */
export const totalSlices = (lines: readonly TotalLine[]): TotalLine[] => lines.filter((l) => l.inTotal && l.amount > 0);

/** MBS-15, п. 104: машина считается погибшей, если восстановление с учётом износа стоит 85% её рыночной стоимости или больше */
export const TOTAL_LOSS_PCT = 85;

/** Доля ремонта (работы + запчасти с износом + материалы, без УТС) от рыночной стоимости, %; null — стоимость неизвестна */
export function repairShareOfValue(repairCost: number, marketPrice: number | null | undefined): number | null {
  if (!marketPrice || marketPrice <= 0) return null;
  return Math.round((repairCost / marketPrice) * 100);
}
