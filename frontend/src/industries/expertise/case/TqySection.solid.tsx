/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { EMPTY_TQY, GEOMETRY_LEVELS, GEOMETRY_LABEL, TQY_ACTIONS, tqyTable, type CaseDetails, type TqyAction } from '@expertise-valuation';
import { cn } from '@/lib/utils';
import { formatUZS } from '../../../shared/format';
import { NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Field, Switch, lineLabel, lineRow, lineStack, lineValue } from '../../../solid/shared/ui';
import { NumField } from './fields.solid';
import type { Draft } from './caseDraft';

type Tqy = NonNullable<CaseDetails['tqy']>;
const ACTION_LABEL: Record<TqyAction, string> = { replace: 'Замена', repair2: 'Ремонт №2', repair34: 'Ремонт №3–4' };
const ZONES: Record<string, string> = { front: 'Передняя часть', middle: 'Средняя часть', rear: 'Задняя часть' };

/**
 * Утрата товарной стоимости (УТС, ТҚЙ) по MBS-15, п. 88–100 и приложению 13: эксперт отмечает, какие элементы кузова заменены или
 * отремонтированы, остальное (окраска, нарушение заводской сборки, перекос) — переключателями. Расчёт — общий код с сервером.
 */
export default function TqySection(props: { draft: Draft; ro: boolean }) {
  const { setD } = props.draft;
  const table = tqyTable();
  const tq = () => props.draft.details().tqy;
  // Переключатель «Рассчитать УТС» меняет весь раздел: фокус переходит на тот же переключатель в новом виде
  let refocus = false;
  return (
    <Show
      when={tq()}
      fallback={
        <div class="flex flex-col gap-3">
          <div class="text-[14px] text-muted-foreground">УТС в заключении не считается. Включите, если нужна утрата товарной стоимости после повреждения.</div>
          <Show when={!props.ro}>
            <Switch
              checked={false}
              onChange={() => {
                refocus = true;
                setD('tqy', { ...EMPTY_TQY });
              }}
              label="Рассчитать УТС"
            />
          </Show>
        </div>
      }
    >
      {(t) => {
        const set = (patch: Partial<Tqy>) => setD('tqy', { ...(tq() ?? EMPTY_TQY), ...patch });
        const pick = (code: string, action: TqyAction) => {
          const els = t().elements;
          const has = els.find((e) => e.code === code);
          set({ elements: has?.action === action ? els.filter((e) => e.code !== code) : [...els.filter((e) => e.code !== code), { code, action }] });
        };
        const toggleWelded = (code: string) => set({ elements: t().elements.map((e) => (e.code === code ? { ...e, welded: !e.welded } : e)) });
        const res = () => props.draft.totals().tqy;
        const autoPainted = () => props.draft.view().paint.filter((p) => (p.paintHours ?? 0) > 0 || p.paintPrice > 0).length;
        return (
          <div
            class="flex flex-col gap-3"
            ref={(el) => {
              if (!refocus) return;
              refocus = false;
              queueMicrotask(() => el.querySelector<HTMLElement>('[role=switch]')?.focus());
            }}
          >
            <Show when={!props.ro}>
              <Switch checked onChange={() => setD('tqy', null)} label="Рассчитывать УТС" />
            </Show>
            <Switch checked={t().excluded} onChange={(x) => set({ excluded: x })} disabled={props.ro} label="Прежний ремонт, окраска или коррозия кузова" description="УТС не начисляется (п. 91)" />
            <For each={['front', 'middle', 'rear'] as const}>
              {(zone) => (
                <section class="flex flex-col gap-1.5">
                  <b class="text-[14px]">{ZONES[zone]}</b>
                  <For each={table.elements.filter((e) => e.zone === zone)}>
                    {(e) => {
                      const cur = () => t().elements.find((x) => x.code === e.code);
                      return (
                        <div class="flex flex-wrap items-center gap-1.5 rounded-md bg-surface-2 px-2.5 py-2">
                          <span class="min-w-0 flex-1 basis-40 text-[14px]">
                            {e.code}. {e.name}
                          </span>
                          <For each={TQY_ACTIONS.filter((a) => e[a] !== null)}>
                            {(a) => (
                              <button
                                type="button"
                                disabled={props.ro}
                                aria-pressed={cur()?.action === a}
                                class={cn('min-h-10 lg:min-h-9 rounded-full border px-3 text-[13px]', cur()?.action === a ? 'border-primary bg-primary text-white' : 'border-border text-muted-foreground')}
                                onClick={() => pick(e.code, a)}
                              >
                                {ACTION_LABEL[a]} {String(e[a]).replace('.', ',')}%
                              </button>
                            )}
                          </For>
                          <Show when={cur()?.action === 'replace'}>
                            <label class="flex min-h-10 lg:min-h-9 items-center gap-1.5 text-[13px] text-muted-foreground">
                              <input type="checkbox" checked={!!cur()?.welded} disabled={props.ro} onChange={() => toggleWelded(e.code)} /> сварной
                            </label>
                          </Show>
                        </div>
                      );
                    }}
                  </For>
                </section>
              )}
            </For>
            <section class="flex flex-col gap-2 border-t border-border pt-3">
              <Field label="Окрашиваемых наружных элементов" hint={`Пусто — по строкам окраски в работах (сейчас ${autoPainted()})`}>
                <NumField value={t().paintedElements} onChange={(x) => set({ paintedElements: x })} max={50} disabled={props.ro} />
              </Field>
              <Switch checked={t().fullPaint} onChange={(x) => set({ fullPaint: x })} disabled={props.ro} label="Полная или наружная окраска кузова" />
              <Switch checked={t().disassembly.full} onChange={(x) => set({ disassembly: { ...t().disassembly, full: x } })} disabled={props.ro} label="Салон полностью разобран" description="Нарушение заводской сборки (п. 30)" />
              <Switch checked={t().disassembly.front} onChange={(x) => set({ disassembly: { ...t().disassembly, front: x } })} disabled={props.ro} label="Передняя часть полностью разобрана" />
              <Switch checked={t().disassembly.rear} onChange={(x) => set({ disassembly: { ...t().disassembly, rear: x } })} disabled={props.ro} label="Задняя часть полностью разобрана" />
              <Field label="Перекос кузова">
                <NativeSelect value={t().geometry ?? ''} disabled={props.ro} onChange={(e) => set({ geometry: (e.currentTarget.value || null) as Tqy['geometry'] })}>
                  <option value="">Нет</option>
                  <For each={GEOMETRY_LEVELS}>
                    {(g) => (
                      <option value={g}>
                        {GEOMETRY_LABEL[g]} — {String(table.geometry[g]).replace('.', ',')}%
                      </option>
                    )}
                  </For>
                </NativeSelect>
              </Field>
            </section>
            <section class="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-2 p-3.5">
              <b>Расчёт УТС</b>
              <Show when={res()} fallback={<span class="text-muted-foreground">Отметьте элементы</span>}>
                {(r) => (
                  <Show when={r().applicable} fallback={<span class="text-muted-foreground">Не начисляется: {r().reason}</span>}>
                    <div class={lineStack}>
                      <For each={r().lines}>
                        {(l) => (
                          <div {...lineRow('sub')}>
                            <span class={lineLabel}>{l.label}</span>
                            <span class={lineValue}>{String(l.pct).replace('.', ',')}%</span>
                          </div>
                        )}
                      </For>
                      <div {...lineRow()}>
                        <span class={lineLabel}>Итого коэффициент</span>
                        <span class={lineValue}>{String(r().totalPct).replace('.', ',')}%</span>
                      </div>
                      <div {...lineRow()}>
                        <span class={lineLabel}>
                          Сумма УТС
                          <Show when={r().amount === null}>
                            <small>нужна рыночная стоимость (вкладка «Оценка»)</small>
                          </Show>
                        </span>
                        <span class={lineValue}>{r().amount === null ? '—' : formatUZS(r().amount!)}</span>
                      </div>
                    </div>
                  </Show>
                )}
              </Show>
            </section>
          </div>
        );
      }}
    </Show>
  );
}
