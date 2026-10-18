import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { formatUZS } from '../shared/format';
import { Icon } from '../shared/icons';
import { cn } from '@/lib/utils';
import { Field, Sheet, SheetActions, cartLine, fieldMsg, itemSub, itemTitle, lineStack, qtyBox, radioCard, radioDot, radioList, radioText, useAction, useFormError } from '../shared/ui';
import type { Product, Station } from '../shared/types';
import PaymentPicker, { buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from './PaymentPicker';
import { addToCart, cartLines, cartTotal, type Cart } from './ProductBrowser';

/** Оформление продажи: обязательный выбор «в общую кассу» (с оплатой) или «на стол N» (оплата при закрытии) */
export default function CheckoutSheet({
  cart,
  products,
  stations,
  onCart,
  onClose,
  onDone,
}: {
  cart: Cart;
  products: Product[];
  stations: Station[];
  onCart: (c: Cart) => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const form = useFormError();
  const [dest, setDest] = useState<'kassa' | number | null>(null);
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const lines = cartLines(cart, products);
  const total = cartTotal(cart, products);
  const busy = stations.filter((s) => s.activeSession);
  const payErr = dest === 'kassa' ? choiceError(choice, total, can('debts.manage')) : null;

  async function submit() {
    form.clear();
    const items = lines.map((l) => ({ productId: l.product.id, qty: l.qty }));
    const body =
      dest === 'kassa'
        ? { items, settlement: buildFixedSettlement(choice, total) }
        : { items, sessionId: busy.find((s) => s.id === dest)?.activeSession?.id };
    const station = typeof dest === 'number' ? busy.find((s) => s.id === dest) : null;
    const r = await run(() => api('/api/sales', { method: 'POST', body }), {
      success: station ? `Добавлено на ${station.name}` : `Продажа ${formatUZS(total)} записана`,
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet
      title={`Продажа · ${formatUZS(total)}`}
      onClose={onClose}
      locked={pending}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={dest === null ? 'Выберите, куда' : dest === 'kassa' ? `Продать · ${formatUZS(total)}` : 'Добавить на стол'}
          tone="success"
          onPrimary={submit}
          loading={pending}
          disabled={dest === null || lines.length === 0 || !!payErr}
        />
      }
    >
      <div className={lineStack}>
        {lines.map((l) => (
          <div className={cartLine} key={l.product.id}>
            <div className="min-w-0 flex-1">
              <div className={itemTitle}>{l.product.name}</div>
              <div className={itemSub}>{formatUZS(l.product.price)} × {l.qty} = {formatUZS(l.product.price * l.qty)}</div>
            </div>
            <div className={qtyBox}>
              <button type="button" onClick={() => onCart(addToCart(cart, l.product, -1))} aria-label="Меньше">
                <Icon name="minus" size={20} />
              </button>
              <b>{l.qty}</b>
              <button type="button" onClick={() => onCart(addToCart(cart, l.product, 1))} aria-label="Больше" disabled={l.product.trackStock && l.qty >= l.product.stockQty}>
                <Icon name="plus" size={20} />
              </button>
            </div>
          </div>
        ))}
      </div>

      <Field label="Куда *">
        <div className={radioList}>
          <button type="button" className={radioCard(dest === 'kassa')} onClick={() => setDest('kassa')}>
            <span className={radioDot(dest === 'kassa')} />
            <Icon name="cash" size={20} />
            <span className={cn('min-w-0 flex-1', radioText)}>В общую кассу<small>оплата сейчас</small></span>
          </button>
          {busy.map((s) => (
            <button key={s.id} type="button" className={radioCard(dest === s.id)} onClick={() => setDest(s.id)}>
              <span className={radioDot(dest === s.id)} />
              <Icon name="grid" size={20} />
              <span className={cn('min-w-0 flex-1', radioText)}>На стол «{s.name}»<small>оплата при закрытии</small></span>
            </button>
          ))}
          {busy.length === 0 && <div className="text-muted-foreground" style={{ fontSize: 13 }}>Занятых столов нет — только в общую кассу.</div>}
        </div>
      </Field>

      {dest === 'kassa' && <PaymentPicker total={total} value={choice} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />}
      {payErr && <div className={fieldMsg}>{payErr}</div>}
    </Sheet>
  );
}
