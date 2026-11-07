import { useEffect, useState } from 'react';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { formatUZS, kgText, lineAmount } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { cn } from '@/lib/utils';
import { Button, Field, Sheet, SheetActions, cartLine, fieldMsg, itemSub, itemTitle, lineStack, qtyBox, radioText, useAction, useConfirm, useFormError } from '../../../shared/ui/index';
import { RadioCard, RadioGroup } from '@/components/ui/radio-group';
import type { Station } from '../../../shared/types';
import PaymentPicker, { buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '../../../shared/PaymentPicker';
import { canAdd, useBarCart, type CartItem } from '../../../shared/barCart';
import WeightSheet from '../../bar/ui/WeightSheet';

/**
 * Оформление продажи из общей корзины. По умолчанию — «в общую кассу» наличными: обычная продажа
 * в одно нажатие «Продать». Можно сменить оплату или отправить на занятый стол (оплата при закрытии).
 */
export default function CheckoutSheet({ stations, onClose, onDone }: { stations: Station[]; onClose: () => void; onDone: () => void }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const form = useFormError();
  const cart = useBarCart();
  const [dest, setDest] = useState<'kassa' | number>('kassa');
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const { lines, total } = cart;
  const [weigh, setWeigh] = useState<CartItem | null>(null);
  // Убрали последнюю позицию — окно больше не нужно
  useEffect(() => {
    if (!lines.length && !pending) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length]);
  const busy = stations.filter((s) => s.activeSession);
  const payErr = dest === 'kassa' ? choiceError(choice, total, can('debts.manage')) : null;

  async function submit() {
    form.clear();
    const items = lines.map((l) => ({ productId: l.id, qty: l.qty }));
    const body =
      dest === 'kassa'
        ? { items, settlement: buildFixedSettlement(choice, total) }
        : { items, sessionId: busy.find((s) => s.id === dest)?.activeSession?.id };
    const station = typeof dest === 'number' ? busy.find((s) => s.id === dest) : null;
    const r = await run(() => api('/api/sales', { method: 'POST', body }), {
      success: station ? `Добавлено на ${station.name}` : `Продажа ${formatUZS(total)} записана`,
      onError: form.handle,
    });
    if (r) {
      cart.clear();
      onDone();
    }
  }

  return (
    <Sheet
      title={`Продажа · ${formatUZS(total)}`}
      onClose={onClose}
      locked={pending}
      footer={
        <SheetActions
          onCancel={onClose}
          primaryText={dest === 'kassa' ? `Продать · ${formatUZS(total)}` : `На стол · ${formatUZS(total)}`}
          tone="success"
          onPrimary={submit}
          loading={pending}
          disabled={lines.length === 0 || !!payErr}
        />
      }
    >
      <div className={lineStack}>
        {lines.map((l) => (
          <div className={cartLine} key={l.id}>
            <div className="min-w-0 flex-1">
              <div className={itemTitle}>{l.name}</div>
              <div className={itemSub}>
                {l.byWeight
                  ? `${formatUZS(l.price)}/кг × ${kgText(l.qty)} кг = ${formatUZS(lineAmount(l.price, l.qty, true))}`
                  : `${formatUZS(l.price)} × ${l.qty} = ${formatUZS(l.price * l.qty)}`}
              </div>
            </div>
            {l.byWeight ? (
              <div className="flex shrink-0 items-center gap-1">
                <Button tone="secondary" size="sm" onClick={() => setWeigh(l)}>
                  {kgText(l.qty)} кг
                </Button>
                <Button tone="ghost" size="sm" icon="close" aria-label={`Убрать: ${l.name}`} onClick={() => cart.set(l, 0)} />
              </div>
            ) : (
            <div className={qtyBox}>
              <button type="button" onClick={() => cart.add(l, -1)} aria-label={`Меньше: ${l.name}`}>
                <Icon name="minus" size={20} />
              </button>
              <b>{l.qty}</b>
              <button type="button" onClick={() => cart.add(l, 1)} aria-label={`Больше: ${l.name}`} disabled={!canAdd(l, l.qty)}>
                <Icon name="plus" size={20} />
              </button>
            </div>
            )}
          </div>
        ))}
        {weigh && (
          <WeightSheet
            product={weigh}
            current={weigh.qty}
            onClose={() => setWeigh(null)}
            onDone={(g) => {
              cart.set(weigh, g);
              setWeigh(null);
            }}
          />
        )}
        <Button
          tone="ghost"
          size="sm"
          icon="trash"
          className="self-start"
          onClick={async () => {
            if (!(await confirm({ title: 'Очистить корзину?', confirmText: 'Очистить', danger: true })).ok) return;
            cart.clear();
            onClose();
          }}
        >
          Очистить корзину
        </Button>
      </div>

      <Field label="Куда">
        <RadioGroup value={String(dest)} onValueChange={(v) => setDest(v === 'kassa' ? 'kassa' : Number(v))}>
          <RadioCard value="kassa">
            <Icon name="cash" size={20} />
            <span className={cn('min-w-0 flex-1', radioText)}>В общую кассу<small>оплата сейчас</small></span>
          </RadioCard>
          {busy.map((s) => (
            <RadioCard key={s.id} value={String(s.id)}>
              <Icon name="grid" size={20} />
              <span className={cn('min-w-0 flex-1', radioText)}>На стол «{s.name}»<small>оплата при закрытии</small></span>
            </RadioCard>
          ))}
          {busy.length === 0 && <div className="text-muted-foreground" style={{ fontSize: 13 }}>Занятых столов нет — только в общую кассу.</div>}
        </RadioGroup>
      </Field>

      {dest === 'kassa' && <PaymentPicker total={total} value={choice} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />}
      {payErr && <div className={fieldMsg}>{payErr}</div>}
    </Sheet>
  );
}
