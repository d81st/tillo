import { useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatTime, formatUZS } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Badge, Button, IconButton, Menu, Sheet, SheetActions, type MenuItem, useAction, useConfirm } from '../../../shared/ui';
import type { CafeItem, CafeItemStatus, CafeOrder, CafeTable } from '../cafe.types';
import type { Product } from '../../../core/catalog';
import { barApi, ProductBrowser } from '../../../core/bar';
import OrderPaySheet from './OrderPaySheet';
import { DishOptionsPicker } from './DishOptions';
import { useNavigate } from 'react-router-dom';
import { NativeSelect } from '@/components/ui/native-select';
import * as cafeApi from '../cafe.api';

export const ITEM_STATUS: Record<CafeItemStatus, { label: string; tone: 'info' | 'success' | 'warning' | 'danger' | 'accent' | undefined }> = {
  new: { label: 'не отправлено', tone: 'warning' },
  sent: { label: 'на кухне', tone: 'info' },
  cooking: { label: 'готовится', tone: 'accent' },
  ready: { label: 'готово', tone: 'success' },
  served: { label: 'подано', tone: undefined },
  cancelled: { label: 'отменено', tone: 'danger' },
};

/**
 * Заказ стола (или с собой): блюда со статусами, «На кухню», «Подано», счёт.
 * Новые позиции официант меняет свободно; ушедшие на кухню — отменяет кассир с причиной.
 */
/** Обслуживание: процент от суммы, до 100 сум — та же формула, что на сервере */
export function serviceFor(base: number, pct: number): number {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

export default function OrderSheet({
  initial,
  tables,
  servicePct = 0,
  onClose,
  onChanged,
}: {
  initial: CafeOrder;
  tables: CafeTable[];
  /** Обслуживание (%) — к счёту за столом */
  servicePct?: number;
  onClose: () => void;
  onChanged: () => void;
}) {
  const navigate = useNavigate();
  const { can } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [o, setO] = useState(initial);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState(false);
  const [moving, setMoving] = useState(false);
  const waiter = can('orders.manage');
  const cashier = can('orders.pay') || can('session.void');
  const open = o.status === 'open';

  const call = async (path: string, body: unknown = {}, success?: string, method = 'POST') => {
    const r = await run(() => cafeApi.orderRequest<CafeOrder>(path, method, body), { success });
    if (r) {
      setO(r);
      onChanged();
    }
    return r;
  };

  const items = o.items.filter((i) => i.status !== 'cancelled');
  const cancelled = o.items.filter((i) => i.status === 'cancelled');

  const itemActions = (i: CafeItem): MenuItem[] => {
    const out: MenuItem[] = [];
    if (i.status === 'new' && waiter) {
      out.push({
        label: i.note ? 'Изменить комментарий' : 'Комментарий для кухни',
        icon: 'edit',
        onClick: async () => {
          const c = await confirm({ title: i.name, confirmText: 'Сохранить', reason: { label: 'Комментарий', placeholder: 'без лука, острое…', initial: i.note } });
          if (c.ok) await call(`/items/${i.id}`, { note: c.reason ?? '' }, undefined, 'PUT');
        },
      });
    }
    // Напиток или блюдо без кухни — сразу «подано»
    if (waiter && ['new', 'sent', 'cooking'].includes(i.status)) {
      out.push({ label: 'Подано (без кухни)', icon: 'check', onClick: () => void call(`/items/${i.id}/status`, { status: 'served' }, 'Подано') });
    }
    if (i.status !== 'served' && (i.status === 'new' ? waiter : cashier)) {
      out.push({
        label: 'Отменить',
        icon: 'trash',
        danger: true,
        onClick: async () => {
          if (i.status === 'new') return void call(`/items/${i.id}/cancel`, {});
          const c = await confirm({ title: `Отменить «${i.name}»?`, message: 'Блюдо уже на кухне — укажите причину.', confirmText: 'Отменить', danger: true, reason: { label: 'Причина', required: true } });
          if (c.ok) await call(`/items/${i.id}/cancel`, { reason: c.reason }, 'Позиция отменена');
        },
      });
    }
    return out;
  };

  const menu: MenuItem[] = [];
  if (items.length > 0) menu.push({ label: o.status === 'paid' ? 'Чек' : 'Пречек (счёт гостю)', icon: 'printer', onClick: () => navigate(`/print/order/${o.id}`) });
  if (open && waiter) menu.push({ label: 'Пересадить', icon: 'move', onClick: () => setMoving(true) });
  if (open && (waiter || cashier)) {
    menu.push({
      label: 'Отменить заказ',
      icon: 'trash',
      danger: true,
      onClick: async () => {
        const kitchen = o.items.some((i) => !['new', 'cancelled'].includes(i.status));
        const c = await confirm({
          title: 'Отменить заказ?',
          message: kitchen ? 'В заказе есть блюда с кухни — укажите причину.' : 'Стол освободится.',
          confirmText: 'Отменить заказ',
          danger: true,
          reason: kitchen ? { label: 'Причина', required: true } : undefined,
        });
        if (!c.ok) return;
        const r = await call(`/orders/${o.id}/cancel`, { reason: c.reason ?? '' }, 'Заказ отменён');
        if (r) onClose();
      },
    });
  }

  let footer = <SheetActions onCancel={onClose} cancelText="Закрыть" />;
  if (open && o.newCount > 0 && waiter) {
    footer = <SheetActions onCancel={onClose} cancelText="Закрыть" primaryText={`На кухню · ${o.newCount}`} primaryIcon="send" loading={pending} onPrimary={() => call(`/orders/${o.id}/send`, {}, 'Отправлено на кухню')} />;
  } else if (open && items.length > 0 && can('orders.pay')) {
    footer = <SheetActions onCancel={onClose} cancelText="Закрыть" primaryText={`Счёт · ${formatUZS(o.total + (o.tableId ? serviceFor(o.total, servicePct) : 0))}`} primaryIcon="cash" tone="success" onPrimary={() => setPaying(true)} />;
  }

  return (
    <>
      <Sheet
        title={
          <>
            <span className="truncate">{o.tableName ?? (o.label || 'С собой')}</span>
            {o.status !== 'open' && <Badge tone={o.status === 'paid' ? 'success' : 'danger'}>{o.status === 'paid' ? 'оплачен' : 'отменён'}</Badge>}
            {menu.length > 0 && (
              <span style={{ marginLeft: 'auto' }}>
                <Menu items={menu} label="Действия с заказом" />
              </span>
            )}
          </>
        }
        onClose={onClose}
        locked={pending}
        wide
        footer={footer}
      >
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[14px] text-muted-foreground">
          <span>открыт в {formatTime(o.openedAt)}</span>
          {o.waiterName && <span>официант: <b className="text-foreground">{o.waiterName}</b></span>}
          {o.guests > 0 && <span>гостей: {o.guests}</span>}
        </div>

        {items.length === 0 ? (
          <div className="rounded-md border border-dashed border-border p-4 text-center text-muted-foreground">Заказ пустой — добавьте блюда из меню.</div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {items.map((i) => {
              const acts = open ? itemActions(i) : [];
              return (
                <div key={i.id} className="flex min-h-[52px] items-center gap-2 rounded-md border border-border px-2.5 py-1.5">
                  <div className="min-w-0 flex-1">
                    <b className="block leading-[1.25] [overflow-wrap:anywhere]">{i.name}</b>
                    {i.options.length > 0 && <div className="text-[12.5px] text-muted-foreground">{i.options.map((x) => x.name).join(', ')}</div>}
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-muted-foreground">
                      <Badge tone={ITEM_STATUS[i.status].tone}>{ITEM_STATUS[i.status].label}</Badge>
                      <span className="tabular-nums">
                        {i.qty > 1 ? `${formatUZS(i.price)} × ${i.qty} = ` : ''}
                        <b className="text-foreground">{formatUZS(i.price * i.qty)}</b>
                      </span>
                      {i.note && <span className="font-semibold text-money-debt">{i.note}</span>}
                    </div>
                  </div>
                  {open && i.status === 'new' && waiter && (
                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton icon="minus" label={`Меньше «${i.name}»`} onClick={() => (i.qty > 1 ? call(`/items/${i.id}`, { qty: i.qty - 1 }, undefined, 'PUT') : call(`/items/${i.id}/cancel`, {}))} />
                      <b className="w-6 text-center tabular-nums">{i.qty}</b>
                      <IconButton icon="plus" label={`Больше «${i.name}»`} onClick={() => call(`/items/${i.id}`, { qty: Math.min(99, i.qty + 1) }, undefined, 'PUT')} />
                    </div>
                  )}
                  {open && waiter && i.status === 'ready' && (
                    <Button tone="success" size="sm" icon="check" onClick={() => call(`/items/${i.id}/status`, { status: 'served' }, 'Подано')}>
                      Подано
                    </Button>
                  )}
                  {acts.length > 0 && <Menu items={acts} label={i.name} />}
                </div>
              );
            })}
          </div>
        )}
        {cancelled.length > 0 && (
          <div className="text-[12.5px] text-muted-foreground">
            Отменено: {cancelled.map((i) => `${i.name} × ${i.qty}${i.cancelReason ? ` (${i.cancelReason})` : ''}`).join(', ')}
          </div>
        )}

        {open && o.tableId && servicePct > 0 && o.total > 0 && (
          <div className="flex justify-between text-[14px] text-muted-foreground">
            <span>Обслуживание {servicePct}%</span>
            <span className="tabular-nums">{formatUZS(serviceFor(o.total, servicePct))}</span>
          </div>
        )}
        {open && (
          <div className="flex items-center justify-between gap-2">
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="text-[13px] text-muted-foreground">Итого</span>
              <b className="text-[18px] whitespace-nowrap tabular-nums">{formatUZS(o.total + (o.tableId ? serviceFor(o.total, servicePct) : 0))}</b>
            </span>
            {waiter && (
              <Button tone="secondary" icon="plus" className="shrink-0" onClick={() => setAdding(true)}>
                Добавить блюда
              </Button>
            )}
          </div>
        )}
      </Sheet>

      {adding && (
        <MenuPicker
          onClose={() => setAdding(false)}
          onPick={async (p, extra) => {
            return !!(await call(`/orders/${o.id}/items`, { productId: p.id, qty: extra?.qty ?? 1, options: extra?.options ?? [], note: extra?.note ?? '' }));
          }}
          counts={Object.fromEntries(items.filter((i) => i.status === 'new').map((i) => [i.productId, i.qty]))}
        />
      )}
      {paying && (
        <OrderPaySheet
          order={o}
          servicePct={o.tableId ? servicePct : 0}
          onClose={() => setPaying(false)}
          onDone={() => {
            setPaying(false);
            onChanged();
            onClose();
          }}
        />
      )}
      {moving && (
        <MoveSheet
          order={o}
          tables={tables}
          onClose={() => setMoving(false)}
          onMove={async (tableId) => {
            const r = await call(`/orders/${o.id}/move`, { tableId }, 'Пересадили');
            if (r) setMoving(false);
          }}
        />
      )}
    </>
  );
}

/** Меню: нажатие на блюдо добавляет одну порцию в заказ (новые позиции — до отправки на кухню) */
function MenuPicker({
  onClose,
  onPick,
  counts,
}: {
  onClose: () => void;
  onPick: (p: Product, extra?: { options: number[]; qty: number; note: string }) => Promise<boolean>;
  counts: Record<number, number>;
}) {
  const menu = usePolling(() => barApi.listProducts<Product[]>(), 0);
  // Заказ считает порции; товар на вес пробивают через кассу
  const list = (menu.data ?? []).filter((p) => p.isActive && p.forSale !== false && !p.byWeight);
  // Блюдо с вариантами (размер, мясо, добавки) — сначала выбор
  const [choosing, setChoosing] = useState<Product | null>(null);
  if (choosing) return <DishOptionsPicker product={choosing} onClose={() => setChoosing(null)} onAdd={(v) => onPick(choosing, v)} />;
  return (
    <Sheet title="Меню" onClose={onClose} wide footer={<SheetActions onCancel={onClose} cancelText="Готово" />}>
      {menu.loading && !menu.data ? (
        <div className="text-muted-foreground">Загрузка меню…</div>
      ) : list.length === 0 ? (
        <div className="text-muted-foreground">Меню пустое — добавьте блюда в разделе «Меню».</div>
      ) : (
        <ProductBrowser products={list} cart={counts} onPick={(p) => (p.options?.length ? setChoosing(p) : void onPick(p))} />
      )}
      <div className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
        <Icon name="info" size={16} /> Комментарий для кухни («без лука») — в меню «⋯» у позиции заказа.
      </div>
    </Sheet>
  );
}

function MoveSheet({ order, tables, onClose, onMove }: { order: CafeOrder; tables: CafeTable[]; onClose: () => void; onMove: (tableId: number | null) => Promise<void> }) {
  const [to, setTo] = useState<string>('');
  return (
    <Sheet title="Пересадить гостей" onClose={onClose} footer={<SheetActions onCancel={onClose} primaryText="Пересадить" disabled={!to} onPrimary={() => onMove(to === 'takeaway' ? null : Number(to))} />}>
      <NativeSelect value={to} onChange={(e) => setTo(e.target.value)} aria-label="Новый стол">
        <option value="">Выберите стол</option>
        {tables.filter((t) => t.id !== order.tableId).map((t) => (
          <option key={t.id} value={t.id}>
            {t.name}
            {t.zone ? ` · ${t.zone}` : ''}
          </option>
        ))}
        <option value="takeaway">С собой</option>
      </NativeSelect>
    </Sheet>
  );
}
