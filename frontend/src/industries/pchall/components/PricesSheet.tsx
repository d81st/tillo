import { useEffect, useState } from 'react';
import { Badge, Button, Field, MoneyInput, Segmented, Sheet, SheetActions, formRow, useAction } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import type { PricePackage, PriceTariff, Prices, PricesView } from '../pchall.types';
import * as pchallApi from '../pchall.api';

/** 600 → «10:00»; 1440 → «24:00» */
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
/** «10:00» → 600; пусто или ошибка → null */
const minuteOf = (s: string): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v >= 0 && v <= 1440 && Number(m[2]) < 60 ? v : null;
};
const DAY_NAMES = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
/** Неделя с понедельника */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];
const hoursText = (min: number) => (min % 60 ? `${Math.floor(min / 60)} ч ${min % 60} мин` : `${min / 60} ч`);

/** Пусто — общий тариф и ни одного пакета */
const EMPTY: Prices = { tariffs: [{ zone: '', hourlyRate: 0, bands: [] }], packages: [] };

/** Цены кассы приходят как есть — приводим к виду прайса (общий тариф обязателен) */
function fromReported(r: Prices): Prices {
  const tariffs = (r.tariffs ?? []).map((t) => ({ zone: t.zone ?? '', hourlyRate: t.hourlyRate ?? 0, bands: t.bands ?? [] }));
  if (!tariffs.some((t) => t.zone === '')) tariffs.unshift({ zone: '', hourlyRate: 0, bands: [] });
  return {
    tariffs,
    packages: (r.packages ?? []).map((p) => ({ name: p.name, zone: p.zone ?? '', minutes: p.minutes ?? null, untilMinute: p.untilMinute ?? null, price: p.price ?? 0, saleFrom: p.saleFrom ?? null, saleTo: p.saleTo ?? null })),
  };
}

/** Что не так в прайсе — до отправки на сервер */
function problem(p: Prices): string | null {
  const zones = new Set<string>();
  for (const t of p.tariffs) {
    const z = t.zone.trim().toLowerCase();
    if (zones.has(z)) return t.zone ? `Зона «${t.zone}» указана дважды` : 'Общий тариф указан дважды';
    zones.add(z);
    for (const b of t.bands) if (b.from === b.to) return `${t.zone ? `Зона «${t.zone}»` : 'Общий тариф'}: начало и конец промежутка совпадают`;
  }
  for (const k of p.packages) {
    if (!k.name.trim()) return 'У пакета нет названия';
    if (k.price <= 0) return `Пакет «${k.name.trim()}»: укажите цену`;
    if (k.minutes === null && k.untilMinute === null) return `Пакет «${k.name}»: укажите длительность или «играть до»`;
  }
  return null;
}

/** Тариф зоны: цена часа и необязательные промежутки суток со своей ценой */
function TariffRow({ t, zones, onChange, onRemove }: { t: PriceTariff; zones: string[]; onChange: (t: PriceTariff) => void; onRemove?: () => void }) {
  const setBand = (i: number, b: Partial<PriceTariff['bands'][number]>) => onChange({ ...t, bands: t.bands.map((x, j) => (j === i ? { ...x, ...b } : x)) });
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className={formRow}>
        <Field label={t.zone === '' && !onRemove ? 'Общий тариф' : 'Зона'} hint={t.zone === '' && !onRemove ? 'Для всех зон без своего тарифа' : undefined}>
          {onRemove ? (
            <Input value={t.zone} onChange={(e) => onChange({ ...t, zone: e.target.value })} maxLength={30} placeholder="VIP" list="pc-zones" />
          ) : (
            <Input value="Все зоны" disabled />
          )}
        </Field>
        <Field label="Цена часа">
          <MoneyInput value={t.hourlyRate} onChange={(v) => onChange({ ...t, hourlyRate: v ?? 0 })} />
        </Field>
      </div>
      {t.bands.map((b, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-md bg-surface-2 p-2.5">
          <div className={formRow}>
            <Field label="С"><Input type="time" lang="ru" value={clock(b.from % 1440)} onChange={(e) => setBand(i, { from: minuteOf(e.target.value) ?? b.from })} /></Field>
            <Field label="До"><Input type="time" lang="ru" value={clock(b.to % 1440)} onChange={(e) => setBand(i, { to: minuteOf(e.target.value) ?? b.to })} /></Field>
          </div>
          <div className="flex items-end gap-2">
            <Field label="Цена часа в эти часы" className="flex-1"><MoneyInput value={b.hourlyRate} onChange={(v) => setBand(i, { hourlyRate: v ?? 0 })} /></Field>
            <Button tone="ghost" icon="trash" aria-label="Убрать промежуток" onClick={() => onChange({ ...t, bands: t.bands.filter((_, j) => j !== i) })} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Дни недели">
            {WEEK_ORDER.map((d) => {
              const days = b.days ?? [];
              const on = days.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setBand(i, { days: on ? days.filter((x) => x !== d) : [...days, d] })}
                  className="h-10 min-w-11 rounded-md border border-border px-2 text-[13px] font-semibold text-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white"
                >
                  {DAY_NAMES[d]}
                </button>
              );
            })}
            <span className="text-[12.5px] text-muted">{(b.days ?? []).length === 0 ? 'каждый день' : 'только в выбранные дни'}</span>
          </div>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {t.bands.length < 8 && (
          <Button tone="ghost" icon="plus" onClick={() => onChange({ ...t, bands: [...t.bands, { from: 22 * 60, to: 8 * 60, hourlyRate: t.hourlyRate }] })}>
            Другая цена в часы
          </Button>
        )}
        {onRemove && <Button tone="ghost" icon="trash" onClick={onRemove}>Убрать зону</Button>}
      </div>
      {zones.length > 0 && <datalist id="pc-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>}
    </div>
  );
}

/** Пакет: «3 часа за 25 000» или «ночь до 08:00 за 30 000», можно продавать только в часы */
function PackageRow({ p, zones, onChange, onRemove }: { p: PricePackage; zones: string[]; onChange: (p: PricePackage) => void; onRemove: () => void }) {
  const kind = p.untilMinute !== null ? 'until' : 'minutes';
  const sale = p.saleFrom !== null && p.saleTo !== null;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className={formRow}>
        <Field label="Название"><Input value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} maxLength={60} placeholder="3 часа" /></Field>
        <Field label="Цена"><MoneyInput value={p.price} onChange={(v) => onChange({ ...p, price: v ?? 0 })} /></Field>
      </div>
      <Segmented
        block
        value={kind}
        onChange={(k) => onChange(k === 'until' ? { ...p, minutes: null, untilMinute: p.untilMinute ?? 8 * 60 } : { ...p, untilMinute: null, minutes: p.minutes ?? 180 })}
        options={[{ value: 'minutes', label: 'На время' }, { value: 'until', label: 'Играть до' }]}
      />
      <div className={formRow}>
        {kind === 'minutes' ? (
          <Field label="Минут" hint={p.minutes ? hoursText(p.minutes) : undefined}>
            <Input value={p.minutes ?? ''} inputMode="numeric" onChange={(e) => onChange({ ...p, minutes: Math.min(4320, Number(e.target.value.replace(/\D/g, '')) || 0) || null })} />
          </Field>
        ) : (
          <Field label="До"><Input type="time" lang="ru" value={clock((p.untilMinute ?? 0) % 1440)} onChange={(e) => onChange({ ...p, untilMinute: minuteOf(e.target.value) ?? p.untilMinute })} /></Field>
        )}
        <Field label="Зона">
          <NativeSelect value={p.zone} onChange={(e) => onChange({ ...p, zone: e.target.value })}>
            <option value="">любая</option>
            {[...new Set([...zones, ...(p.zone ? [p.zone] : [])])].map((z) => <option key={z} value={z}>{z}</option>)}
          </NativeSelect>
        </Field>
      </div>
      {sale && (
        <div className={formRow}>
          <Field label="Продаётся с"><Input type="time" lang="ru" value={clock((p.saleFrom ?? 0) % 1440)} onChange={(e) => onChange({ ...p, saleFrom: minuteOf(e.target.value) ?? p.saleFrom })} /></Field>
          <Field label="до"><Input type="time" lang="ru" value={clock((p.saleTo ?? 0) % 1440)} onChange={(e) => onChange({ ...p, saleTo: minuteOf(e.target.value) ?? p.saleTo })} /></Field>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button tone="ghost" icon={sale ? 'close' : 'clock'} onClick={() => onChange(sale ? { ...p, saleFrom: null, saleTo: null } : { ...p, saleFrom: 22 * 60, saleTo: 2 * 60 })}>
          {sale ? 'Продавать всегда' : 'Продавать только в часы'}
        </Button>
        <Button tone="ghost" icon="trash" onClick={onRemove}>Убрать пакет</Button>
      </div>
    </div>
  );
}

/**
 * Цены ПК-зала на сайте: тарифы зон и пакеты. Касса зала забирает прайс при обмене (раз в полминуты)
 * и с этого момента цены в кассе не правятся — только здесь.
 */
export default function PricesSheet({ onClose }: { onClose: () => void }) {
  const { run, pending } = useAction();
  const [view, setView] = useState<PricesView | null>(null);
  const [draft, setDraft] = useState<Prices | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void run(() => pchallApi.prices<PricesView>()).then((v) => {
      if (!v) return;
      setView(v);
      setDraft(v.prices ? { tariffs: v.prices.tariffs, packages: v.prices.packages } : v.reported ? fromReported(v.reported) : EMPTY);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- загрузка один раз при открытии
  }, []);

  const zones = view?.zones ?? [];
  const save = async () => {
    if (!draft) return;
    const bad = problem(draft);
    setError(bad);
    if (bad) return;
    const body: Prices = {
      tariffs: draft.tariffs.map((t) => ({ ...t, zone: t.zone.trim() })),
      packages: draft.packages.map((p) => ({ ...p, name: p.name.trim() })),
    };
    const r = await run(() => pchallApi.savePrices<PricesView>(body), { success: 'Цены сохранены — касса зала получит их в течение минуты', onError: (e) => setError(e instanceof Error ? e.message : 'Не сохранилось') });
    if (r) onClose();
  };
  const general = draft?.tariffs.findIndex((t) => t.zone === '') ?? -1;
  const setTariff = (i: number, t: PriceTariff) => setDraft((d) => d && { ...d, tariffs: d.tariffs.map((x, j) => (j === i ? t : x)) });
  const setPackage = (i: number, p: PricePackage) => setDraft((d) => d && { ...d, packages: d.packages.map((x, j) => (j === i ? p : x)) });

  return (
    <Sheet title="Цены ПК-зала" onClose={onClose} locked={pending} footer={
        <div className="flex w-full flex-col gap-2">
          {error && <div className="text-[13px] text-money-out" role="alert">{error}</div>}
          <SheetActions onCancel={onClose} primaryText="Сохранить и отправить в кассу" onPrimary={save} loading={pending} />
        </div>
      }>
      {!draft ? (
        <div className="text-muted-foreground">Загрузка…</div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="text-[13px] text-muted-foreground">
            {view?.prices
              ? `Касса зала берёт цены отсюда. Последнее изменение: версия ${view.prices.version}.`
              : 'Пока цены ведёт сама касса зала. После сохранения она берёт их отсюда, а в кассе цены больше не правятся.'}
          </div>
          {view?.reported && (
            <Button tone="ghost" icon="download" className="self-start" onClick={() => view.reported && setDraft(fromReported(view.reported))}>
              Взять цены из кассы
            </Button>
          )}

          <div className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Тарифы</div>
          {general >= 0 && <TariffRow t={draft.tariffs[general]} zones={zones} onChange={(t) => setTariff(general, { ...t, zone: '' })} />}
          {draft.tariffs.map((t, i) =>
            i === general ? null : (
              <TariffRow key={i} t={t} zones={zones} onChange={(x) => setTariff(i, x)} onRemove={() => setDraft((d) => d && { ...d, tariffs: d.tariffs.filter((_, j) => j !== i) })} />
            ),
          )}
          {draft.tariffs.length < 30 && (
            <Button
              tone="secondary"
              icon="plus"
              className="self-start"
              onClick={() => setDraft((d) => d && { ...d, tariffs: [...d.tariffs, { zone: zones.find((z) => !d.tariffs.some((t) => t.zone === z)) ?? '', hourlyRate: d.tariffs[general]?.hourlyRate ?? 0, bands: [] }] })}
            >
              Тариф для зоны
            </Button>
          )}

          <div className="flex items-center gap-2 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
            Пакеты {draft.packages.length > 0 && <Badge>{draft.packages.length}</Badge>}
          </div>
          {draft.packages.map((p, i) => (
            <PackageRow key={p.key ?? `new-${i}`} p={p} zones={zones} onChange={(x) => setPackage(i, x)} onRemove={() => setDraft((d) => d && { ...d, packages: d.packages.filter((_, j) => j !== i) })} />
          ))}
          {draft.packages.length < 50 && (
            <Button
              tone="secondary"
              icon="plus"
              className="self-start"
              onClick={() => setDraft((d) => d && { ...d, packages: [...d.packages, { name: '', zone: '', minutes: 180, untilMinute: null, price: 0, saleFrom: null, saleTo: null }] })}
            >
              Пакет
            </Button>
          )}
          {draft.packages.length > 0 && <div className="text-[12.5px] text-muted-foreground">Убранный пакет перестаёт продаваться; в уже проданных сессиях он остаётся.</div>}
        </div>
      )}
    </Sheet>
  );
}
