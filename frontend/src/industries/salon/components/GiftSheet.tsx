import { useState } from 'react';
import { formatUZS } from '../../../shared/format';
import { Button, Field, MoneyInput, Sheet, useAction } from '../../../shared/ui';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../../core/customers';
import { Input } from '@/components/ui/input';
import * as salonApi from '../salon.api';

/** Продажа подарочного сертификата. Код называют клиенту: им закроют визит. */
export default function GiftSheet({ onClose }: { onClose: () => void }) {
  const { run, pending } = useAction();
  const [amount, setAmount] = useState<number | null>(null);
  const [recipient, setRecipient] = useState('');
  const [days, setDays] = useState('');
  const [customer, setCustomer] = useState<CustomerValue>({ ...emptyCustomer });
  const [sold, setSold] = useState<{ code: string; amount: number } | null>(null);

  async function sell(method: 'cash' | 'card') {
    if (!amount || amount < 1000) return;
    const named = customer.customerId || customer.customerName.trim() || customer.phone.trim();
    const r = await run(
      () =>
        salonApi.sellGift<{ code: string; amount: number }>({
          amount,
          recipientName: recipient.trim(),
          validDays: days ? Number(days) : null,
          customer: named ? { customerId: customer.customerId, customerName: customer.customerName, phone: customer.phone } : undefined,
          payRest: method,
        }),
      { success: 'Сертификат продан' },
    );
    if (r) setSold({ code: r.code, amount: r.amount });
  }

  return (
    <Sheet title="Подарочный сертификат" onClose={onClose}>
      {sold ? (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-muted-foreground">Назовите код клиенту. На кассе им закроют визит на {formatUZS(sold.amount)}.</p>
          <p className="font-heading text-[28px] font-bold tracking-[0.18em]">{sold.code}</p>
          <Button tone="primary" onClick={onClose}>Готово</Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label="Сумма"><MoneyInput value={amount} onChange={setAmount} /></Field>
          <Field label="Кому подарок" hint="Необязательно"><Input value={recipient} onChange={(e) => setRecipient(e.target.value)} /></Field>
          <Field label="Срок, дней" hint="Пусто — без срока"><Input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ''))} /></Field>
          <CustomerPicker value={customer} onChange={setCustomer} label="Покупатель" />
          <div className="flex gap-2">
            <Button tone="primary" disabled={pending || !amount || amount < 1000} onClick={() => sell('cash')}>Наличные</Button>
            <Button disabled={pending || !amount || amount < 1000} onClick={() => sell('card')}>Карта</Button>
          </div>
        </div>
      )}
    </Sheet>
  );
}
