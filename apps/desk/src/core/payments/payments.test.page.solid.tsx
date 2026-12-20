import { createSignal, onMount, Show } from 'solid-js';
import { formatUZS } from '../../shared/format';
import { useLocation } from '../../solid/shared/router';

interface TestPay {
  amount: number;
  description: string;
  business: string;
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';
  expiresAt: string | null;
  test: boolean;
}

/**
 * Тестовая страница «банка» (`/pay/test/:token`, без входа): так гость увидит оплату по QR, когда подключат Click / Payme / Uzum.
 * Деньги не списываются — кнопка только сообщает кассе, что оплата прошла (или гость отказался).
 */
/**
 * Тестовая страница «банка» открывается у гостя без входа: адреса `/api/public/pay/test/…` (как у настоящего провайдера —
 * чужая страница по ссылке из QR), обычный fetch без токена сотрудника.
 */
async function publicCall(path: string, method = 'GET'): Promise<TestPay> {
  const r = await fetch(`/api/public/pay/test/${path}`, { method, headers: { 'Content-Type': 'application/json' } });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error ?? 'Ссылка на оплату не найдена');
  return data as TestPay;
}

export default function TestPayPage() {
  const location = useLocation();
  const token = () => decodeURIComponent(location().pathname.split('/')[3] ?? '');
  const [pay, setPay] = createSignal<TestPay | null>(null);
  const [error, setError] = createSignal('');
  const [busy, setBusy] = createSignal(false);

  onMount(() => {
    document.title = 'Оплата — тест';
    publicCall(encodeURIComponent(token())).then(setPay, (e) => setError(e instanceof Error ? e.message : 'Ссылка не найдена'));
  });

  async function act(action: 'pay' | 'decline') {
    setBusy(true);
    setError('');
    try {
      setPay(await publicCall(`${encodeURIComponent(token())}/${action}`, 'POST'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось');
    } finally {
      setBusy(false);
    }
  }

  const done = () => pay()?.status === 'paid';
  const closed = () => !!pay() && pay()!.status !== 'pending' && !done();
  return (
    <div class="grid min-h-dvh place-items-center bg-[#eef2f7] p-4 text-[#16202c]">
      <div class="flex w-full max-w-[400px] flex-col gap-4 rounded-2xl bg-white p-5 shadow-[0_8px_30px_rgba(16,32,48,0.12)]">
        <div class="rounded-lg bg-[#fff4d6] px-3 py-2 text-center text-[13px] font-semibold text-[#7a5600]">ТЕСТОВАЯ ОПЛАТА — деньги не списываются</div>
        <Show when={!pay() && !error()}>
          <div class="py-8 text-center text-[#5b6776]">Загружаем…</div>
        </Show>
        <Show when={pay()}>
          {(p) => (
            <>
              <div class="flex flex-col items-center gap-1 text-center">
                <span class="text-[14px] text-[#5b6776]">{p().business}</span>
                <b class="text-[34px] leading-tight tabular-nums">{formatUZS(p().amount)}</b>
                <Show when={p().description}>
                  <span class="text-[14px] text-[#5b6776]">{p().description}</span>
                </Show>
              </div>
              <Show
                when={done()}
                fallback={
                  <Show
                    when={closed()}
                    fallback={
                      <div class="flex flex-col gap-2">
                        <button type="button" disabled={busy()} onClick={() => void act('pay')} class="min-h-12 rounded-xl bg-[#1d6ef5] px-4 text-[16px] font-semibold text-white disabled:opacity-60">
                          Оплатить {formatUZS(p().amount)}
                        </button>
                        <button type="button" disabled={busy()} onClick={() => void act('decline')} class="min-h-12 rounded-xl border border-[#d5dbe3] px-4 text-[15px] text-[#16202c] disabled:opacity-60">
                          Отказаться
                        </button>
                      </div>
                    }
                  >
                    <div class="py-2 text-center text-[15px] text-[#5b6776]" role="status">
                      {p().status === 'expired' ? 'Срок ссылки истёк — попросите кассира показать новый QR.' : 'Оплата по этой ссылке закрыта.'}
                    </div>
                  </Show>
                }
              >
                <div class="flex flex-col items-center gap-2 py-2 text-center" role="status">
                  <span class="flex size-14 items-center justify-center rounded-full bg-[#dff5e7] text-[28px] text-[#1b8a4b]">✓</span>
                  <b class="text-[18px]">Оплачено</b>
                  <span class="text-[14px] text-[#5b6776]">Касса уже видит оплату. Можно закрыть страницу.</span>
                </div>
              </Show>
            </>
          )}
        </Show>
        <Show when={error()}>
          <div class="text-center text-[14px] text-[#c0392b]">{error()}</div>
        </Show>
      </div>
    </div>
  );
}
