import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { formatNumber } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Field, NumberStepper, Skeleton, Switch, formRow, useAction, useFormError } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { Card, CardTitle } from '@/components/ui/card';
import TrustOverviewSheet from './TrustOverviewSheet';
import * as trustApi from '../trust.api';
import type { TrustLevel, TrustPreset, TrustSettings } from '../trust.types';

const num = (v: string) => (v.trim() === '' || v === '-' ? NaN : Number(v.replace(',', '.')));
const summary = 'min-h-10 cursor-pointer py-2 text-[14px] font-semibold text-primary';

/**
 * Баллы доверия: «в долг — только после порога». Баллы клиента считаются по его истории (оплаченные сессии, брони,
 * возврат долгов); здесь — порог, уровни, сколько баллов за что и быстрые поправки. Сохраняется само.
 */
export default function TrustSettingsCard() {
  const { can } = useAuth();
  const q = usePolling(() => trustApi.settings(), 0);
  const { run, pending } = useAction();
  const edit = can('settings.manage');
  const [on, setOn] = useState(false);
  const [debtMin, setDebtMin] = useState('100');
  const [levels, setLevels] = useState<TrustLevel[]>([]);
  const [presets, setPresets] = useState<TrustPreset[]>([]);
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [longMin, setLongMin] = useState('180');
  const [from, setFrom] = useState('6');
  const [to, setTo] = useState('16');
  const [overview, setOverview] = useState(false);
  useEffect(() => {
    const s = q.data;
    if (!s) return;
    setOn(s.on);
    setDebtMin(String(s.debtMin));
    setLevels(s.levels);
    setPresets(s.presets);
    setWeights(Object.fromEntries(s.rules.map((r) => [r.key, String(r.weight)])));
    setLongMin(String(s.longSessionMin));
    setFrom(String(s.offpeakFrom));
    setTo(String(s.offpeakTo));
  }, [q.data]);

  const debtN = num(debtMin);
  const hasLong = q.data?.rules.some((r) => r.key === 'session_long' || r.key === 'pc_long');
  const hasOffpeak = q.data?.rules.some((r) => r.key === 'session_offpeak' || r.key === 'pc_offpeak');
  const sorted = [...levels].sort((a, b) => a.min - b.min);
  const form = useFormError([
    ['debtMin', !(debtN >= 0 && debtN <= 1_000_000) && 'Порог — от 0 до 1 000 000'],
    ['levels', (levels.some((l) => !l.name.trim() || !(l.min >= 0)) || !levels.some((l) => l.min === 0) || new Set(levels.map((l) => l.min)).size !== levels.length) && 'Уровни: у каждого есть название, пороги разные, первый — 0'],
    ['weights', Object.values(weights).some((v) => !Number.isFinite(num(v)) || Math.abs(num(v)) > 1000) && 'Баллы за условие — целое число от −1000 до 1000'],
    ['longSessionMin', !(num(longMin) >= 30 && num(longMin) <= 1440) && 'Длинная сессия — от 30 до 1440 минут'],
    ['offpeak', (!(num(from) >= 0 && num(from) <= 23) || !(num(to) >= 1 && num(to) <= 24) || num(from) === num(to)) && 'Часы — от 0 до 24, начало и конец разные'],
    ['presets', presets.some((p) => p.label.trim().length < 2 || !Number.isFinite(p.points) || p.points === 0) && 'Быстрая поправка: название и баллы не ноль'],
  ]);

  // Сохраняется само, как остальные настройки: через секунду после изменения, если всё верно
  const dirty = useRef(false);
  const change = <T,>(set: (v: T) => void) => (v: T) => {
    dirty.current = true;
    set(v);
  };
  useEffect(() => {
    if (!dirty.current || !edit) return;
    const t = setTimeout(async () => {
      if (!form.valid()) return;
      dirty.current = false;
      const body = {
        on,
        debtMin: Math.round(debtN),
        levels: sorted.map((l) => ({ name: l.name.trim(), min: Math.round(l.min) })),
        presets: presets.map((p) => ({ label: p.label.trim(), points: Math.round(p.points) })),
        weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Math.round(num(v))])),
        longSessionMin: Math.round(num(longMin)),
        offpeakFrom: Math.round(num(from)),
        offpeakTo: Math.round(num(to)),
      };
      const r = await run(() => trustApi.saveSettings(body), { success: 'Настройки сохранены', onError: form.handle });
      if (r) q.setData(r);
    }, 900);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, debtMin, levels, presets, weights, longMin, from, to]);

  const d: TrustSettings | null = q.data;
  const atDebt = [...sorted].reverse().find((l) => debtN >= l.min);
  const reset = (s: TrustSettings) => {
    dirty.current = true;
    setWeights(Object.fromEntries(s.rules.map((r) => [r.key, String(r.defaultWeight)])));
  };
  return (
    <Card asChild className="flex flex-col gap-2.5">
      <section>
        <CardTitle>
          <Icon name="shield" size={20} /> Баллы доверия
        </CardTitle>
        {!d ? (
          <Skeleton lines={2} />
        ) : (
          <>
            <div className="text-[14px] text-muted-foreground">
              Клиент зарабатывает баллы: оплачивает игру без долга, приходит регулярно, возвращает долги вовремя. Пока их меньше порога, записать в долг нельзя — кассиру. Администратор может с причиной (она попадает в аудит). Баллы не сгорают.
            </div>
            <Switch checked={on} onChange={change(setOn)} disabled={!edit} label="Долг — только после порога доверия" />
            <Button tone="ghost" size="sm" className="self-start" onClick={() => setOverview(true)}>
              У кого сколько баллов
            </Button>
            {on && (
              <>
                <Field label="Порог для долга, баллов" error={form.of('debtMin')} hint={atDebt ? `Это уровень «${atDebt.name}»` : undefined}>
                  <NumberStepper value={debtMin} onChange={change(setDebtMin)} min={0} max={1_000_000} step={10} label="Порог баллов" disabled={!edit} />
                </Field>
                <details>
                  <summary className={summary}>Уровни доверия</summary>
                  <div className="flex flex-col gap-2 pb-2">
                    {levels.map((l, i) => (
                      <div key={i} className={formRow}>
                        <Input value={l.name} maxLength={30} disabled={!edit} aria-label="Название уровня" onChange={(e) => change(setLevels)(levels.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                        <Input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={String(l.min)}
                          disabled={!edit}
                          aria-label={`Баллов для уровня «${l.name}»`}
                          onChange={(e) => change(setLevels)(levels.map((x, j) => (j === i ? { ...x, min: num(e.target.value) } : x)))}
                        />
                      </div>
                    ))}
                    {form.of('levels') && <div className="text-[13px] text-money-out">{form.of('levels')}</div>}
                    <div className="text-[13px] text-muted-foreground">Название и с скольки баллов начинается уровень. Уровень виден на карточке клиента.</div>
                  </div>
                </details>
                <details>
                  <summary className={summary}>Сколько баллов за что</summary>
                  <div className="flex flex-col gap-1.5 pb-2">
                    {d.rules.map((r) => (
                      <label key={r.key} className="flex items-center justify-between gap-3 rounded-md bg-surface-2 px-3 py-2">
                        <span className="min-w-0 text-[14px]">
                          {r.label}
                          <small className="block text-[12px] text-muted-foreground">за {r.unit}{r.hint ? ` · ${r.hint}` : ''}</small>
                        </span>
                        <Input
                          type="number"
                          inputMode="numeric"
                          className="w-20 shrink-0 text-right"
                          value={weights[r.key] ?? ''}
                          disabled={!edit}
                          aria-label={r.label}
                          onChange={(e) => change(setWeights)({ ...weights, [r.key]: e.target.value })}
                        />
                      </label>
                    ))}
                    {form.of('weights') && <div className="text-[13px] text-money-out">{form.of('weights')}</div>}
                    {edit && (
                      <Button tone="ghost" size="sm" className="self-start" onClick={() => reset(d)}>
                        Вернуть значения по умолчанию
                      </Button>
                    )}
                    {(hasLong || hasOffpeak) && (
                      <div className={formRow}>
                        {hasLong && (
                          <Field label="Длинная сессия, минут" error={form.of('longSessionMin')}>
                            <NumberStepper value={longMin} onChange={change(setLongMin)} min={30} max={1440} step={30} label="Длинная сессия, минут" disabled={!edit} />
                          </Field>
                        )}
                        {hasOffpeak && (
                          <Field label="Непиковые часы: с" error={form.of('offpeak')} hint="и до этого часа">
                            <div className="flex items-center gap-2">
                              <NumberStepper value={from} onChange={change(setFrom)} min={0} max={23} step={1} label="С часа" disabled={!edit} />
                              <NumberStepper value={to} onChange={change(setTo)} min={1} max={24} step={1} label="До часа" disabled={!edit} />
                            </div>
                          </Field>
                        )}
                      </div>
                    )}
                  </div>
                </details>
                <details>
                  <summary className={summary}>Быстрые поправки</summary>
                  <div className="flex flex-col gap-2 pb-2">
                    {presets.map((p, i) => (
                      <div key={i} className="flex items-center gap-2">
                        <Input className="min-w-0 flex-1" value={p.label} maxLength={40} disabled={!edit} aria-label="Название поправки" onChange={(e) => change(setPresets)(presets.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                        <Input
                          type="number"
                          inputMode="numeric"
                          className="w-20 shrink-0 text-right"
                          value={String(p.points)}
                          disabled={!edit}
                          aria-label={`Баллов: ${p.label}`}
                          onChange={(e) => change(setPresets)(presets.map((x, j) => (j === i ? { ...x, points: num(e.target.value) } : x)))}
                        />
                        {edit && (
                          <Button tone="ghost" size="sm" aria-label={`Убрать «${p.label}»`} onClick={() => change(setPresets)(presets.filter((_, j) => j !== i))}>
                            ×
                          </Button>
                        )}
                      </div>
                    ))}
                    {form.of('presets') && <div className="text-[13px] text-money-out">{form.of('presets')}</div>}
                    {edit && presets.length < 12 && (
                      <Button tone="ghost" size="sm" className="self-start" onClick={() => change(setPresets)([...presets, { label: '', points: 10 }])}>
                        Добавить поправку
                      </Button>
                    )}
                    <div className="text-[13px] text-muted-foreground">Кнопки в окне «Начислить или списать вручную»: привёл друга, отзыв, нарушение правил.</div>
                  </div>
                </details>
                <div className="text-[13px] text-muted-foreground">
                  Баллы считаются по истории клиента, поэтому у тех, кто уже ходит в клуб и брал долги, они есть сразу ({formatNumber(d.rules.length)} условий).
                </div>
              </>
            )}
            {pending && <div className="text-[13px] text-muted-foreground">Сохраняем…</div>}
          </>
        )}
        {overview && <TrustOverviewSheet onClose={() => setOverview(false)} />}
      </section>
    </Card>
  );
}
