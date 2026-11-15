import { useCallback, useEffect, useState } from 'react';
import { ApiError, get, post } from '../../shared/api';
import { duration, sum } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { PcView, RefundTo, SessionView, StopPreview } from '../../shared/types';
import { useGuestBalance } from '../guests/useGuestBalance';
import { Button, Line, Note, Segmented, useToast } from '../../shared/ui';
import { PAY_DEFAULT, paymentOf, PaymentPicker, type PayState } from './PaymentPicker';

/**
 * Завершение сессии. Купленное сыграно не целиком — касса показывает возврат и спрашивает, чем вернуть;
 * у сессии без лимита — сколько принять. Суммы считает сервер зала.
 */
export function StopForm({ pc, session, onDone, onCancel }: { pc: PcView; session: SessionView; onDone: () => void; onCancel: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const [preview, setPreview] = useState<StopPreview | null>(null);
  // Гостю с аккаунтом несыгранное по умолчанию возвращается на баланс: деньги остаются в клубе
  const [refundTo, setRefundTo] = useState<RefundTo>(session.guestId ? 'balance' : session.cash > 0 ? 'cash' : 'card');
  const balance = useGuestBalance(session.guestId);
  const paidMoney = session.cash + session.card + session.other;
  const [pay, setPay] = useState<PayState>(PAY_DEFAULT);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => get<StopPreview>(`/sessions/${session.id}/stop`).then(setPreview), [session.id]);

  // Сумма растёт, пока гость играет, — обновляем, пока окно открыто
  useEffect(() => {
    void load().catch((err) => toast.error(err));
    const t = setInterval(() => void load().catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [load, toast]);

  const payment = preview && preview.toPay > 0 ? paymentOf(pay, preview.toPay, balance) : undefined;
  const ready = !!preview && (preview.toPay === 0 || !!payment);
  // Возврат идёт сначала выбранным способом; если гость платил и наличными, и картой — остаток вернётся вторым
  const mixed = session.cash > 0 && session.card > 0;

  const submit = async () => {
    if (!preview || !ready) return;
    setBusy(true);
    try {
      const done = await post<SessionView>(`/sessions/${session.id}/stop`, preview.toPay > 0 ? { payment } : preview.refund > 0 ? { refundTo } : {});
      toast.ok(done.refund > 0 ? `${pc.name}: завершено, возврат ${sum(done.refund)}` : `${pc.name}: завершено, ${sum(done.charge ?? 0)}`);
      await refresh();
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PAYMENT_MISMATCH') {
        await load().catch(() => {});
        toast.error(new Error('Пока вы считали, сумма выросла — проверьте и нажмите ещё раз'));
      } else {
        toast.error(err);
        await refresh();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        {preview ? (
          <>
            <Line label="Сыграно" value={duration(preview.playedMinutes)} />
            {session.plannedMinutes !== null && <Line label="Куплено" value={duration(session.plannedMinutes)} tone="muted" />}
            <Line label="За игру" value={sum(preview.charge)} />
            {session.paid > 0 && <Line label="Оплачено" value={sum(session.paid)} tone="muted" />}
            {preview.refund > 0 && <Line label="Вернуть гостю" value={sum(preview.refund)} tone="out" strong />}
            {preview.toPay > 0 && <Line label="Принять от гостя" value={sum(preview.toPay)} tone="in" strong />}
          </>
        ) : (
          <div className="py-3 text-sm text-muted">Считаю…</div>
        )}
      </div>

      {preview && preview.refund > 0 && paidMoney === 0 && <Note>Время оплачено с баланса — несыгранное вернётся гостю на баланс.</Note>}
      {preview && preview.refund > 0 && paidMoney > 0 && (
        <div className="space-y-2">
          <div className="text-[13px] font-medium text-muted">Куда вернуть</div>
          <Segmented
            value={refundTo}
            onChange={setRefundTo}
            options={[
              ...(session.guestId ? [{ value: 'balance' as RefundTo, label: 'На баланс' }] : []),
              { value: 'cash' as RefundTo, label: 'Наличными', disabled: session.cash === 0 },
              { value: 'card' as RefundTo, label: 'На карту', disabled: session.card === 0 },
            ]}
          />
          {refundTo === 'balance' && <Note>Деньги остаются в кассе, сумма возврата ложится гостю на баланс.</Note>}
          {refundTo !== 'balance' && session.balance > 0 && <Note>Оплаченное с баланса вернётся на баланс, остальное — выбранным способом.</Note>}
          {refundTo !== 'balance' && mixed && <Note>Гость платил и наличными, и картой: если выбранного не хватит, остальное вернётся вторым способом.</Note>}
        </div>
      )}

      {preview && preview.toPay > 0 && <PaymentPicker value={pay} onChange={setPay} amount={preview.toPay} balance={balance} />}

      {preview && preview.refund === 0 && preview.toPay === 0 && <Note>Доплат и возвратов нет — компьютер заблокируется сразу.</Note>}

      <div className="flex gap-2">
        <Button className="flex-1" onClick={onCancel}>
          Назад
        </Button>
        <Button className="flex-[2]" variant="danger" disabled={!ready} busy={busy} onClick={() => void submit()}>
          Завершить
        </Button>
      </div>
    </div>
  );
}
