import { useQuery } from '@tanstack/react-query';
import { useId } from 'react';
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Step4FormData } from '@/features/reports/schema/step4.schema';
import { referenceService } from '../api/referenceApi';
import { valuationFromForm } from '../lib/formValuation';
import {
  computeTqy,
  EMPTY_TQY,
  GEOMETRY_LABEL,
  GEOMETRY_LEVELS,
  type GeometryLevel,
  paintingCounts,
  TQY_ACTIONS,
  type TqyAction,
  type TqyData,
  type TqyResult,
  type TqyTable,
  tqyApplicable,
} from '../lib/tqy';
import type { Valuation } from '../lib/valuation';
import { useFormStore } from '../model/useFormStore';

/** Решение эксперта: UzAuto — совместное предприятие, окраска в УТС до 5 лет (п. 97). */
const FOREIGN_OR_JV = true;

const ACTION_LABELS: Record<TqyAction, string> = {
  replace: 'Замена',
  repair2: 'Ремонт №2',
  repair34: 'Ремонт №3–4',
};

const ZONES: { zone: string; label: string }[] = [
  { zone: 'front', label: 'Передняя часть' },
  { zone: 'middle', label: 'Средняя часть' },
  { zone: 'rear', label: 'Задняя часть' },
  { zone: 'frame', label: 'Рама' },
];

/** Значение Select для «перекоса нет» (Radix не допускает пустое значение). */
const NO_GEOMETRY = 'none';

const fmt = (n: number) => n.toLocaleString('ru-RU');

export function useTqyTable() {
  return useQuery({
    queryKey: ['reference', 'tqy'],
    queryFn: () => referenceService.getTqyTable(),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** Окрашиваемые элементы по умолчанию: строки окраски с нормо-часами. */
const autoPaintedOf = (paintWorks: { paint_hours?: number }[] | undefined) =>
  (paintWorks ?? []).filter((w) => (w?.paint_hours ?? 0) > 0).length;

/** УТС по данным мастера (как на сервере); `null` — не начислена или нет данных. */
export function tqyResultOf(
  table: TqyTable | undefined,
  tqy: TqyData | null | undefined,
  paintWorks: { paint_hours?: number }[] | undefined,
  valuation: Valuation | null,
): TqyResult | null {
  if (!table || !tqy || !valuation) return null;
  return computeTqy(table, {
    ...tqy,
    paintedElements: tqy.paintedElements ?? autoPaintedOf(paintWorks),
    carValue: valuation.market.marketPrice,
    ageYears: valuation.ageYears,
    wearPct: valuation.vehicleWearPct,
    foreignOrJointVenture: FOREIGN_OR_JV,
  });
}

function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={(v) => onChange(v === true)}
        className="mt-0.5"
      />
      <Label htmlFor={id} className="font-normal leading-snug cursor-pointer">
        {label}
      </Label>
    </div>
  );
}

/**
 * Утрата товарной стоимости (MBS-15, п. 88–100, приложение 13): эксперт
 * включает УТС, отмечает элементы кузова и вид работ, окраску, разборку и
 * перекос; расчёт обновляется сразу. Значение — объект `tqy` формы шага 4.
 */
export function TqySection({
  control,
  setValue,
}: {
  control: Control<Step4FormData>;
  setValue: UseFormSetValue<Step4FormData>;
}) {
  const [tqyRaw, paintWorks] = useWatch({ control, name: ['tqy', 'paint_works'] });
  const tqy = (tqyRaw ?? null) as TqyData | null;
  const step1 = useFormStore((s) => s.step1);
  const step2 = useFormStore((s) => s.step2);
  const step3 = useFormStore((s) => s.step3);
  const valuation = valuationFromForm(step1, step2, step3);
  const table = useTqyTable();

  const update = (next: TqyData | null) =>
    setValue('tqy', next, { shouldDirty: true, shouldValidate: true });
  const patch = (p: Partial<TqyData>) => tqy && update({ ...tqy, ...p });

  const heading = (
    <h3 className="text-lg font-semibold text-foreground mb-4 pb-2 border-b">
      4.8 — Утрата товарной стоимости (УТС)
    </h3>
  );

  if (!valuation || !table.data) {
    return (
      <section>
        {heading}
        <p className="text-sm text-muted-foreground">
          {table.isLoading
            ? 'Загрузка таблицы УТС…'
            : 'Заполните шаги 2 и 3: УТС зависит от возраста и износа машины.'}
        </p>
      </section>
    );
  }

  const t: TqyTable = table.data;
  const age = valuation.ageYears;
  const wear = valuation.vehicleWearPct;
  const marketPrice = valuation.market.marketPrice;
  const wearText = wear === null ? 'не посчитан' : `${wear}%`;

  if (!tqyApplicable(t, age, wear)) {
    return (
      <section>
        {heading}
        <p className="text-sm text-muted-foreground bg-muted/40 border rounded p-3">
          УТС не начисляется: машине {age} лет и износ {wearText} (п. 91 методики MBS-15: больше 5
          лет и износ больше 35%).
        </p>
      </section>
    );
  }

  const autoPainted = autoPaintedOf(paintWorks);
  const result = tqyResultOf(t, tqy, paintWorks, valuation);
  const paintCounts = paintingCounts(t, age, FOREIGN_OR_JV);

  return (
    <section className="space-y-4">
      {heading}
      <Check
        checked={tqy !== null}
        onChange={(on) => update(on ? { ...EMPTY_TQY } : null)}
        label={`Начислить УТС (машине ${age} лет, износ ${wearText}: по п. 91 УТС начисляется)`}
      />

      {tqy && (
        <div className="space-y-5 border border-border rounded-lg p-4 bg-muted/40">
          <Check
            checked={tqy.excluded}
            onChange={(excluded) => patch({ excluded })}
            label="Машина уже была в ремонте или окраске, либо на кузове коррозия — УТС не начисляется (п. 91)"
          />

          {!tqy.excluded && (
            <>
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-sm font-medium">
                    Элементы кузова (приложение 13, таблица 1)
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      patch({ elements: [...tqy.elements, { code: '', action: 'repair2' }] })
                    }
                  >
                    + Элемент
                  </Button>
                </div>
                {tqy.elements.map((el, i) => {
                  const def = t.elements.find((e) => e.code === el.code);
                  const setEl = (p: Partial<TqyData['elements'][number]>) =>
                    patch({
                      elements: tqy.elements.map((x, j) => (j === i ? { ...x, ...p } : x)),
                    });
                  const coef = def?.[el.action];
                  return (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: rows have no id
                      key={i}
                      className="grid grid-cols-6 md:grid-cols-12 gap-2 items-center border-b border-border pb-2 md:border-0 md:pb-0"
                    >
                      <Select
                        value={el.code || undefined}
                        onValueChange={(code) => {
                          const next = t.elements.find((x) => x.code === code);
                          const action =
                            next && next[el.action] === null
                              ? (TQY_ACTIONS.find((a) => next[a] !== null) ?? el.action)
                              : el.action;
                          setEl({ code, action });
                        }}
                      >
                        <SelectTrigger
                          aria-label="Элемент кузова"
                          className="col-span-6 md:col-span-5"
                        >
                          <SelectValue placeholder="Выберите элемент…" />
                        </SelectTrigger>
                        <SelectContent>
                          {ZONES.map((z) => (
                            <SelectGroup key={z.zone}>
                              <SelectLabel>{z.label}</SelectLabel>
                              {t.elements
                                .filter((e) => e.zone === z.zone)
                                .map((e) => (
                                  <SelectItem key={e.code} value={e.code}>
                                    {e.code}. {e.name}
                                  </SelectItem>
                                ))}
                            </SelectGroup>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select
                        value={el.action}
                        onValueChange={(a) => setEl({ action: a as TqyAction })}
                      >
                        <SelectTrigger
                          aria-label="Вид работ"
                          className="col-span-6 sm:col-span-3 md:col-span-3"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {TQY_ACTIONS.map((a) => (
                            <SelectItem key={a} value={a} disabled={def ? def[a] === null : false}>
                              {ACTION_LABELS[a]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <div className="col-span-3 sm:col-span-1 md:col-span-2">
                        {el.action === 'replace' && (
                          <Check
                            checked={el.welded ?? false}
                            onChange={(welded) => setEl({ welded })}
                            label="сварной (−20%, п. 95)"
                          />
                        )}
                      </div>
                      <span className="text-sm text-right col-span-2 sm:col-span-1 md:col-span-1">
                        {coef === null || coef === undefined ? '—' : `${coef}%`}
                      </span>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        className="col-span-1"
                        aria-label="Удалить элемент"
                        onClick={() => patch({ elements: tqy.elements.filter((_, j) => j !== i) })}
                      >
                        ✕
                      </Button>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <span className="text-sm font-medium">Окраска (п. 97–98)</span>
                  {paintCounts ? (
                    <>
                      <Check
                        checked={tqy.fullPaint}
                        onChange={(fullPaint) => patch({ fullPaint })}
                        label={`Полная или наружная окраска кузова — ${t.painting.fullOrExterior}%`}
                      />
                      {!tqy.fullPaint && (
                        <label htmlFor="tqy-painted" className="block text-sm space-y-1">
                          <span>
                            Окрашиваемых наружных элементов (по строкам окраски: {autoPainted})
                          </span>
                          <Input
                            id="tqy-painted"
                            type="number"
                            min={0}
                            placeholder={String(autoPainted)}
                            value={tqy.paintedElements ?? ''}
                            onChange={(e) =>
                              patch({
                                paintedElements:
                                  e.target.value === ''
                                    ? null
                                    : Number.parseInt(e.target.value, 10),
                              })
                            }
                          />
                        </label>
                      )}
                    </>
                  ) : (
                    <p className="text-sm text-muted-foreground">
                      Окраска не учитывается: машине больше 5 лет.
                    </p>
                  )}
                </div>
                <div className="space-y-2">
                  <span className="text-sm font-medium">
                    Нарушение заводской сборки (п. 30 приложения 13)
                  </span>
                  <Check
                    checked={tqy.disassembly.full}
                    onChange={(full) => patch({ disassembly: { ...tqy.disassembly, full } })}
                    label={`Полная разборка салона или замена рамы — ${t.disassembly.full}%`}
                  />
                  <Check
                    checked={tqy.disassembly.front}
                    onChange={(front) => patch({ disassembly: { ...tqy.disassembly, front } })}
                    label={`Полная разборка передней части — ${t.disassembly.front}%`}
                  />
                  <Check
                    checked={tqy.disassembly.rear}
                    onChange={(rear) => patch({ disassembly: { ...tqy.disassembly, rear } })}
                    label={`Полная разборка задней части — ${t.disassembly.rear}%`}
                  />
                </div>
              </div>

              <div className="space-y-2 md:w-1/2">
                <Label>Перекос кузова (п. 31 приложения 13)</Label>
                <Select
                  value={tqy.geometry ?? NO_GEOMETRY}
                  onValueChange={(v) =>
                    patch({ geometry: v === NO_GEOMETRY ? null : (v as GeometryLevel) })
                  }
                >
                  <SelectTrigger aria-label="Перекос кузова">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_GEOMETRY}>Нет</SelectItem>
                    {GEOMETRY_LEVELS.map((g) => (
                      <SelectItem key={g} value={g}>
                        {GEOMETRY_LABEL[g]} — {t.geometry[g]}%
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </>
          )}

          {result && (
            <div className="bg-muted/40 border border-border rounded p-3 text-sm space-y-1">
              {!result.applicable ? (
                <p>УТС не начисляется: {result.reason}.</p>
              ) : result.lines.length === 0 ? (
                <p className="text-muted-foreground">
                  Отметьте элементы, окраску, разборку или перекос.
                </p>
              ) : (
                <>
                  {result.lines.map((l) => (
                    <div key={l.label} className="flex justify-between gap-4">
                      <span>{l.label}</span>
                      <span>{l.pct}%</span>
                    </div>
                  ))}
                  <div className="flex justify-between font-semibold border-t pt-1">
                    <span>ΣКУТС</span>
                    <span>{result.totalPct}%</span>
                  </div>
                  {marketPrice === null ? (
                    <p className="text-amber-700">
                      Для суммы УТС нужна рыночная стоимость: укажите аналоги на шаге 3.
                    </p>
                  ) : (
                    <p>
                      УТС = {fmt(marketPrice)} × {result.totalPct} / 100 ={' '}
                      <strong>{fmt(result.amount ?? 0)} сум</strong>
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
