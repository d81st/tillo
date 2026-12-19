/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import CustomerPicker from '../../../core/customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '../../../core/customers/customers.value';
import { Input } from '../../../solid/components/ui/parts.solid';
import { Button, Field, MoneyInput, Sheet, useAction } from '../../../solid/shared/ui';
import * as salonApi from '../salon.api';

/** Продажа подарочного сертификата (как GiftSheet.tsx). Код называют клиенту: им закроют визит. */
export default function GiftSheet(props: { onClose: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = createSignal<number | null>(null);
  const [recipient, setRecipient] = createSignal('');
  const [days, setDays] = createSignal('');
  const [customer, setCustomer] = createSignal<CustomerValue>({ ...emptyCustomer });
  const [sold, setSold] = createSignal<{ code: string; amount: number } | null>(null);
  const tooSmall = () => !amount() || amount()! < 1000;

  async function sell(method: 'cash' | 'card') {
    if (tooSmall()) return;
    const c = customer();
    const named = c.customerId || c.customerName.trim() || c.phone.trim();
    const r = await run(
      () =>
        salonApi.sellGift<{ code: string; amount: number }>({
          amount: amount(),
          recipientName: recipient().trim(),
          validDays: days() ? Number(days()) : null,
          customer: named ? { customerId: c.customerId, customerName: c.customerName, phone: c.phone } : undefined,
          payRest: method,
        }),
      { success: 'Сертификат продан' },
    );
    if (r) setSold({ code: r.code, amount: r.amount });
  }

  return (
    <Sheet title="Подарочный сертификат" onClose={props.onClose}>
      <Show
        when={sold()}
        fallback={
          <div class="flex flex-col gap-3">
            <Field label="Сумма">
              <MoneyInput value={amount()} onChange={setAmount} />
            </Field>
            <Field label="Кому подарок" hint="Необязательно">
              <Input value={recipient()} onInput={(e) => setRecipient(e.currentTarget.value)} />
            </Field>
            <Field label="Срок, дней" hint="Пусто — без срока">
              <Input
                inputMode="numeric"
                value={days()}
                onInput={(e) => {
                  const v = e.currentTarget.value.replace(/\D/g, '');
                  if (e.currentTarget.value !== v) e.currentTarget.value = v;
                  setDays(v);
                }}
              />
            </Field>
            <CustomerPicker value={customer()} onChange={setCustomer} label="Покупатель" />
            <div class="flex gap-2">
              <Button tone="primary" disabled={pending() || tooSmall()} onClick={() => void sell('cash')}>
                Наличные
              </Button>
              <Button disabled={pending() || tooSmall()} onClick={() => void sell('card')}>
                Карта
              </Button>
            </div>
          </div>
        }
      >
        {(s) => (
          <div class="flex flex-col gap-2">
            <p class="text-[13px] text-muted-foreground">Назовите код клиенту. На кассе им закроют визит на {formatUZS(s().amount)}.</p>
            <p class="font-heading text-[28px] font-bold tracking-[0.18em]">{s().code}</p>
            <Button tone="primary" onClick={props.onClose}>
              Готово
            </Button>
          </div>
        )}
      </Show>
    </Sheet>
  );
}
