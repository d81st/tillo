import { createSignal, onCleanup, Show } from 'solid-js';
import { ApiError, get, post } from '../../shared/api';
import { duration, sum } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { PcView, RefundTo, SessionView, StopPreview } from '../../shared/types';
import { Button, Line, Note, Segmented, useToast } from '../../shared/ui';
import { useGuestBalance } from '../guests/useGuestBalance';
import { PAY_DEFAULT, paymentOf, PaymentPicker, type PayState } from './PaymentPicker';

/**
 * Завершение сессии. Купленное сыграно не целиком — касса показывает возврат и спрашивает, чем вернуть;
 * у сессии без лимита — сколько принять. Суммы считает сервер зала.
 */
export function StopForm(props: { pc: PcView; session: SessionView; onDone: () => void; onCancel: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const s = () => props.session;
  const [preview, setPreview] = createSignal<StopPreview | null>(null);
  // Гостю с аккаунтом несыгранное по умолчанию возвращается на баланс: деньги остаются в клубе
  const [refundTo, setRefundTo] = createSignal<RefundTo>(s().guestId ? 'balance' : s().cash > 0 ? 'cash' : 'card');
  const balance = useGuestBalance(() => s().guestId);
  const paidMoney = () => s().cash + s().card + s().other;
  const [pay, setPay] = createSignal<PayState>(PAY_DEFAULT);
  const [busy, setBusy] = createSignal(false);
  // Сессия завершилась — ссылка на неё в хранилище зала пропадёт, номер запоминаем сразу
  const sessionId = s().id;

  const load = () => get<StopPreview>(`/sessions/${sessionId}/stop`).then(setPreview);

  // Сумма растёт, пока гость играет, — обновляем, пока окно открыто
  void load().catch((err) => toast.error(err));
  const t = setInterval(() => void load().catch(() => {}), 5000);
  onCleanup(() => clearInterval(t));

  const payment = () => {
    const p = preview();
    return p && p.toPay > 0 ? paymentOf(pay(), p.toPay, balance()) : undefined;
  };
  const ready = () => {
    const p = preview();
    return !!p && (p.toPay === 0 || !!payment());
  };
  // Возврат идёт сначала выбранным способом; если гость платил и наличными, и картой — остаток вернётся вторым
  const mixed = () => s().cash > 0 && s().card > 0;

  const submit = async () => {
    const p = preview();
    if (!p || !ready()) return;
    setBusy(true);
    try {
      const done = await post<SessionView>(`/sessions/${sessionId}/stop`, p.toPay > 0 ? { payment: payment() } : p.refund > 0 ? { refundTo: refundTo() } : {});
      toast.ok(done.refund > 0 ? `${props.pc.name}: завершено, возврат ${sum(done.refund)}` : `${props.pc.name}: завершено, ${sum(done.charge ?? 0)}`);
      await refresh();
      props.onDone();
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
    <div class="space-y-4">
      <div class="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        <Show when={preview()} fallback={<div class="py-3 text-sm text-muted">Считаю…</div>}>
          {(p) => (
            <>
              <Line label="Сыграно" value={duration(p().playedMinutes)} />
              <Show when={s().plannedMinutes !== null}>
                <Line label="Куплено" value={duration(s().plannedMinutes!)} tone="muted" />
              </Show>
              <Line label="За игру" value={sum(p().charge)} />
              <Show when={s().paid > 0}>
                <Line label="Оплачено" value={sum(s().paid)} tone="muted" />
              </Show>
              <Show when={p().refund > 0}>
                <Line label="Вернуть гостю" value={sum(p().refund)} tone="out" strong />
              </Show>
              <Show when={p().toPay > 0}>
                <Line label="Принять от гостя" value={sum(p().toPay)} tone="in" strong />
              </Show>
            </>
          )}
        </Show>
      </div>

      <Show when={(preview()?.refund ?? 0) > 0 && paidMoney() === 0}>
        <Note>Время оплачено с баланса — несыгранное вернётся гостю на баланс.</Note>
      </Show>
      <Show when={(preview()?.refund ?? 0) > 0 && paidMoney() > 0}>
        <div class="space-y-2">
          <div class="text-[13px] font-medium text-muted">Куда вернуть</div>
          <Segmented
            value={refundTo()}
            onChange={setRefundTo}
            options={[
              ...(s().guestId ? [{ value: 'balance' as RefundTo, label: 'На баланс' }] : []),
              { value: 'cash' as RefundTo, label: 'Наличными', disabled: s().cash === 0 },
              { value: 'card' as RefundTo, label: 'На карту', disabled: s().card === 0 },
            ]}
          />
          <Show when={refundTo() === 'balance'}>
            <Note>Деньги остаются в кассе, сумма возврата ложится гостю на баланс.</Note>
          </Show>
          <Show when={refundTo() !== 'balance' && s().balance > 0}>
            <Note>Оплаченное с баланса вернётся на баланс, остальное — выбранным способом.</Note>
          </Show>
          <Show when={refundTo() !== 'balance' && mixed()}>
            <Note>Гость платил и наличными, и картой: если выбранного не хватит, остальное вернётся вторым способом.</Note>
          </Show>
        </div>
      </Show>

      <Show when={(preview()?.toPay ?? 0) > 0}>
        <PaymentPicker value={pay()} onChange={setPay} amount={preview()!.toPay} balance={balance()} />
      </Show>

      <Show when={preview() && preview()!.refund === 0 && preview()!.toPay === 0}>
        <Note>Доплат и возвратов нет — компьютер заблокируется сразу.</Note>
      </Show>

      <div class="flex gap-2">
        <Button class="flex-1" onClick={() => props.onCancel()}>
          Назад
        </Button>
        <Button class="flex-[2]" variant="danger" disabled={!ready()} busy={busy()} onClick={() => void submit()}>
          Завершить
        </Button>
      </div>
    </div>
  );
}
