import { useState } from 'react';
import { post, put } from '../../shared/api';
import { WEEK_ORDER, dayName, daysLabel, minuteClock, moneyInput, parseMinute, sum, toInt, zoneName } from '../../shared/format';
import { useHall, zonesOf } from '../../shared/hall';
import type { Tariff } from '../../shared/types';
import { Button, Card, Confirm, Empty, Field, Input, MoneyInput, Note, Panel, Select, TimeInput, useAction, useToast } from '../../shared/ui';
import { BonusCard } from './BonusCard';

/** Цена часа: общая и по зонам; в части суток (вечер, ночь) цена может быть другой */

interface BandDraft {
  from: string;
  to: string;
  rate: string;
  days: number[];
}

export function TariffsTab() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const tariffs = data?.tariffs ?? [];
  const zones = zonesOf(data?.pcs ?? []).filter(Boolean);
  const free = zones.filter((z) => !tariffs.some((t) => t.zone === z));
  const general = tariffs.find((t) => t.zone === '');
  const site = !!data?.pricesFromSite;
  const [editing, setEditing] = useState<{ tariff: Tariff; isNew: boolean; pickZone: boolean } | null>(null);
  const [removing, setRemoving] = useState<Tariff | null>(null);

  const remove = (t: Tariff) =>
    run(async () => {
      await post('/tariffs/remove', { zone: t.zone });
      setRemoving(null);
      toast.ok(`Зона «${t.zone}» снова считается по общей цене`);
      await refresh();
    });

  return (
    <>
      {site && (
        <Note tone="warn">Цены задаёт владелец на сайте Tillo (Настройки → «ПК-зал» → «Цены зала»). Касса получает их сама при обмене с сайтом; здесь они только для просмотра.</Note>
      )}
      <Card
        title="Цена часа"
        action={
          general &&
          !site && (
            <Button size="sm" variant="primary" onClick={() => setEditing({ tariff: { zone: free[0] ?? '', hourlyRate: general.hourlyRate, bands: [] }, isNew: true, pickZone: true })}>
              Цена для зоны
            </Button>
          )
        }
      >
        {!general ? (
          <Empty
            title="Цена часа не задана"
            text="Без неё время не продать. Задайте общую цену — она действует для всех зон, у которых нет своей."
            action={
              !site && (
                <Button variant="primary" onClick={() => setEditing({ tariff: { zone: '', hourlyRate: 0, bands: [] }, isNew: true, pickZone: false })}>
                  Задать цену
                </Button>
              )
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {[general, ...tariffs.filter((t) => t.zone !== '')].map((t) => (
              <li key={t.zone} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="text-sm font-bold">{t.zone ? `Зона «${t.zone}»` : 'Общая цена'}</div>
                  <div className="text-[12px] text-muted">
                    {t.bands.length === 0 ? 'одна цена весь день' : t.bands.map((b) => `${daysLabel(b.days) ? `${daysLabel(b.days)} ` : ''}${minuteClock(b.from)}–${minuteClock(b.to)} — ${sum(b.hourlyRate)}`).join(' · ')}
                    {!t.zone && zones.length > 0 && free.length > 0 && ` · действует для: ${free.map(zoneName).join(', ')}`}
                  </div>
                </div>
                <div className="num text-base font-bold">
                  {sum(t.hourlyRate)}
                  <span className="ml-1 text-[12px] font-medium text-muted">/ час</span>
                </div>
                {!site && (
                  <div className="flex gap-1.5">
                    <Button size="sm" onClick={() => setEditing({ tariff: t, isNew: false, pickZone: false })}>
                      Изменить
                    </Button>
                    {t.zone && (
                      <Button size="sm" variant="ghost" onClick={() => setRemoving(t)}>
                        Убрать
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Note>Начатая минута оплачивается, итог округляется вверх до 100 сум. Идущие сессии считаются по цене, которая была при старте, — новая цена действует для новых гостей.</Note>
      <BonusCard />

      {editing && <TariffPanel key={editing.tariff.zone + String(editing.isNew)} {...editing} zones={free} onClose={() => setEditing(null)} />}
      {removing && <Confirm title={`Убрать цену зоны «${removing.zone}»?`} text="Зона будет считаться по общей цене." confirmLabel="Убрать" danger busy={busy} onConfirm={() => void remove(removing)} onCancel={() => setRemoving(null)} />}
    </>
  );
}

function TariffPanel({ tariff, isNew, pickZone, zones, onClose }: { tariff: Tariff; isNew: boolean; pickZone: boolean; zones: string[]; onClose: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [zone, setZone] = useState(tariff.zone);
  const [rate, setRate] = useState(tariff.hourlyRate ? moneyInput(String(tariff.hourlyRate)) : '');
  const [bands, setBands] = useState<BandDraft[]>(tariff.bands.map((b) => ({ from: minuteClock(b.from), to: minuteClock(b.to), rate: moneyInput(String(b.hourlyRate)), days: b.days ?? [] })));

  const parsed = bands.map((b) => ({ from: parseMinute(b.from), to: parseMinute(b.to), hourlyRate: toInt(b.rate), days: b.days }));
  const bandsOk = parsed.every((b) => b.from !== null && b.to !== null && b.from !== b.to && b.hourlyRate > 0);
  const ok = toInt(rate) > 0 && bandsOk && (!pickZone || !!zone.trim());
  const patch = (i: number, p: Partial<BandDraft>) => setBands((cur) => cur.map((b, k) => (k === i ? { ...b, ...p } : b)));

  const save = () =>
    run(async () => {
      await put('/tariffs', { zone, hourlyRate: toInt(rate), bands: parsed });
      toast.ok('Цена сохранена');
      await refresh();
      onClose();
    });

  return (
    <Panel
      title={pickZone ? 'Цена для зоны' : zone ? `Зона «${zone}»` : 'Общая цена'}
      subtitle={isNew ? 'Новая цена часа' : 'Цена часа'}
      onClose={onClose}
      wide
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={!ok} busy={busy} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div className="space-y-4">
        {pickZone &&
          (zones.length > 0 ? (
            <Field label="Зона">
              <Select value={zone} onChange={(e) => setZone(e.target.value)}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </Select>
            </Field>
          ) : (
            <Field label="Зона" hint="Название зоны — как у компьютеров в настройках">
              <Input value={zone} onChange={(e) => setZone(e.target.value)} maxLength={30} placeholder="VIP" autoFocus />
            </Field>
          ))}
        <Field label="Цена часа" hint="Обычная цена — когда не действует ни один промежуток ниже">
          <MoneyInput value={rate} onChange={setRate} placeholder="0" />
        </Field>

        <div>
          <div className="mb-2 text-[13px] font-medium text-muted">Другая цена в часть суток</div>
          {bands.length === 0 && <Note>Например, ночью с 23:00 до 08:00 час дешевле, а по пятницам и субботам вечером — дороже. Промежуток может переходить через полночь; ночная часть принадлежит дню, когда он начался. Дни не выбраны — цена каждый день.</Note>}
          <div className="space-y-2">
            {bands.map((b, i) => (
              <div key={i} className="space-y-2 rounded-lg border border-border p-2.5">
              <div className="grid grid-cols-[1fr_1fr_1.4fr_auto] items-end gap-2">
                <Field label={i === 0 ? 'С' : ''}>
                  <TimeInput value={b.from} onChange={(v) => patch(i, { from: v })} aria-label="С" />
                </Field>
                <Field label={i === 0 ? 'До' : ''}>
                  <TimeInput value={b.to} onChange={(v) => patch(i, { to: v })} aria-label="До" />
                </Field>
                <Field label={i === 0 ? 'Цена часа' : ''}>
                  <MoneyInput value={b.rate} onChange={(v) => patch(i, { rate: v })} placeholder="0" aria-label="Цена часа" />
                </Field>
                <Button variant="ghost" className="px-3" aria-label="Убрать промежуток" onClick={() => setBands((cur) => cur.filter((_, k) => k !== i))}>
                  ✕
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Дни недели">
                {WEEK_ORDER.map((d) => {
                  const on = b.days.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => patch(i, { days: on ? b.days.filter((x) => x !== d) : [...b.days, d] })}
                      className={`min-h-9 min-w-10 rounded-md border px-2 text-[13px] font-semibold ${on ? 'border-accent bg-accent text-white' : 'border-border text-muted'}`}
                    >
                      {dayName(d)}
                    </button>
                  );
                })}
                <span className="text-[12px] text-muted">{b.days.length === 0 || b.days.length === 7 ? 'каждый день' : daysLabel(b.days)}</span>
              </div>
              </div>
            ))}
          </div>
          {bands.length < 8 && (
            <Button size="sm" className="mt-3" onClick={() => setBands((cur) => [...cur, { from: '23:00', to: '08:00', rate: '', days: [] }])}>
              Добавить промежуток
            </Button>
          )}
          {bands.length > 0 && !bandsOk && <div className="mt-2 text-[13px] text-out">У каждого промежутка — время начала, конца и цена больше нуля.</div>}
        </div>
      </div>
    </Panel>
  );
}
