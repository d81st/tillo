import { useState } from 'react';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { Badge, Button, EmptyState, Field, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useFormError } from '../../../shared/ui/index';
import type { CafeTable } from '../../../shared/types';
import { intRange, required } from '../../../shared/validate';
import { Input } from '@/components/ui/input';

function TableSheet({ t, zones, onClose, onDone }: { t: CafeTable | null; zones: string[]; onClose: () => void; onDone: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(t?.name ?? '');
  const [zone, setZone] = useState(t?.zone ?? '');
  const [seats, setSeats] = useState(String(t?.seats ?? 4));
  const [active, setActive] = useState(t?.isActive ?? true);
  const form = useFormError([
    ['name', required(name, 'Укажите название стола')],
    ['seats', intRange(seats, 1, 100, 'Мест — от 1 до 100')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = { name: name.trim(), zone: zone.trim(), seats: Number(seats), sortOrder: t?.sortOrder ?? 0, isActive: active };
    const r = await run(() => api(t ? `/api/cafe/tables/${t.id}` : '/api/cafe/tables', { method: t ? 'PUT' : 'POST', body }), {
      success: t ? 'Стол сохранён' : 'Стол добавлен',
      onError: form.handle,
    });
    if (r) onDone();
  }
  return (
    <Sheet title={t ? `Стол «${t.name}»` : 'Новый стол'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={40} placeholder="Стол 1, VIP, Топчан 3" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Зона" hint={zones.length ? `Есть: ${zones.join(', ')}` : 'Зал, терраса, второй этаж — необязательно'}>
        <Input type="text" value={zone} maxLength={40} list="cafe-zones" onChange={(e) => setZone(e.target.value)} />
        <datalist id="cafe-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
      </Field>
      <Field label="Мест" error={form.of('seats')}>
        <NumberStepper value={seats} onChange={setSeats} min={1} max={100} label="Мест за столом" />
      </Field>
      {t && <Switch checked={active} onChange={setActive} label="Стол работает" description="Выключенный стол не показывается в зале" />}
    </Sheet>
  );
}

/** Обслуживание (%) — добавляется к счёту за столом; с собой — без него */
function ServiceCard() {
  const { can } = useAuth();
  const data = usePolling(() => api<{ servicePct: number }>('/api/cafe/settings'), 0);
  const { run, pending } = useAction();
  const [pct, setPct] = useState<string | null>(null);
  const value = pct ?? String(data.data?.servicePct ?? 0);
  const manage = can('tables.manage') || can('settings.manage');
  if (!data.data) return null;
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
      <div className="font-semibold">Обслуживание</div>
      <div className="text-[13px] text-muted-foreground">Процент к счёту за столом — в пречеке и при оплате отдельной строкой. Заказы с собой — без обслуживания. 0 — не начислять.</div>
      <div className="flex items-center gap-2">
        <div className="w-44">
          <NumberStepper value={value} onChange={setPct} min={0} max={30} step={1} suffix="%" label="Обслуживание, %" disabled={!manage} />
        </div>
        {manage && (
          <Button
            tone="secondary"
            disabled={pending || Number(value) === data.data.servicePct || !(Number(value) >= 0 && Number(value) <= 30)}
            onClick={async () => {
              const r = await run(() => api('/api/cafe/settings', { method: 'PUT', body: { servicePct: Number(value) } }), { success: 'Сохранено' });
              if (r) {
                setPct(null);
                data.refresh();
              }
            }}
          >
            Сохранить
          </Button>
        )}
      </div>
    </div>
  );
}

/** Столы зала кафе: название, зона, места */
export default function TablesTab() {
  const { can } = useAuth();
  const data = usePolling(() => api<CafeTable[]>('/api/cafe/tables?all=1'), 0);
  const [edit, setEdit] = useState<CafeTable | 'new' | null>(null);
  const all = data.data ?? [];
  const zones = [...new Set(all.map((t) => t.zone).filter(Boolean))];
  const manage = can('tables.manage');
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-heading text-[15px] font-bold">Столы зала</div>
          <div className="text-[13px] text-muted-foreground">{all.filter((t) => t.isActive).length} в работе</div>
        </div>
        {manage && (
          <Button tone="primary" icon="plus" className="flex-none max-[600px]:w-full" onClick={() => setEdit('new')}>
            Добавить стол
          </Button>
        )}
      </div>
      {data.loading && !data.data ? (
        <Skeleton lines={4} />
      ) : all.length === 0 ? (
        <EmptyState icon="grid" title="Столов пока нет" text="Добавьте столы — официанты будут открывать на них заказы." />
      ) : (
        <div className={cardList}>
          {all.map((t) => (
            <button key={t.id} type="button" {...cardItem({ button: true })} onClick={() => manage && setEdit(t)} disabled={!manage}>
              <div className={itemMain}>
                <div className={itemTitle}>{t.name}</div>
                <div className={itemSub}>
                  {t.zone ? `${t.zone} · ` : ''}
                  {t.seats} мест
                </div>
              </div>
              <div className={itemSide}>{!t.isActive && <Badge tone="danger">выключен</Badge>}</div>
            </button>
          ))}
        </div>
      )}
      <ServiceCard />
      {edit && <TableSheet t={edit === 'new' ? null : edit} zones={zones} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
    </div>
  );
}
