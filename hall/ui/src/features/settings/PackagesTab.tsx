import { useState } from 'react';
import { del, post, put } from '../../shared/api';
import { duration, minuteClock, moneyInput, parseMinute, sum, toInt } from '../../shared/format';
import { useHall, zonesOf } from '../../shared/hall';
import type { Package } from '../../shared/types';
import { Button, Card, Confirm, Empty, Field, Input, MoneyInput, Note, Panel, Segmented, Select, TimeInput, useAction, useToast } from '../../shared/ui';

/** Пакеты: «3 часа за 25 000», «ночь до 08:00 за 30 000» */

export function PackagesTab() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const packages = data?.packages ?? [];
  const site = !!data?.pricesFromSite;
  const [editing, setEditing] = useState<Package | 'new' | null>(null);
  const [removing, setRemoving] = useState<Package | null>(null);

  const remove = (p: Package) =>
    run(async () => {
      await del(`/packages/${p.id}`);
      setRemoving(null);
      toast.ok(`Пакет «${p.name}» убран из продажи`);
      await refresh();
    });

  return (
    <>
      {site && (
        <Note tone="warn">Цены задаёт владелец на сайте Tillo (Настройки → «ПК-зал» → «Цены зала»). Касса получает их сама при обмене с сайтом; здесь они только для просмотра.</Note>
      )}
      <Card
        title="Пакеты"
        action={
          !site && (
            <Button variant="primary" size="sm" onClick={() => setEditing('new')}>
              Добавить
            </Button>
          )
        }
      >
        {packages.length === 0 ? (
          <Empty title="Пакетов пока нет" text="Пакет — готовое предложение по своей цене: несколько часов дешевле или ночь до утра." />
        ) : (
          <ul className="divide-y divide-border">
            {packages.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="truncate text-sm font-bold">{p.name}</div>
                  <div className="text-[12px] text-muted">
                    {p.minutes !== null ? duration(p.minutes) : `до ${minuteClock(p.untilMinute ?? 0)}`} · {p.zone ? `зона «${p.zone}»` : 'любая зона'}
                    {p.saleFrom !== null && p.saleTo !== null && ` · продаётся ${minuteClock(p.saleFrom)}–${minuteClock(p.saleTo)}`}
                  </div>
                </div>
                <div className="num text-base font-bold">{sum(p.price)}</div>
                {!site && (
                  <div className="flex gap-1.5">
                    <Button size="sm" onClick={() => setEditing(p)}>
                      Изменить
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(p)}>
                      Убрать
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {editing && <PackagePanel pkg={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {removing && <Confirm title={`Убрать пакет «${removing.name}»?`} text="Продавать его больше нельзя. В уже проданных сессиях он останется." confirmLabel="Убрать" danger busy={busy} onConfirm={() => void remove(removing)} onCancel={() => setRemoving(null)} />}
    </>
  );
}

function PackagePanel({ pkg, onClose }: { pkg: Package | null; onClose: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const zones = zonesOf(data?.pcs ?? []).filter(Boolean);
  const [name, setName] = useState(pkg?.name ?? '');
  const [zone, setZone] = useState(pkg?.zone ?? '');
  const [kind, setKind] = useState<'minutes' | 'until'>(pkg && pkg.untilMinute !== null ? 'until' : 'minutes');
  const [hours, setHours] = useState(pkg?.minutes ? String(Math.floor(pkg.minutes / 60)) : '3');
  const [mins, setMins] = useState(pkg?.minutes ? String(pkg.minutes % 60) : '0');
  const [until, setUntil] = useState(pkg && pkg.untilMinute !== null ? minuteClock(pkg.untilMinute) : '08:00');
  const [price, setPrice] = useState(pkg ? moneyInput(String(pkg.price)) : '');
  const [window, setWindow] = useState(pkg ? pkg.saleFrom !== null : false);
  const [saleFrom, setSaleFrom] = useState(pkg && pkg.saleFrom !== null ? minuteClock(pkg.saleFrom) : '22:00');
  const [saleTo, setSaleTo] = useState(pkg && pkg.saleTo !== null ? minuteClock(pkg.saleTo) : '02:00');

  const minutes = toInt(hours) * 60 + toInt(mins);
  const untilMinute = parseMinute(until);
  const from = parseMinute(saleFrom);
  const to = parseMinute(saleTo);
  const ok = !!name.trim() && toInt(price) > 0 && (kind === 'minutes' ? minutes >= 1 && minutes <= 4320 : untilMinute !== null) && (!window || (from !== null && to !== null && from !== to));

  const save = () =>
    run(async () => {
      const body = {
        name,
        zone,
        minutes: kind === 'minutes' ? minutes : null,
        untilMinute: kind === 'until' ? untilMinute : null,
        price: toInt(price),
        saleFrom: window ? from : null,
        saleTo: window ? to : null,
      };
      if (pkg) await put(`/packages/${pkg.id}`, body);
      else await post('/packages', body);
      toast.ok('Пакет сохранён');
      await refresh();
      onClose();
    });

  return (
    <Panel
      title={pkg ? pkg.name : 'Новый пакет'}
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={!ok} busy={busy} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label="Название">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="3 часа" autoFocus={!pkg} />
        </Field>
        <Segmented
          value={kind}
          onChange={setKind}
          options={[
            { value: 'minutes' as const, label: 'На время' },
            { value: 'until' as const, label: 'До часа суток' },
          ]}
        />
        {kind === 'minutes' ? (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Часов">
              <Input inputMode="numeric" className="num" value={hours} onChange={(e) => setHours(e.target.value.replace(/\D/g, '').slice(0, 2))} />
            </Field>
            <Field label="Минут">
              <Input inputMode="numeric" className="num" value={mins} onChange={(e) => setMins(e.target.value.replace(/\D/g, '').slice(0, 2))} />
            </Field>
          </div>
        ) : (
          <Field label="Играть до" hint="Ночной пакет: когда бы гость ни сел, время закончится в этот час">
            <TimeInput value={until} onChange={setUntil} />
          </Field>
        )}
        <Field label="Цена пакета">
          <MoneyInput value={price} onChange={setPrice} placeholder="0" />
        </Field>
        <Field label="Зона">
          <Select value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="">Любая</option>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </Select>
        </Field>
        <label className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
          <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={window} onChange={(e) => setWindow(e.target.checked)} />
          <span className="text-sm font-semibold">Продавать только в часть суток</span>
        </label>
        {window && (
          <div className="grid grid-cols-2 gap-2">
            <Field label="Продаётся с">
              <TimeInput value={saleFrom} onChange={setSaleFrom} />
            </Field>
            <Field label="до">
              <TimeInput value={saleTo} onChange={setSaleTo} />
            </Field>
          </div>
        )}
      </div>
    </Panel>
  );
}
