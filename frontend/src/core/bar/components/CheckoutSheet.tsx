import { useEffect, useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { screens } from '../../../shared/screens';
import { formatUZS, kgText, lineAmount } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { cn } from '@/lib/utils';
import { Button, Field, Sheet, SheetActions, cartLine, fieldMsg, itemSub, itemTitle, lineStack, qtyBox, radioText, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { RadioCard, RadioGroup } from '@/components/ui/radio-group';
import { PaymentPicker, buildFixedSettlement, choiceError, initialChoice, type PaymentChoice } from '../../payments';
import { canAdd, type CartItem, useBarCart } from '../bar.cart';
import WeightSheet from './WeightSheet';
import * as barApi from '../bar.api';
import { LoyaltyBlock, loyaltyBody, type LoyaltyChoice } from '../../loyalty';

/**
 * Оформление продажи из общей корзины. По умолчанию — «в общую кассу» наличными: обычная продажа
 * в одно нажатие «Продать». Можно сменить оплату или отправить на держателя из модуля — занятый стол (оплата при закрытии).
 */
export default function CheckoutSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { can, hasModule } = useAuth();
  // Держатели продажи из модулей (занятые столы клуба) — на момент открытия окна
  const holderTypes = screens().flatMap((x) => x.saleHolders ?? []).filter((h) => !h.module || hasModule(h.module));
  const held = usePolling(() => Promise.all(holderTypes.map(async (h) => ({ h, rows: await h.list() }))), 0);
  const holders = (held.data ?? []).flatMap(({ h, rows }) => rows.map((x) => ({ ...x, key: `${h.type}:${x.id}`, type: h.type, icon: h.icon, action: h.action })));
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const form = useFormError();
  const cart = useBarCart();
  const [dest, setDest] = useState<string>('kassa');
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const { lines, total } = cart;
  const [weigh, setWeigh] = useState<CartItem | null>(null);
  // Бонусы покупателя: списание — часть чека баллами (только при оплате сейчас)
  const [loyalty, setLoyalty] = useState<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const redeem = dest === 'kassa' ? Math.min(loyalty.redeem, total) : 0;
  const payTotal = total - redeem;
  // Убрали последнюю позицию — окно больше не нужно
  useEffect(() => {
    if (!lines.length && !pending) onClose();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines.length]);
  const holder = holders.find((x) => x.key === dest) ?? null;
  const payErr = dest === 'kassa' && payTotal > 0 ? choiceError(choice, payTotal, can('debts.manage')) : null;

  async function submit() {
    form.clear();
    const items = lines.map((l) => ({ productId: l.id, qty: l.qty }));
    const body =
      dest === 'kassa'
        ? { items, settlement: payTotal > 0 ? buildFixedSettlement(choice, payTotal) : { payments: [] }, loyalty: loyaltyBody(loyalty.customerId ? { customerId: loyalty.customerId, redeem } : null) }
        : { items, ref: { type: holder?.type, id: holder?.id } };
    const r = await run(() => barApi.createSale(body), {
      success: holder ? holder.done : `Продажа ${formatUZS(payTotal)} записана${redeem ? `, баллами ${formatUZS(redeem)}` : ''}`,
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
          primaryText={dest === 'kassa' ? `Продать · ${formatUZS(payTotal)}` : `${holder?.action ?? 'Отправить'} · ${formatUZS(total)}`}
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
        <RadioGroup value={dest} onValueChange={setDest}>
          <RadioCard value="kassa">
            <Icon name="cash" size={20} />
            <span className={cn('min-w-0 flex-1', radioText)}>В общую кассу<small>оплата сейчас</small></span>
          </RadioCard>
          {holders.map((x) => (
            <RadioCard key={x.key} value={x.key}>
              <Icon name={x.icon} size={20} />
              <span className={cn('min-w-0 flex-1', radioText)}>{x.label}<small>{x.sub}</small></span>
            </RadioCard>
          ))}
          {(held.data ?? []).filter((x) => x.rows.length === 0).map(({ h }) => (
            <div key={h.type} className="text-muted-foreground" style={{ fontSize: 13 }}>{h.empty}</div>
          ))}
        </RadioGroup>
      </Field>

      {dest === 'kassa' && <LoyaltyBlock customerId={null} base={total} paidMoney={payTotal} value={loyalty} onChange={setLoyalty} />}
      {dest === 'kassa' && redeem > 0 && <div className="text-[14px]">Баллами: <b className="text-money-in">−{formatUZS(redeem)}</b> · деньгами {formatUZS(payTotal)}</div>}
      {dest === 'kassa' && payTotal > 0 && <PaymentPicker total={payTotal} value={choice} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />}
      {payErr && <div className={fieldMsg}>{payErr}</div>}
    </Sheet>
  );
}
