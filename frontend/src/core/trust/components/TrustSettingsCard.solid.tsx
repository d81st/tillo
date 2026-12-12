/** @jsxImportSource solid-js */
import { createSignal, Index, Show } from 'solid-js';
import { errorMessage } from '../../../shared/api';
import { formatNumber } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createAutosaveForm } from '../../../solid/shared/autosave';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle, Input } from '../../../solid/components/ui/parts.solid';
import { Button, Field, NumberStepper, Skeleton, Switch, formRow, useFormError, useToast } from '../../../solid/shared/ui';
import TrustOverviewSheet from './TrustOverviewSheet.solid';
import * as trustApi from '../trust.api';
import type { TrustLevel, TrustPreset, TrustSettings } from '../trust.types';

const num = (v: string) => (v.trim() === '' || v === '-' ? NaN : Number(v.replace(',', '.')));
const summary = 'min-h-10 cursor-pointer py-2 text-[14px] font-semibold text-primary';

interface Form {
  on: boolean;
  debtMin: string;
  levels: TrustLevel[];
  presets: TrustPreset[];
  weights: Record<string, string>;
  longMin: string;
  from: string;
  to: string;
}

/**
 * Баллы доверия (как TrustSettingsCard.tsx): «в долг — только после порога». Баллы клиента считаются по его истории;
 * здесь — порог, уровни, сколько баллов за что и быстрые поправки. Сохраняется само.
 * Живые данные (тема trust): правила, изменённые в другом окне, появляются сами — пока здесь нет своих правок.
 * Уровни и поправки — по месту (Index): строка, которую сейчас правят, не пересоздаётся и не теряет фокус.
 */
export default function TrustSettingsCard() {
  const { can } = useAuth();
  const toast = useToast();
  const edit = () => can('settings.manage');
  const [overview, setOverview] = createSignal(false);
  const a = createAutosaveForm<TrustSettings, Form>({
    fetch: () => trustApi.settings(),
    topics: ['trust'],
    toForm: (s) => ({
      on: s.on,
      debtMin: String(s.debtMin),
      levels: s.levels,
      presets: s.presets,
      weights: Object.fromEntries(s.rules.map((r) => [r.key, String(r.weight)])),
      longMin: String(s.longSessionMin),
      from: String(s.offpeakFrom),
      to: String(s.offpeakTo),
    }),
    ready: () => edit() && form.valid(),
    save: async (f) => {
      const body = {
        on: f.on,
        debtMin: Math.round(num(f.debtMin)),
        levels: sorted().map((l) => ({ name: l.name.trim(), min: Math.round(l.min) })),
        presets: f.presets.map((p) => ({ label: p.label.trim(), points: Math.round(p.points) })),
        weights: Object.fromEntries(Object.entries(f.weights).map(([k, v]) => [k, Math.round(num(v))])),
        longSessionMin: Math.round(num(f.longMin)),
        offpeakFrom: Math.round(num(f.from)),
        offpeakTo: Math.round(num(f.to)),
      };
      const r = await trustApi.saveSettings(body);
      toast.success('Настройки сохранены');
      return r;
    },
    onError: (e) => {
      if (!form.handle(e)) toast.error(errorMessage(e));
    },
  });
  const f = () => a.form()!;
  const d = () => a.q.data()!;
  const debtN = () => num(f().debtMin);
  const sorted = () => [...f().levels].sort((x, y) => x.min - y.min);
  const hasLong = () => d().rules.some((r) => r.key === 'session_long' || r.key === 'pc_long');
  const hasOffpeak = () => d().rules.some((r) => r.key === 'session_offpeak' || r.key === 'pc_offpeak');
  const atDebt = () => [...sorted()].reverse().find((l) => debtN() >= l.min);
  const form = useFormError(() => {
    const v = a.form();
    if (!v) return [];
    const levels = v.levels;
    return [
      ['debtMin', !(num(v.debtMin) >= 0 && num(v.debtMin) <= 1_000_000) && 'Порог — от 0 до 1 000 000'],
      ['levels', (levels.some((l) => !l.name.trim() || !(l.min >= 0)) || !levels.some((l) => l.min === 0) || new Set(levels.map((l) => l.min)).size !== levels.length) && 'Уровни: у каждого есть название, пороги разные, первый — 0'],
      ['weights', Object.values(v.weights).some((w) => !Number.isFinite(num(w)) || Math.abs(num(w)) > 1000) && 'Баллы за условие — целое число от −1000 до 1000'],
      ['longSessionMin', !(num(v.longMin) >= 30 && num(v.longMin) <= 1440) && 'Длинная сессия — от 30 до 1440 минут'],
      ['offpeak', (!(num(v.from) >= 0 && num(v.from) <= 23) || !(num(v.to) >= 1 && num(v.to) <= 24) || num(v.from) === num(v.to)) && 'Часы — от 0 до 24, начало и конец разные'],
      ['presets', v.presets.some((p) => p.label.trim().length < 2 || !Number.isFinite(p.points) || p.points === 0) && 'Быстрая поправка: название и баллы не ноль'],
    ] as const;
  });
  const setLevel = (i: number, p: Partial<TrustLevel>) => a.set({ levels: f().levels.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const setPreset = (i: number, p: Partial<TrustPreset>) => a.set({ presets: f().presets.map((x, j) => (j === i ? { ...x, ...p } : x)) });

  return (
    <Card as="section" class="flex flex-col gap-2.5">
      <CardTitle>
        <Icon name="shield" size={20} /> Баллы доверия
      </CardTitle>
      <Show when={a.q.data() && a.form()} fallback={<Skeleton lines={2} />}>
        <div class="text-[14px] text-muted-foreground">
          Клиент зарабатывает баллы: оплачивает игру без долга, приходит регулярно, возвращает долги вовремя. Пока их меньше порога, записать в долг нельзя — кассиру. Администратор может с причиной (она попадает в аудит). Баллы не сгорают.
        </div>
        <Switch checked={f().on} onChange={(v) => a.set({ on: v })} disabled={!edit()} label="Долг — только после порога доверия" />
        <Button tone="ghost" size="sm" class="self-start" onClick={() => setOverview(true)}>
          У кого сколько баллов
        </Button>
        <Show when={f().on}>
          <Field label="Порог для долга, баллов" error={form.of('debtMin')} hint={atDebt() ? `Это уровень «${atDebt()!.name}»` : undefined}>
            <NumberStepper value={f().debtMin} onChange={(v) => a.set({ debtMin: v })} min={0} max={1_000_000} step={10} label="Порог баллов" disabled={!edit()} />
          </Field>
          <details>
            <summary class={summary}>Уровни доверия</summary>
            <div class="flex flex-col gap-2 pb-2">
              <Index each={f().levels}>
                {(l, i) => (
                  <div class={formRow}>
                    <Input value={l().name} maxLength={30} disabled={!edit()} aria-label="Название уровня" onInput={(e) => setLevel(i, { name: e.currentTarget.value })} />
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={String(l().min)}
                      disabled={!edit()}
                      aria-label={`Баллов для уровня «${l().name}»`}
                      onInput={(e) => setLevel(i, { min: num(e.currentTarget.value) })}
                    />
                  </div>
                )}
              </Index>
              <Show when={form.of('levels')}>
                <div class="text-[13px] text-money-out">{form.of('levels')}</div>
              </Show>
              <div class="text-[13px] text-muted-foreground">Название и с скольки баллов начинается уровень. Уровень виден на карточке клиента.</div>
            </div>
          </details>
          <details>
            <summary class={summary}>Сколько баллов за что</summary>
            <div class="flex flex-col gap-1.5 pb-2">
              <Index each={d().rules}>
                {(r) => (
                  <label class="flex items-center justify-between gap-3 rounded-md bg-surface-2 px-3 py-2">
                    <span class="min-w-0 text-[14px]">
                      {r().label}
                      <small class="block text-[12px] text-muted-foreground">
                        за {r().unit}
                        {r().hint ? ` · ${r().hint}` : ''}
                      </small>
                    </span>
                    <Input
                      type="number"
                      inputMode="numeric"
                      class="w-20 shrink-0 text-right"
                      value={f().weights[r().key] ?? ''}
                      disabled={!edit()}
                      aria-label={r().label}
                      onInput={(e) => a.set({ weights: { ...f().weights, [r().key]: e.currentTarget.value } })}
                    />
                  </label>
                )}
              </Index>
              <Show when={form.of('weights')}>
                <div class="text-[13px] text-money-out">{form.of('weights')}</div>
              </Show>
              <Show when={edit()}>
                <Button tone="ghost" size="sm" class="self-start" onClick={() => a.set({ weights: Object.fromEntries(d().rules.map((r) => [r.key, String(r.defaultWeight)])) })}>
                  Вернуть значения по умолчанию
                </Button>
              </Show>
              <Show when={hasLong() || hasOffpeak()}>
                <div class={formRow}>
                  <Show when={hasLong()}>
                    <Field label="Длинная сессия, минут" error={form.of('longSessionMin')}>
                      <NumberStepper value={f().longMin} onChange={(v) => a.set({ longMin: v })} min={30} max={1440} step={30} label="Длинная сессия, минут" disabled={!edit()} />
                    </Field>
                  </Show>
                  <Show when={hasOffpeak()}>
                    <Field label="Непиковые часы: с" error={form.of('offpeak')} hint="и до этого часа">
                      <div class="flex items-center gap-2">
                        <NumberStepper value={f().from} onChange={(v) => a.set({ from: v })} min={0} max={23} step={1} label="С часа" disabled={!edit()} />
                        <NumberStepper value={f().to} onChange={(v) => a.set({ to: v })} min={1} max={24} step={1} label="До часа" disabled={!edit()} />
                      </div>
                    </Field>
                  </Show>
                </div>
              </Show>
            </div>
          </details>
          <details>
            <summary class={summary}>Быстрые поправки</summary>
            <div class="flex flex-col gap-2 pb-2">
              <Index each={f().presets}>
                {(p, i) => (
                  <div class="flex items-center gap-2">
                    <Input class="min-w-0 flex-1" value={p().label} maxLength={40} disabled={!edit()} aria-label="Название поправки" onInput={(e) => setPreset(i, { label: e.currentTarget.value })} />
                    <Input
                      type="number"
                      inputMode="numeric"
                      class="w-20 shrink-0 text-right"
                      value={String(p().points)}
                      disabled={!edit()}
                      aria-label={`Баллов: ${p().label}`}
                      onInput={(e) => setPreset(i, { points: num(e.currentTarget.value) })}
                    />
                    <Show when={edit()}>
                      <Button tone="ghost" size="sm" aria-label={`Убрать «${p().label}»`} onClick={() => a.set({ presets: f().presets.filter((_, j) => j !== i) })}>
                        ×
                      </Button>
                    </Show>
                  </div>
                )}
              </Index>
              <Show when={form.of('presets')}>
                <div class="text-[13px] text-money-out">{form.of('presets')}</div>
              </Show>
              <Show when={edit() && f().presets.length < 12}>
                <Button tone="ghost" size="sm" class="self-start" onClick={() => a.set({ presets: [...f().presets, { label: '', points: 10 }] })}>
                  Добавить поправку
                </Button>
              </Show>
              <div class="text-[13px] text-muted-foreground">Кнопки в окне «Начислить или списать вручную»: привёл друга, отзыв, нарушение правил.</div>
            </div>
          </details>
          <div class="text-[13px] text-muted-foreground">
            Баллы считаются по истории клиента, поэтому у тех, кто уже ходит в клуб и брал долги, они есть сразу ({formatNumber(d().rules.length)} условий).
          </div>
        </Show>
        <Show when={a.status() === 'saving'}>
          <div class="text-[13px] text-muted-foreground">Сохраняем…</div>
        </Show>
      </Show>
      <Show when={overview()}>
        <TrustOverviewSheet onClose={() => setOverview(false)} />
      </Show>
    </Card>
  );
}
