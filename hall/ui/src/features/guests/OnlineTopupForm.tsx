import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { get, post } from '../../shared/api';
import { bonusOf, clock, moneyInput, sum, toInt } from '../../shared/format';
import { useHall, useTick } from '../../shared/hall';
import type { GuestView, OnlineTopupView } from '../../shared/types';
import { Button, Chip, cn, Field, Line, MoneyInput, Note, useAction, useToast } from '../../shared/ui';

/**
 * Гость пополняет баланс сам — в приложении банка (Click, Payme): касса показывает QR, гость сканирует
 * и платит, деньги приходят на счёт клуба. Касса ждёт оплату и зачисляет сумму на баланс с бонусом.
 * Через кассу смены эти деньги не идут.
 */

const QUICK = [20_000, 50_000, 100_000];
const POLL_MS = 3000;

export function OnlineTopupForm({ guest, onDone, onCancel }: { guest: GuestView; onDone: () => void; onCancel: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [amount, setAmount] = useState('');
  const [topup, setTopup] = useState<OnlineTopupView | null>(null);
  const value = toInt(amount);
  const tiers = data?.bonusTiers ?? [];
  const bonus = bonusOf(tiers, value);
  const online = data?.cloud?.online;

  const create = () =>
    run(async () => {
      setTopup(await post<OnlineTopupView>(`/guests/${guest.id}/online-topup`, { amount: value }));
    });

  if (topup) {
    return (
      <Waiting
        topup={topup}
        onUpdate={setTopup}
        onDone={async () => {
          toast.ok(`${guest.name}: онлайн-пополнение ${sum(topup.amount)} зачислено`);
          await refresh();
          onDone();
        }}
        onCancel={onCancel}
      />
    );
  }

  return (
    <>
      <Note>
        Гость платит сам в приложении банка{online?.title ? ` (${online.test ? 'проверка: ' : ''}${online.title})` : ''}: касса покажет QR, деньги придут на счёт клуба, сумма ляжет на баланс. Через кассу смены эти деньги не идут.
      </Note>
      <Field label="Сумма пополнения" hint="От 1 000 до 10 000 000 сум">
        <MoneyInput value={amount} onChange={setAmount} placeholder="0" autoFocus />
      </Field>
      <div className="grid grid-cols-3 gap-2">
        {QUICK.map((a) => (
          <Chip key={a} active={value === a} onClick={() => setAmount(moneyInput(String(a)))}>
            {a / 1000}к
          </Chip>
        ))}
      </div>
      {value > 0 && (
        <div className="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
          <Line label="Гость заплатит" value={sum(value)} />
          {bonus > 0 && <Line label="Бонус за пополнение" value={`+${sum(bonus)}`} tone="warn" />}
          <Line label="На балансе станет" value={sum(guest.balance + value + bonus)} strong />
        </div>
      )}
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onCancel}>
          Назад
        </Button>
        <Button className="flex-[2]" variant="primary" disabled={value < 1000 || value > 10_000_000} busy={busy} onClick={() => void create()}>
          Показать QR
        </Button>
      </div>
    </>
  );
}

function Waiting({ topup, onUpdate, onDone, onCancel }: { topup: OnlineTopupView; onUpdate: (t: OnlineTopupView) => void; onDone: () => void; onCancel: () => void }) {
  useTick(1000);
  const { serverNow } = useHall();
  const canvas = useRef<HTMLCanvasElement>(null);
  const finished = useRef(false);

  useEffect(() => {
    if (canvas.current) void QRCode.toCanvas(canvas.current, topup.payUrl, { width: 240, margin: 1, color: { dark: '#0e1116', light: '#ffffff' } });
  }, [topup.payUrl]);

  // Ждём оплату: касса спрашивает сайт раз в три секунды; оплачено и зачислено — готово
  useEffect(() => {
    if (topup.applied || topup.status !== 'pending') return;
    let live = true;
    const t = setInterval(() => {
      get<OnlineTopupView>(`/online-topups/${topup.id}`)
        .then((next) => live && onUpdate(next))
        .catch(() => {});
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [topup.id, topup.applied, topup.status, onUpdate]);

  useEffect(() => {
    if (topup.applied && !finished.current) {
      finished.current = true;
      void onDone();
    }
  }, [topup.applied, onDone]);

  const left = topup.expiresAt ? Math.max(0, Math.ceil((topup.expiresAt - serverNow()) / 1000)) : null;
  const closed = !topup.applied && topup.status !== 'pending';

  return (
    <>
      <div className={cn('flex flex-col items-center rounded-[14px] border px-4 py-5 text-center', topup.applied ? 'border-in/40 bg-in-soft' : closed ? 'border-border bg-surface-2' : 'border-accent/30 bg-accent-soft')}>
        {topup.applied ? (
          <div className="py-10 text-xl font-extrabold text-in">Оплачено и зачислено</div>
        ) : closed ? (
          <div className="py-10 text-base font-bold text-muted">{topup.status === 'expired' ? 'Срок ссылки вышел — оплаты не было' : 'Оплата отменена'}</div>
        ) : (
          <canvas ref={canvas} className="rounded-[10px] bg-white" aria-label="QR для оплаты" />
        )}
        <div className="num mt-3 text-2xl font-bold">{sum(topup.amount)}</div>
        <div className="mt-1 text-[13px] text-muted">
          {topup.applied ? `На балансе ${sum(topup.balance)}` : closed ? '' : left !== null ? `Ждём оплату — до ${clock(topup.expiresAt!)}, ещё ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Ждём оплату'}
        </div>
      </div>
      {!topup.applied && !closed && (
        <Note>
          Гость сканирует QR камерой телефона или в приложении банка и подтверждает оплату. Окно можно закрыть: если гость заплатит позже, касса зачислит сама.
          {topup.test && ' Сейчас подключена тестовая оплата — настоящие деньги не списываются.'}
        </Note>
      )}
      <Button className="w-full" onClick={onCancel}>
        {topup.applied || closed ? 'Готово' : 'Закрыть — зачислится само'}
      </Button>
    </>
  );
}
