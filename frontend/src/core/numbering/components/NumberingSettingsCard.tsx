import { useEffect, useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Chips, Field, Skeleton, Switch, useAction, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { Card, CardTitle } from '@/components/ui/card';
import * as numberingApi from '../numbering.api';
import type { NumberingView, ResetPeriod } from '../numbering.types';

const RESET_OPTIONS: Array<{ value: ResetPeriod; label: string }> = [
  { value: 'day', label: 'Каждый день' },
  { value: 'month', label: 'Каждый месяц' },
  { value: 'year', label: 'Каждый год' },
  { value: 'never', label: 'Не сбрасывать' },
];

/** Один ряд: шаблон, когда счёт начинается заново, строгий режим. Сохраняется кнопкой — номера документов лучше менять осознанно */
function SeriesForm({ view, onSaved }: { view: NumberingView; onSaved: (v: NumberingView) => void }) {
  const { run, pending } = useAction();
  const [pattern, setPattern] = useState(view.pattern);
  const [reset, setReset] = useState<ResetPeriod>(view.reset);
  const [strict, setStrict] = useState(view.strict);
  useEffect(() => {
    setPattern(view.pattern);
    setReset(view.reset);
    setStrict(view.strict);
  }, [view]);
  const form = useFormError([['pattern', !pattern.includes('{N') && 'В шаблоне нужна метка порядкового номера {N}']]);
  const changed = pattern !== view.pattern || reset !== view.reset || strict !== view.strict;
  const save = async () => {
    if (!form.valid()) return;
    const r = await run(() => numberingApi.save(view.series, { pattern: pattern.trim(), reset, strict }), { success: 'Нумерация сохранена', onError: form.handle });
    if (r) onSaved(r);
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="font-semibold">{view.label}</div>
      <Field label="Шаблон номера" error={form.of('pattern')} hint={`Сейчас дало бы: ${view.example}`}>
        <Input type="text" value={pattern} maxLength={40} onChange={(e) => setPattern(e.target.value)} />
      </Field>
      <div className="text-[13px] text-muted-foreground">
        Метки: <b>{'{DD}'}</b> день из двух цифр (05), <b>{'{D}'}</b> день без нуля (5), <b>{'{MM}'}</b> месяц, <b>{'{YY}'}</b> год из двух цифр, <b>{'{YYYY}'}</b> год полностью, <b>{'{N}'}</b> порядковый номер ({'{NN}'}, {'{NNN}'} — с нулями слева). Остальное — как есть. Например, <b>{'{DD}-{N}/{MM}/07'}</b> → 05-2/08/07.
      </div>
      <Field label="Порядковый номер начинается заново">
        <Chips value={reset} onChange={setReset} options={RESET_OPTIONS} />
      </Field>
      <Switch checked={strict} onChange={setStrict} label="Строго: вручную можно ввести только номер по шаблону и с датой дела" />
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void save()} disabled={!changed || pending}>
          Сохранить
        </Button>
        {(view.pattern !== view.defaultPattern || view.reset !== view.defaultReset || view.strict) && (
          <Button
            tone="ghost"
            disabled={pending}
            onClick={async () => {
              const r = await run(() => numberingApi.save(view.series, { pattern: view.defaultPattern, reset: view.defaultReset, strict: false }), { success: 'Возвращено умолчание' });
              if (r) onSaved(r);
            }}
          >
            Вернуть умолчание
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Нумерация документов: какие номера ставит система (дела, акты…). Новое дело без номера получает следующий свободный по шаблону;
 * введённый вручную номер принимается как есть, а в строгом режиме — только по шаблону. Ряды объявляют модули; нет рядов — карточки нет.
 */
export default function NumberingSettingsCard() {
  const q = usePolling(() => numberingApi.list(), 0);
  if (q.data && q.data.length === 0) return null;
  return (
    <Card asChild className="flex flex-col gap-3">
      <section>
        <CardTitle>
          <Icon name="edit" size={20} /> Нумерация документов
        </CardTitle>
        {!q.data ? <Skeleton lines={2} /> : q.data.map((v) => <SeriesForm key={v.series} view={v} onSaved={(r) => q.setData(q.data!.map((x) => (x.series === r.series ? r : x)))} />)}
      </section>
    </Card>
  );
}
