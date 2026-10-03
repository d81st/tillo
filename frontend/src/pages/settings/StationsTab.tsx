import { useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatUZS } from '../../shared/format';
import { Icon, STATION_ICONS, stationIcon } from '../../shared/icons';
import { Badge, Button, EmptyState, Field, Menu, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Skeleton, Switch, useAction, useConfirm, useFormError } from '../../shared/ui';
import type { Station, StationIcon } from '../../shared/types';
import { intRange, money, required } from '../../shared/validate';

function StationSheet({ st, zones, onClose, onDone }: { st: Station | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(st?.name ?? '');
  const [zone, setZone] = useState(st?.zone ?? '');
  const [icon, setIcon] = useState<StationIcon>(st ? stationIcon(st.icon) as StationIcon : 'station');
  const [rate, setRate] = useState<number | null>(st?.hourlyRate ?? 15000);
  const [groupEnabled, setGroupEnabled] = useState(st?.groupEnabled ?? false);
  const [groupRate, setGroupRate] = useState<number | null>(st?.groupRate ?? 18000);
  const [sortOrder, setSortOrder] = useState(String(st?.sortOrder ?? 0));
  const [active, setActive] = useState(st?.isActive ?? true);
  const rateChanged = !!st && (rate !== st.hourlyRate || (groupEnabled && groupRate !== st.groupRate));

  const form = useFormError([
    ['name', required(name, 'Укажите название точки')],
    ['hourlyRate', money(rate, 'Укажите тариф за час — можно 0', 0)],
    ['groupRate', groupEnabled && money(groupRate, 'Укажите тариф для компании — можно 0', 0)],
    ['sortOrder', intRange(sortOrder, -1000, 1000, 'Порядок — целое число', { optional: true })],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = { name: name.trim(), zone: zone.trim(), hourlyRate: rate ?? 0, groupEnabled, groupRate: groupEnabled ? groupRate : null, sortOrder: Number(sortOrder) || 0, isActive: active, icon };
    const r = await run(() => api(st ? `/api/stations/${st.id}` : '/api/stations', { method: st ? 'PUT' : 'POST', body }), {
      success: st ? 'Точка сохранена' : 'Точка добавлена',
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet title={st ? `Точка — ${st.name}` : 'Новая точка'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={st ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <input type="text" value={name} maxLength={40} placeholder="PS 5 / Стол 3" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Зона" hint="Необязательно. Точки одной зоны группируются на экране «Столы», например «VIP» или «Зал 1»" error={form.of('zone')}>
        <input type="text" value={zone} maxLength={30} list="station-zones" placeholder="Без зоны" onChange={(e) => setZone(e.target.value)} />
      </Field>
      <datalist id="station-zones">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      <Field label="Значок">
        <Segmented
          block
          value={icon}
          onChange={setIcon}
          options={STATION_ICONS.map((i) => ({ value: i, label: <Icon name={i} size={20} /> }))}
        />
      </Field>
      <Field label="Тариф, сум/час *" error={form.of('hourlyRate')}>
        <MoneyInput value={rate} onChange={setRate} />
      </Field>
      {rateChanged && (
        <div className="notice notice-warning">
          <Icon name="alert" size={20} />
          <span>Изменение затронет только новые сессии — у идущих тариф зафиксирован на старте.</span>
        </div>
      )}
      <Switch checked={groupEnabled} onChange={setGroupEnabled} label="Групповой тариф" description="При старте спрашивать число человек; от 3 — отдельная цена" />
      {groupEnabled && (
        <Field label="Тариф при 3+ человек, сум/час" error={form.of('groupRate')}>
          <MoneyInput value={groupRate} onChange={setGroupRate} />
        </Field>
      )}
      <Field label="Порядок в сетке" error={form.of('sortOrder')}>
        <NumberStepper value={sortOrder} onChange={setSortOrder} min={-1000} max={1000} label="Порядок в сетке" />
      </Field>
      <Switch checked={active} onChange={setActive} label="Точка работает" description="Выключенные точки не показываются на рабочих экранах" />
    </Sheet>
  );
}

/** Управление точками — только здесь; на рабочих экранах карточка открывает сессию */
export default function StationsTab() {
  const { can } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const data = usePolling(() => api<Station[]>('/api/stations'), 0);
  const [edit, setEdit] = useState<Station | 'new' | null>(null);
  const zones = [...new Set((data.data ?? []).map((x) => x.zone).filter(Boolean))];
  const manage = can('stations.manage');
  return (
    <div className="stack">
      {manage && (
        <Button tone="primary" icon="plus" onClick={() => setEdit('new')}>
          Добавить точку
        </Button>
      )}
      {data.loading && !data.data ? (
        <Skeleton lines={5} />
      ) : (data.data ?? []).length === 0 ? (
        <EmptyState icon="grid" title="Точек нет" />
      ) : (
        <div className="list">
          {(data.data ?? []).map((s) => (
            <div className="item" key={s.id} style={{ opacity: s.isActive ? 1 : 0.6 }}>
              <div className="st-icon"><Icon name={stationIcon(s.icon)} size={24} /></div>
              <div className="item-main">
                <div className="item-title">{s.name}</div>
                <div className="item-sub">
                  {s.zone ? `${s.zone} · ` : ''}{formatUZS(s.hourlyRate)}/час{s.groupEnabled && s.groupRate ? ` · 3+: ${formatUZS(s.groupRate)}` : ''}
                </div>
                <div className="row" style={{ gap: 6, marginTop: 4 }}>
                  {s.activeSession ? <Badge tone="success">занята</Badge> : null}
                  {!s.isActive && <Badge tone="danger">выключена</Badge>}
                </div>
              </div>
              {manage && (
                <Menu
                  label={s.name}
                  items={[
                    { label: 'Изменить', icon: 'edit', onClick: () => setEdit(s) },
                    {
                      label: 'Удалить',
                      icon: 'trash',
                      danger: true,
                      disabled: !!s.activeSession,
                      onClick: async () => {
                        const c = await confirm({ title: `Удалить «${s.name}»?`, message: 'Если по точке есть история, она будет выключена, а не удалена.', confirmText: 'Удалить', danger: true });
                        if (!c.ok) return;
                        const r = await run(() => api<{ deactivated: boolean }>(`/api/stations/${s.id}`, { method: 'DELETE' }), { success: 'Готово' });
                        if (r) data.refresh();
                      },
                    },
                  ]}
                />
              )}
            </div>
          ))}
        </div>
      )}
      {edit && <StationSheet st={edit === 'new' ? null : edit} zones={zones} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
    </div>
  );
}
