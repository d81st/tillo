/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle, Input } from '../../../solid/components/ui/parts.solid';
import { Button, Chips, Field, Skeleton, Switch, useAction, useFormError } from '../../../solid/shared/ui';
import * as numberingApi from '../numbering.api';
import type { NumberingView, ResetPeriod } from '../numbering.types';

const RESET_OPTIONS: Array<{ value: ResetPeriod; label: string }> = [
  { value: 'day', label: 'Каждый день' },
  { value: 'month', label: 'Каждый месяц' },
  { value: 'year', label: 'Каждый год' },
  { value: 'never', label: 'Не сбрасывать' },
];

/**
 * Один ряд: шаблон, когда счёт начинается заново, строгий режим. Сохраняется кнопкой — номера документов лучше менять
 * осознанно. Ряд поменяли в другом окне — поля обновятся, если здесь ничего не меняли.
 */
function SeriesForm(props: { view: NumberingView; onSaved: (v: NumberingView) => void }) {
  const { run, pending } = useAction();
  const [pattern, setPattern] = createSignal(props.view.pattern);
  const [reset, setReset] = createSignal<ResetPeriod>(props.view.reset);
  const [strict, setStrict] = createSignal(props.view.strict);
  const changed = () => pattern() !== props.view.pattern || reset() !== props.view.reset || strict() !== props.view.strict;
  let base = { pattern: props.view.pattern, reset: props.view.reset, strict: props.view.strict };
  createEffect(
    on(
      () => [props.view.pattern, props.view.reset, props.view.strict] as const,
      ([p, r, s]) => {
        // Свои несохранённые правки не трогаем
        if (pattern() === base.pattern && reset() === base.reset && strict() === base.strict) {
          setPattern(p);
          setReset(r);
          setStrict(s);
        }
        base = { pattern: p, reset: r, strict: s };
      },
      { defer: true },
    ),
  );
  const form = useFormError(() => [['pattern', !pattern().includes('{N') && 'В шаблоне нужна метка порядкового номера {N}']]);
  const save = async () => {
    if (!form.valid()) return;
    const r = await run(() => numberingApi.save(props.view.series, { pattern: pattern().trim(), reset: reset(), strict: strict() }), { success: 'Нумерация сохранена', onError: form.handle });
    if (r) {
      setPattern(r.pattern);
      setReset(r.reset);
      setStrict(r.strict);
      props.onSaved(r);
    }
  };
  const v = () => props.view;
  return (
    <div class="flex flex-col gap-2">
      <div class="font-semibold">{v().label}</div>
      <Field label="Шаблон номера" error={form.of('pattern')} hint={`Сейчас дало бы: ${v().example}`}>
        <Input type="text" value={pattern()} maxLength={40} onInput={(e) => setPattern(e.currentTarget.value)} />
      </Field>
      <div class="text-[13px] text-muted-foreground">
        Метки: <b>{'{DD}'}</b> день из двух цифр (05), <b>{'{D}'}</b> день без нуля (5), <b>{'{MM}'}</b> месяц, <b>{'{YY}'}</b> год из двух цифр, <b>{'{YYYY}'}</b> год полностью, <b>{'{N}'}</b> порядковый
        номер ({'{NN}'}, {'{NNN}'} — с нулями слева). Остальное — как есть. Например, <b>{'{DD}-{N}/{MM}/07'}</b> → 05-2/08/07.
      </div>
      <Field label="Порядковый номер начинается заново">
        <Chips value={reset()} onChange={setReset} options={RESET_OPTIONS} />
      </Field>
      <Switch checked={strict()} onChange={setStrict} label="Строго: вручную можно ввести только номер по шаблону и с датой дела" />
      <div class="flex flex-wrap gap-2">
        <Button onClick={() => void save()} disabled={!changed() || pending()}>
          Сохранить
        </Button>
        <Show when={v().pattern !== v().defaultPattern || v().reset !== v().defaultReset || v().strict}>
          <Button
            tone="ghost"
            disabled={pending()}
            onClick={async () => {
              const r = await run(() => numberingApi.save(v().series, { pattern: v().defaultPattern, reset: v().defaultReset, strict: false }), { success: 'Возвращено умолчание' });
              if (r) {
                setPattern(r.pattern);
                setReset(r.reset);
                setStrict(r.strict);
                props.onSaved(r);
              }
            }}
          >
            Вернуть умолчание
          </Button>
        </Show>
      </div>
    </div>
  );
}

/**
 * Нумерация документов (как NumberingSettingsCard.tsx): какие номера ставит система (дела, акты…). Ряды объявляют модули;
 * нет рядов — карточки нет. Живые данные (тема numbering): ряд, изменённый в другом окне, обновится сам.
 */
export default function NumberingSettingsCard() {
  const q = createLiveQuery({ fetch: () => numberingApi.list(), topics: ['numbering'], key: 'series' });
  return (
    <Show when={!(q.data() && q.data()!.length === 0)}>
      <Card as="section" class="flex flex-col gap-3">
        <CardTitle>
          <Icon name="edit" size={20} /> Нумерация документов
        </CardTitle>
        <Show when={q.data()} fallback={<Skeleton lines={2} />}>
          <For each={q.data()!}>{(v) => <SeriesForm view={v} onSaved={(r) => q.setData(q.data()!.map((x) => (x.series === r.series ? r : x)))} />}</For>
        </Show>
      </Card>
    </Show>
  );
}
