import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatQty, formatUZS, todayISO } from '../../../shared/format';
import { Button, Field, MoneyInput, NumberStepper, Sheet, SheetActions, useAction } from '../../../shared/ui';
import type { Product } from '../../catalog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import * as barApi from '../bar.api';

interface Batch {
  id: number;
  name: string;
  qty: number;
  byWeight: boolean;
  expiresOn: string;
  location: string;
}
interface OrderLine {
  productId: number;
  name: string;
  qty: number;
  unitCost: number;
  expiresOn: string | null;
}
interface SupplierOrder {
  id: number;
  supplierName: string;
  status: string;
  items: OrderLine[];
}

function printLabels(rows: Array<{ name: string; price: number; barcode: string; copies: number }>) {
  const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  const cards = rows
    .flatMap((r) => Array.from({ length: r.copies }, () => r))
    .map(
      (r) => `<div class="label"><div class="name">${esc(r.name)}</div><div class="price">${esc(formatUZS(r.price))}</div>${r.barcode ? `<div class="code">${esc(r.barcode)}</div>` : ''}</div>`,
    )
    .join('');
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Ценники</title>
<style>
  body{font-family:system-ui,sans-serif;margin:8px;color:#111}
  .label{display:inline-block;width:58mm;height:38mm;border:1px dashed #bbb;margin:2mm;padding:3mm;box-sizing:border-box;vertical-align:top;page-break-inside:avoid}
  .name{font-size:14px;font-weight:700;line-height:1.2}
  .price{font-size:22px;font-weight:800;margin-top:6px}
  .code{font-family:ui-monospace,monospace;font-size:12px;letter-spacing:.08em;margin-top:6px}
</style>${cards}`);
  w.document.close();
  w.focus();
  w.print();
}

function LabelsSheet({ onClose }: { onClose: () => void }) {
  const products = usePolling(() => barApi.listProducts<Product[]>(), 0);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<number[]>([]);
  const [copies, setCopies] = useState('1');
  const list = (products.data ?? []).filter((p) => p.isActive && p.forSale !== false && p.name.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (id: number) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  return (
    <Sheet
      title="Ценники"
      onClose={onClose}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText="Печать"
          primaryIcon="printer"
          disabled={!picked.length}
          onPrimary={() => {
            const n = Math.min(20, Math.max(1, Number(copies) || 1));
            const rows = (products.data ?? []).filter((p) => picked.includes(p.id)).map((p) => ({ name: p.name, price: p.price, barcode: p.barcode, copies: n }));
            printLabels(rows);
          }}
        />
      }
    >
      <div className="flex flex-col gap-2">
        <Field label="Сколько ценников на товар">
          <NumberStepper value={copies} onChange={setCopies} min={1} max={20} label="Число ценников" />
        </Field>
        <Field label="Товары">
          <Input value={q} placeholder="Название" onChange={(e) => setQ(e.target.value)} />
        </Field>
        {list.slice(0, 30).map((p) => (
          <label key={p.id} className="flex items-center gap-2 text-[14px]">
            <input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <b className="tabular-nums">{formatUZS(p.price)}</b>
          </label>
        ))}
      </div>
    </Sheet>
  );
}

function OrdersSheet({ onClose }: { onClose: () => void }) {
  const { user } = useAuth();
  const { run, pending } = useAction();
  const orders = usePolling(() => barApi.listSupplierOrders<SupplierOrder[]>(), 0);
  const suppliers = usePolling(() => barApi.listSuppliers<{ suppliers: Array<{ id: number; name: string; isActive: boolean }> }>(), 0);
  const products = usePolling(() => barApi.listProducts<Product[]>(), 0);
  const [supplierId, setSupplierId] = useState('');
  const [productId, setProductId] = useState('');
  const [qty, setQty] = useState('1');
  const [cost, setCost] = useState<number | null>(null);
  const [expires, setExpires] = useState('');
  const [lines, setLines] = useState<Array<{ productId: number; name: string; qty: number; unitCost: number; expiresOn: string | null }>>([]);
  const active = (products.data ?? []).filter((p) => p.isActive);
  const handsOff = user?.role === 'owner';

  function addLine() {
    const p = active.find((x) => x.id === Number(productId));
    if (!p || !qty || cost === null) return;
    setLines((cur) => [...cur, { productId: p.id, name: p.name, qty: Number(qty) || 1, unitCost: cost, expiresOn: expires || null }]);
    setQty('1');
    setExpires('');
  }
  async function save() {
    const r = await run(
      () => barApi.createSupplierOrder({ supplierId: Number(supplierId), items: lines.map(({ productId: id, qty: q, unitCost, expiresOn }) => ({ productId: id, qty: q, unitCost, expiresOn })) }),
      { success: 'Заказ поставщику записан' },
    );
    if (r) {
      setLines([]);
      orders.refresh();
    }
  }

  return (
    <Sheet title="Заказ поставщику" onClose={onClose} wide>
      <div className="flex flex-col gap-3">
        {(orders.data ?? []).filter((o) => o.status === 'ordered').map((o) => (
          <div key={o.id} className="rounded-md border border-border p-2.5 text-[14px]">
            <b>{o.supplierName}</b>
            <div className="text-muted-foreground">{o.items.map((i) => `${i.name} × ${i.qty}${i.expiresOn ? ` до ${i.expiresOn}` : ''}`).join(', ')}</div>
            <div className="mt-2 flex gap-2">
              {!handsOff && (
                <Button size="sm" tone="primary" disabled={pending} onClick={() => run(() => barApi.receiveSupplierOrder(o.id, { paidMethod: null }), { success: 'Товар принят на склад' }).then(() => orders.refresh())}>
                  Принять
                </Button>
              )}
              <Button size="sm" tone="ghost" disabled={pending} onClick={() => run(() => barApi.cancelSupplierOrder(o.id), { success: 'Заказ отменён' }).then(() => orders.refresh())}>
                Отменить
              </Button>
            </div>
          </div>
        ))}
        <Field label="Поставщик">
          <NativeSelect value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            <option value="">Выберите</option>
            {(suppliers.data?.suppliers ?? []).filter((s) => s.isActive).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Товар">
          <NativeSelect value={productId} onChange={(e) => {
            setProductId(e.target.value);
            const p = active.find((x) => x.id === Number(e.target.value));
            if (p) setCost(p.costPrice || null);
          }}>
            <option value="">Выберите</option>
            {active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Количество"><NumberStepper value={qty} onChange={setQty} min={1} label="Количество в заказе" /></Field>
          <Field label="Закуп, сум"><MoneyInput value={cost} onChange={setCost} /></Field>
        </div>
        <Field label="Срок годности" hint="Пусто — без срока"><Input type="date" value={expires} onChange={(e) => setExpires(e.target.value)} /></Field>
        <Button tone="secondary" disabled={!productId || cost === null} onClick={addLine}>В заказ</Button>
        {lines.map((l, i) => (
          <div key={`${l.productId}-${i}`} className="text-[14px]">{l.name} × {l.qty} · {formatUZS(l.unitCost)}{l.expiresOn ? ` · до ${l.expiresOn}` : ''}</div>
        ))}
        <Button tone="primary" disabled={pending || !supplierId || !lines.length} onClick={save}>Заказать</Button>
      </div>
    </Sheet>
  );
}

function ExpirySheet({ onClose }: { onClose: () => void }) {
  const batches = usePolling(() => barApi.listBatches<Batch[]>(60), 0);
  const today = todayISO();
  return (
    <Sheet title="Сроки годности" onClose={onClose}>
      <div className="flex flex-col gap-2">
        {(batches.data ?? []).length === 0 && <div className="text-[14px] text-muted-foreground">В ближайшие 60 дней ничего не кончается.</div>}
        {(batches.data ?? []).map((b) => (
          <div key={b.id} className="flex items-baseline justify-between gap-2 text-[14px]">
            <span>{b.name} · {formatQty(b.qty, { byWeight: b.byWeight })}</span>
            <b className={b.expiresOn < today ? 'text-money-out' : ''}>{b.expiresOn < today ? `просрочен ${b.expiresOn}` : b.expiresOn}</b>
          </div>
        ))}
      </div>
    </Sheet>
  );
}

/** Ценники, заказ поставщику и сроки. На кассе магазина и в разделе заказов. */
export default function ShopTools() {
  const { can } = useAuth();
  const [open, setOpen] = useState<null | 'labels' | 'order' | 'expiry'>(null);
  const manage = can('bar.manage');
  const see = manage || can('bar.sell') || can('reports.view');
  if (!see) return null;
  return (
    <>
      {manage && <Button tone="secondary" size="sm" icon="printer" onClick={() => setOpen('labels')}>Ценники</Button>}
      {manage && <Button tone="secondary" size="sm" icon="truck" onClick={() => setOpen('order')}>Заказ поставщику</Button>}
      <Button tone="secondary" size="sm" icon="clock" onClick={() => setOpen('expiry')}>Сроки</Button>
      {open === 'labels' && <LabelsSheet onClose={() => setOpen(null)} />}
      {open === 'order' && <OrdersSheet onClose={() => setOpen(null)} />}
      {open === 'expiry' && <ExpirySheet onClose={() => setOpen(null)} />}
    </>
  );
}
