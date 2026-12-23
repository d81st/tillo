import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import QRCode from 'qrcode';
import { formatTime, formatUZS } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Badge, Button, spinner } from '../../../solid/shared/ui';
import { Card } from '../../../solid/components/ui/parts.solid';
import { cn } from '@/lib/utils';
import type { OnlinePayment } from '../payments.types';
import { rpc } from '@/shared/rpc';

/**
 * Оплата по QR (как OnlinePayBox.tsx): кассир показывает гостю код на сумму счёта, гость платит в приложении банка,
 * а окно само узнаёт, что деньги пришли (опрос раз в 2 секунды). После «Оплачено» кассир проводит расчёт как обычно.
 */
export default function OnlinePayBox(props: { total: number; value: OnlinePayment | null; onChange: (v: OnlinePayment | null) => void }) {
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal('');
  const [qr, setQr] = createSignal('');
  const stale = () => !!props.value && props.value.amount !== props.total;
  const live = () => (props.value && !stale() && (props.value.status === 'pending' || props.value.status === 'paid') ? props.value : null);
  const pending = () => (live()?.status === 'pending' ? live() : null);

  // Гость уже заплатил ровно столько, а расчёт не провели: окно закрыли, страницу обновили или оплату стола отменили. Второй раз не просим
  const unused = createLiveQuery({ fetch: () => rpc.payments.online.list({ state: 'unused' }), topics: ['online-payments', 'sales', 'sessions'] });
  const ready = () => (unused.data() ?? []).filter((o) => o.amount === props.total && o.status === 'paid').slice(0, 3);

  // Код рисуется заново только для новой заявки
  createEffect(
    on([() => pending()?.id, () => pending()?.payUrl], ([id, url]) => {
      setQr('');
      if (!id || !url) return;
      let cancelled = false;
      void QRCode.toDataURL(url, { margin: 1, width: 320, errorCorrectionLevel: 'M' }).then((src) => !cancelled && setQr(src));
      onCleanup(() => (cancelled = true));
    }),
  );

  // Ждём оплату: раз в 2 секунды спрашиваем сервер, пока заявка висит
  createEffect(
    on(
      () => pending()?.id,
      (id) => {
        if (!id) return;
        const timer = setInterval(async () => {
          try {
            const fresh = await rpc.payments.online.get({ id });
            if (props.value?.id === id && fresh.status !== props.value.status) props.onChange(fresh);
          } catch {
            // Сеть мигнула — спросим ещё раз через 2 секунды
          }
        }, 2000);
        onCleanup(() => clearInterval(timer));
      },
    ),
  );

  async function create() {
    setBusy(true);
    setError('');
    try {
      // Сумма изменилась — старая заявка больше не нужна
      if (props.value && props.value.status === 'pending') void rpc.payments.online.cancel({ id: props.value.id }).catch(() => {});
      props.onChange(await rpc.payments.online.create({ amount: props.total, purpose: 'other' }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось создать оплату');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!props.value) return;
    setBusy(true);
    try {
      props.onChange(await rpc.payments.online.cancel({ id: props.value.id }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отменить');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Show
      when={live()?.status !== 'paid'}
      fallback={
        <Card class="flex flex-row items-center gap-3 border-money-in/40 px-3 py-2.5" role="status">
          <span class="flex size-9 flex-none items-center justify-center rounded-full bg-money-in/15 text-[18px] font-bold text-money-in">✓</span>
          <div class="min-w-0 flex-1">
            <b class="block">Оплачено онлайн: {formatUZS(live()!.amount)}</b>
            <span class="text-[13px] text-muted-foreground">Осталось провести расчёт кнопкой ниже</span>
          </div>
          <Show when={live()!.test}>
            <Badge tone="warning">тест</Badge>
          </Show>
        </Card>
      }
    >
      <Show
        when={pending()}
        fallback={
          <Card class="flex flex-col gap-2 px-3 py-2.5">
            <span class="text-[13px] text-muted-foreground">
              {stale()
                ? 'Сумма счёта изменилась — покажите гостю новый QR.'
                : props.value?.status === 'cancelled' || props.value?.status === 'failed'
                  ? 'Оплата отменена. Можно показать QR ещё раз.'
                  : props.value?.status === 'expired'
                    ? 'Срок QR истёк — покажите новый.'
                    : 'Гость оплатит со своего телефона: Click, Payme или приложение банка.'}
            </span>
            <For each={ready()}>
              {(o) => (
                <Button tone="success" icon="check" onClick={() => props.onChange(o)}>
                  Уже оплачено по QR в {formatTime(o.paidAt ?? o.createdAt)} — взять {formatUZS(o.amount)}
                </Button>
              )}
            </For>
            <Button tone={ready().length ? 'secondary' : 'primary'} icon="scan" onClick={() => void create()} loading={busy()} disabled={props.total <= 0}>
              Показать QR на {formatUZS(props.total)}
            </Button>
            <Show when={error()}>
              <span class="text-[13px] text-money-out">{error()}</span>
            </Show>
          </Card>
        }
      >
        {(p) => (
          <Card class="flex flex-col items-center gap-2.5 px-3 py-3 text-center">
            <div class="flex items-center gap-2">
              <b class="text-[17px] tabular-nums">{formatUZS(p().amount)}</b>
              <Show when={p().test}>
                <Badge tone="warning">тест — деньги не списываются</Badge>
              </Show>
            </div>
            <div class="flex size-[220px] items-center justify-center rounded-lg bg-white p-2">
              <Show when={qr()} fallback={<span class={spinner} aria-hidden="true" />}>
                <img src={qr()} alt="QR для оплаты" class="size-full" />
              </Show>
            </div>
            <span class="flex items-center gap-2 text-[14px] text-muted-foreground" role="status">
              <span class={cn(spinner, 'size-4')} aria-hidden="true" /> Ждём оплату — гость сканирует код в приложении банка
            </span>
            <div class="flex flex-wrap justify-center gap-2">
              <Button tone="secondary" size="sm" icon="send" onClick={() => window.open(p().payUrl, '_blank', 'noopener')}>
                Открыть ссылку
              </Button>
              <Button tone="secondary" size="sm" icon="close" onClick={() => void cancel()} loading={busy()}>
                Отменить QR
              </Button>
            </div>
          </Card>
        )}
      </Show>
    </Show>
  );
}
