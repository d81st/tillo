import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatUZS, kgText, lineAmount } from '../../../shared/format';
import { screens } from '../../../shared/screens';
import LoyaltyBlock from '../../loyalty/components/LoyaltyBlock.solid';
import { loyaltyBody } from '../../loyalty/loyalty.model';
import type { LoyaltyChoice } from '../../loyalty/loyalty.types';
import PaymentPicker from '../../payments/components/PaymentPicker.solid';
import { buildFixedSettlement, choiceError, debtPart, initialChoice, type PaymentChoice } from '../../payments/payments.choice';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { RadioCard, RadioGroup } from '../../../solid/components/ui/radio-group.solid';
import { Button, Field, Sheet, SheetActions, cartLine, fieldMsg, itemSub, itemTitle, lineStack, qtyBox, radioText, useAction, useConfirm, useFormError } from '../../../solid/shared/ui';
import { canAdd, type CartItem } from '../bar.cart.store';
import type { BarCart } from '../bar.cart.solid';
import WeightSheet from './WeightSheet.solid';
import { rpc } from '@/shared/rpc';

/**
 * Оформление продажи из общей корзины (как CheckoutSheet.tsx). По умолчанию — «в общую кассу» наличными: обычная
 * продажа в одно нажатие «Продать». Можно сменить оплату или отправить на держателя из модуля — занятый стол
 * (оплата при закрытии). Список держателей живой: стол заняли или освободили на другой кассе — пункт появляется
 * или пропадает сам; если выбранный стол освободили, выбор возвращается на «В общую кассу».
 */
export default function CheckoutSheet(props: { cart: BarCart; onClose: () => void; onDone: () => void }) {
  const { can, hasModule } = useAuth();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const form = useFormError();
  const cart = props.cart;
  const holderTypes = () => screens().flatMap((x) => x.saleHolders ?? []).filter((h) => !h.module || hasModule(h.module));
  const held = createLiveQuery({
    source: holderTypes,
    fetch: (types) => Promise.all(types.map(async (h) => ({ type: h.type, rows: await h.list() }))),
    topics: ['sessions', 'stations'],
    key: 'type',
  });
  const holders = createMemo(() =>
    (held.data() ?? []).flatMap(({ type, rows }) => {
      const h = holderTypes().find((x) => x.type === type)!;
      return h ? rows.map((x) => ({ ...x, key: `${type}:${x.id}`, type, icon: h.icon, action: h.action })) : [];
    }),
  );
  const [dest, setDest] = createSignal('kassa');
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const [weigh, setWeigh] = createSignal<CartItem | null>(null);
  // Бонусы покупателя: списание — часть чека баллами (только при оплате сейчас)
  const [loyalty, setLoyalty] = createSignal<LoyaltyChoice>({ customerId: null, redeem: 0 });
  const total = cart.total;
  const redeem = () => (dest() === 'kassa' ? Math.min(loyalty().redeem, total()) : 0);
  const payTotal = () => total() - redeem();
  const holder = () => holders().find((x) => x.key === dest()) ?? null;
  // Выбранный стол освободили на другой кассе — назад в общую кассу
  createEffect(on(holders, () => dest() !== 'kassa' && held.data() && !holder() && setDest('kassa'), { defer: true }));
  // Убрали последнюю позицию (здесь или в другой вкладке) — окно больше не нужно
  createEffect(on(() => cart.lines().length, (n) => !n && !pending() && props.onClose()));
  const payErr = () => (dest() === 'kassa' && payTotal() > 0 ? choiceError(choice(), payTotal(), can('debts.manage')) : null);

  async function submit() {
    form.clear();
    const items = cart.lines().map((l) => ({ productId: l.id, qty: l.qty }));
    const h = holder();
    const body =
      dest() === 'kassa'
        ? {
            items,
            settlement: payTotal() > 0 ? buildFixedSettlement(choice(), payTotal()) : { payments: [] },
            loyalty: loyaltyBody(loyalty().customerId ? { customerId: loyalty().customerId!, redeem: redeem() } : null),
          }
        : { items, ref: { type: h!.type, id: h!.id } };
    const lent = h ? 0 : debtPart(choice(), payTotal());
    const r = await run(() => rpc.sales.create(body), {
      success: h ? h.done : `Продажа ${formatUZS(payTotal())} записана${lent > 0 ? `, в долг — ${formatUZS(lent)}` : ''}${redeem() ? `, баллами ${formatUZS(redeem())}` : ''}`,
      onError: form.handle,
    });
    if (r) {
      cart.clear();
      props.onDone();
    }
  }

  return (
    <Sheet
      title={`Продажа · ${formatUZS(total())}`}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText={dest() === 'kassa' ? `Продать · ${formatUZS(payTotal())}` : `${holder()?.action ?? 'Отправить'} · ${formatUZS(total())}`}
          tone="success"
          onPrimary={submit}
          loading={pending()}
          disabled={cart.lines().length === 0 || !!payErr()}
        />
      }
    >
      <div class={lineStack}>
        <For each={cart.lines()}>
          {(l) => (
            <div class={cartLine}>
              <div class="min-w-0 flex-1">
                <div class={itemTitle}>{l.name}</div>
                <div class={itemSub}>
                  {l.byWeight ? `${formatUZS(l.price)}/кг × ${kgText(l.qty)} кг = ${formatUZS(lineAmount(l.price, l.qty, true))}` : `${formatUZS(l.price)} × ${l.qty} = ${formatUZS(l.price * l.qty)}`}
                </div>
              </div>
              <Show
                when={l.byWeight}
                fallback={
                  <div class={qtyBox}>
                    <button type="button" onClick={() => cart.add(l, -1)} aria-label={`Меньше: ${l.name}`}>
                      <Icon name="minus" size={20} />
                    </button>
                    <b>{l.qty}</b>
                    <button type="button" onClick={() => cart.add(l, 1)} aria-label={`Больше: ${l.name}`} disabled={!canAdd(l, l.qty)}>
                      <Icon name="plus" size={20} />
                    </button>
                  </div>
                }
              >
                <div class="flex shrink-0 items-center gap-1">
                  <Button tone="secondary" size="sm" onClick={() => setWeigh(l)}>
                    {kgText(l.qty)} кг
                  </Button>
                  <Button tone="ghost" size="sm" icon="close" aria-label={`Убрать: ${l.name}`} onClick={() => cart.set(l, 0)} />
                </div>
              </Show>
            </div>
          )}
        </For>
        <Show when={weigh()}>
          {(w) => (
            <WeightSheet
              product={w()}
              current={w().qty}
              onClose={() => setWeigh(null)}
              onDone={(g) => {
                cart.set(w(), g);
                setWeigh(null);
              }}
            />
          )}
        </Show>
        <Button
          tone="ghost"
          size="sm"
          icon="trash"
          class="self-start"
          onClick={async () => {
            if (!(await confirm({ title: 'Очистить корзину?', confirmText: 'Очистить', danger: true })).ok) return;
            cart.clear();
            props.onClose();
          }}
        >
          Очистить корзину
        </Button>
      </div>

      <Field label="Куда">
        <RadioGroup value={dest()} onValueChange={setDest}>
          <RadioCard value="kassa">
            <Icon name="cash" size={20} />
            <span class={cn('min-w-0 flex-1', radioText)}>
              В общую кассу<small>оплата сейчас</small>
            </span>
          </RadioCard>
          <For each={holders()}>
            {(x) => (
              <RadioCard value={x.key}>
                <Icon name={x.icon} size={20} />
                <span class={cn('min-w-0 flex-1', radioText)}>
                  {x.label}
                  <small>{x.sub}</small>
                </span>
              </RadioCard>
            )}
          </For>
          <For each={(held.data() ?? []).filter((x) => x.rows.length === 0)}>
            {(x) => (
              <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
                {holderTypes().find((h) => h.type === x.type)?.empty}
              </div>
            )}
          </For>
        </RadioGroup>
      </Field>

      <Show when={dest() === 'kassa'}>
        <LoyaltyBlock customerId={null} base={total()} paidMoney={payTotal()} value={loyalty()} onChange={setLoyalty} />
      </Show>
      <Show when={dest() === 'kassa' && redeem() > 0}>
        <div class="text-[14px]">
          Баллами: <b class="text-money-in">−{formatUZS(redeem())}</b> · деньгами {formatUZS(payTotal())}
        </div>
      </Show>
      <Show when={dest() === 'kassa' && payTotal() > 0}>
        <PaymentPicker total={payTotal()} value={choice()} onChange={setChoice} canDebt={can('debts.manage')} overrideError={form.of('overrideReason')} debtError={form.of('debt')} />
      </Show>
      <Show when={payErr()}>
        <div class={fieldMsg}>{payErr()}</div>
      </Show>
    </Sheet>
  );
}
