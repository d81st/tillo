import { createEffect, For, on, onCleanup, Show } from 'solid-js';
import { createSignal } from 'solid-js';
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

export function OnlineTopupForm(props: { guest: GuestView; onDone: () => void; onCancel: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [amount, setAmount] = createSignal('');
  const [topup, setTopup] = createSignal<OnlineTopupView | null>(null);
  const value = () => toInt(amount());
  const bonus = () => bonusOf(data()?.bonusTiers ?? [], value());
  const online = () => data()?.cloud?.online;

  const create = () =>
    run(async () => {
      setTopup(await post<OnlineTopupView>(`/guests/${props.guest.id}/online-topup`, { amount: value() }));
    });

  return (
    <Show
      when={topup()}
      fallback={
        <>
          <Note>
            Гость платит сам в приложении банка{online()?.title ? ` (${online()?.test ? 'проверка: ' : ''}${online()?.title})` : ''}: касса покажет QR, деньги придут на счёт клуба, сумма ляжет на баланс. Через кассу смены эти деньги не идут.
          </Note>
          <Field label="Сумма пополнения" hint="От 1 000 до 10 000 000 сум">
            <MoneyInput value={amount()} onChange={setAmount} placeholder="0" autofocus />
          </Field>
          <div class="grid grid-cols-3 gap-2">
            <For each={QUICK}>
              {(a) => (
                <Chip active={value() === a} onClick={() => setAmount(moneyInput(String(a)))}>
                  {a / 1000}к
                </Chip>
              )}
            </For>
          </div>
          <Show when={value() > 0}>
            <div class="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
              <Line label="Гость заплатит" value={sum(value())} />
              <Show when={bonus() > 0}>
                <Line label="Бонус за пополнение" value={`+${sum(bonus())}`} tone="warn" />
              </Show>
              <Line label="На балансе станет" value={sum(props.guest.balance + value() + bonus())} strong />
            </div>
          </Show>
          <div class="flex gap-2">
            <Button class="flex-1" onClick={props.onCancel}>
              Назад
            </Button>
            <Button class="flex-[2]" variant="primary" disabled={value() < 1000 || value() > 10_000_000} busy={busy()} onClick={() => void create()}>
              Показать QR
            </Button>
          </div>
        </>
      }
    >
      {(t) => (
        <Waiting
          topup={t()}
          onUpdate={setTopup}
          onDone={async () => {
            toast.ok(`${props.guest.name}: онлайн-пополнение ${sum(t().amount)} зачислено`);
            await refresh();
            props.onDone();
          }}
          onCancel={props.onCancel}
        />
      )}
    </Show>
  );
}

function Waiting(props: { topup: OnlineTopupView; onUpdate: (t: OnlineTopupView) => void; onDone: () => void; onCancel: () => void }) {
  const tick = useTick(1000);
  const { serverNow } = useHall();
  let canvas: HTMLCanvasElement | undefined;
  let finished = false;
  const t = () => props.topup;

  createEffect(
    on(
      () => t().payUrl,
      (url) => {
        if (canvas) void QRCode.toCanvas(canvas, url, { width: 240, margin: 1, color: { dark: '#0e1116', light: '#ffffff' } });
      },
    ),
  );

  // Ждём оплату: касса спрашивает сайт раз в три секунды; оплачено и зачислено — готово
  createEffect(
    on([() => t().id, () => t().applied, () => t().status], ([id, applied, status]) => {
      if (applied || status !== 'pending') return;
      let live = true;
      const timer = setInterval(() => {
        get<OnlineTopupView>(`/online-topups/${id}`)
          .then((next) => live && props.onUpdate(next))
          .catch(() => {});
      }, POLL_MS);
      onCleanup(() => {
        live = false;
        clearInterval(timer);
      });
    }),
  );

  createEffect(() => {
    if (t().applied && !finished) {
      finished = true;
      void props.onDone();
    }
  });

  const left = () => {
    tick();
    const exp = t().expiresAt;
    return exp ? Math.max(0, Math.ceil((exp - serverNow()) / 1000)) : null;
  };
  const closed = () => !t().applied && t().status !== 'pending';
  const waitText = () => {
    if (t().applied) return `На балансе ${sum(t().balance)}`;
    if (closed()) return '';
    const l = left();
    return l !== null ? `Ждём оплату — до ${clock(t().expiresAt!)}, ещё ${Math.floor(l / 60)}:${String(l % 60).padStart(2, '0')}` : 'Ждём оплату';
  };

  return (
    <>
      <div class={cn('flex flex-col items-center rounded-[14px] border px-4 py-5 text-center', t().applied ? 'border-in/40 bg-in-soft' : closed() ? 'border-border bg-surface-2' : 'border-accent/30 bg-accent-soft')}>
        <Show
          when={t().applied}
          fallback={
            <Show when={closed()} fallback={<canvas ref={canvas} class="rounded-[10px] bg-white" aria-label="QR для оплаты" />}>
              <div class="py-10 text-base font-bold text-muted">{t().status === 'expired' ? 'Срок ссылки вышел — оплаты не было' : 'Оплата отменена'}</div>
            </Show>
          }
        >
          <div class="py-10 text-xl font-extrabold text-in">Оплачено и зачислено</div>
        </Show>
        <div class="num mt-3 text-2xl font-bold">{sum(t().amount)}</div>
        <div class="mt-1 text-[13px] text-muted">{waitText()}</div>
      </div>
      <Show when={!t().applied && !closed()}>
        <Note>
          Гость сканирует QR камерой телефона или в приложении банка и подтверждает оплату. Окно можно закрыть: если гость заплатит позже, касса зачислит сама.
          {t().test && ' Сейчас подключена тестовая оплата — настоящие деньги не списываются.'}
        </Note>
      </Show>
      <Button class="w-full" onClick={props.onCancel}>
        {t().applied || closed() ? 'Готово' : 'Закрыть — зачислится само'}
      </Button>
    </>
  );
}
