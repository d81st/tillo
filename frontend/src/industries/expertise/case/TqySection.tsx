import { EMPTY_TQY, GEOMETRY_LEVELS, GEOMETRY_LABEL, TQY_ACTIONS, tqyTable, type TqyAction } from '@expertise-valuation';
import { formatUZS } from '../../../shared/format';
import { Field, Switch, lineLabel, lineRow, lineStack, lineValue } from '../../../shared/ui';
import { NativeSelect } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';
import { NumField } from './fields';
import type { Draft } from './useCaseDraft';

const ACTION_LABEL: Record<TqyAction, string> = { replace: 'Замена', repair2: 'Ремонт №2', repair34: 'Ремонт №3–4' };
const ZONES: Record<string, string> = { front: 'Передняя часть', middle: 'Средняя часть', rear: 'Задняя часть' };

/**
 * Утрата товарной стоимости (УТС, ТҚЙ) по MBS-15, п. 88–100 и приложению 13: эксперт отмечает, какие элементы кузова заменены или
 * отремонтированы, остальное (окраска, нарушение заводской сборки, перекос) — переключателями. Расчёт — общий код с сервером.
 */
export default function TqySection({ draft, ro }: { draft: Draft; ro: boolean }) {
  const { details: d, totals, setD } = draft;
  const t = d.tqy;
  const table = tqyTable();
  const set = (patch: Partial<NonNullable<typeof t>>) => setD('tqy', { ...(t ?? EMPTY_TQY), ...patch });
  if (!t) {
    return (
      <div className="flex flex-col gap-3">
        <div className="text-[14px] text-muted-foreground">УТС в заключении не считается. Включите, если нужна утрата товарной стоимости после повреждения.</div>
        {!ro && <Switch checked={false} onChange={() => setD('tqy', { ...EMPTY_TQY })} label="Рассчитать УТС" />}
      </div>
    );
  }
  const pick = (code: string, action: TqyAction) => {
    const has = t.elements.find((e) => e.code === code);
    set({ elements: has?.action === action ? t.elements.filter((e) => e.code !== code) : [...t.elements.filter((e) => e.code !== code), { code, action }] });
  };
  const toggleWelded = (code: string) => set({ elements: t.elements.map((e) => (e.code === code ? { ...e, welded: !e.welded } : e)) });
  const res = totals.tqy;
  const autoPainted = draft.view.paint.filter((p) => (p.paintHours ?? 0) > 0 || p.paintPrice > 0).length;
  return (
    <div className="flex flex-col gap-3">
      {!ro && <Switch checked onChange={() => setD('tqy', null)} label="Рассчитывать УТС" />}
      <Switch checked={t.excluded} onChange={(x) => set({ excluded: x })} disabled={ro} label="Прежний ремонт, окраска или коррозия кузова" description="УТС не начисляется (п. 91)" />
      {(['front', 'middle', 'rear'] as const).map((zone) => (
        <section key={zone} className="flex flex-col gap-1.5">
          <b className="text-[14px]">{ZONES[zone]}</b>
          {table.elements
            .filter((e) => e.zone === zone)
            .map((e) => {
              const cur = t.elements.find((x) => x.code === e.code);
              return (
                <div key={e.code} className="flex flex-wrap items-center gap-1.5 rounded-md bg-surface-2 px-2.5 py-2">
                  <span className="min-w-0 flex-1 basis-40 text-[14px]">
                    {e.code}. {e.name}
                  </span>
                  {TQY_ACTIONS.map((a) =>
                    e[a] === null ? null : (
                      <button
                        key={a}
                        type="button"
                        disabled={ro}
                        aria-pressed={cur?.action === a}
                        className={cn('min-h-10 lg:min-h-9 rounded-full border px-3 text-[13px]', cur?.action === a ? 'border-primary bg-primary text-white' : 'border-border text-muted-foreground')}
                        onClick={() => pick(e.code, a)}
                      >
                        {ACTION_LABEL[a]} {String(e[a]).replace('.', ',')}%
                      </button>
                    ),
                  )}
                  {cur?.action === 'replace' && (
                    <label className="flex min-h-10 lg:min-h-9 items-center gap-1.5 text-[13px] text-muted-foreground">
                      <input type="checkbox" checked={!!cur.welded} disabled={ro} onChange={() => toggleWelded(e.code)} /> сварной
                    </label>
                  )}
                </div>
              );
            })}
        </section>
      ))}
      <section className="flex flex-col gap-2 border-t border-border pt-3">
        <Field label="Окрашиваемых наружных элементов" hint={`Пусто — по строкам окраски в работах (сейчас ${autoPainted})`}>
          <NumField value={t.paintedElements} onChange={(x) => set({ paintedElements: x })} max={50} disabled={ro} />
        </Field>
        <Switch checked={t.fullPaint} onChange={(x) => set({ fullPaint: x })} disabled={ro} label="Полная или наружная окраска кузова" />
        <Switch checked={t.disassembly.full} onChange={(x) => set({ disassembly: { ...t.disassembly, full: x } })} disabled={ro} label="Салон полностью разобран" description="Нарушение заводской сборки (п. 30)" />
        <Switch checked={t.disassembly.front} onChange={(x) => set({ disassembly: { ...t.disassembly, front: x } })} disabled={ro} label="Передняя часть полностью разобрана" />
        <Switch checked={t.disassembly.rear} onChange={(x) => set({ disassembly: { ...t.disassembly, rear: x } })} disabled={ro} label="Задняя часть полностью разобрана" />
        <Field label="Перекос кузова">
          <NativeSelect value={t.geometry ?? ''} disabled={ro} onChange={(e) => set({ geometry: (e.target.value || null) as typeof t.geometry })}>
            <option value="">Нет</option>
            {GEOMETRY_LEVELS.map((g) => (
              <option key={g} value={g}>
                {GEOMETRY_LABEL[g]} — {String(table.geometry[g]).replace('.', ',')}%
              </option>
            ))}
          </NativeSelect>
        </Field>
      </section>
      <section className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-2 p-3.5">
        <b>Расчёт УТС</b>
        {!res ? (
          <span className="text-muted-foreground">Отметьте элементы</span>
        ) : !res.applicable ? (
          <span className="text-muted-foreground">Не начисляется: {res.reason}</span>
        ) : (
          <div className={lineStack}>
            {res.lines.map((l, i) => (
              <div {...lineRow('sub')} key={i}>
                <span className={lineLabel}>{l.label}</span>
                <span className={lineValue}>{String(l.pct).replace('.', ',')}%</span>
              </div>
            ))}
            <div {...lineRow()}>
              <span className={lineLabel}>Итого коэффициент</span>
              <span className={lineValue}>{String(res.totalPct).replace('.', ',')}%</span>
            </div>
            <div {...lineRow()}>
              <span className={lineLabel}>Сумма УТС{res.amount === null ? <small>нужна рыночная стоимость (вкладка «Оценка»)</small> : null}</span>
              <span className={lineValue}>{res.amount === null ? '—' : formatUZS(res.amount)}</span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
