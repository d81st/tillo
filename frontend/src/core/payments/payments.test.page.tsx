import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { formatUZS } from '../../shared/format';
import * as paymentsApi from './payments.api';

interface TestPay {
  amount: number;
  description: string;
  business: string;
  status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'expired';
  expiresAt: string | null;
  test: boolean;
}

/**
 * Тестовая страница «банка»: так гость увидит оплату по QR, когда подключат Click / Payme / Uzum.
 * Деньги не списываются — кнопка только сообщает кассе, что оплата прошла (или гость отказался).
 */
export default function TestPayPage() {
  const { token = '' } = useParams();
  const [pay, setPay] = useState<TestPay | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Оплата — тест';
    paymentsApi.testPayPage<TestPay>(token).then(setPay, (e) => setError(e instanceof Error ? e.message : 'Ссылка не найдена'));
  }, [token]);

  async function act(action: 'pay' | 'decline') {
    setBusy(true);
    setError('');
    try {
      setPay(await paymentsApi.testPayAction<TestPay>(token, action));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не получилось');
    } finally {
      setBusy(false);
    }
  }

  const done = pay?.status === 'paid';
  const closed = pay && pay.status !== 'pending' && !done;
  return (
    <div className="grid min-h-dvh place-items-center bg-[#eef2f7] p-4 text-[#16202c]">
      <div className="flex w-full max-w-[400px] flex-col gap-4 rounded-2xl bg-white p-5 shadow-[0_8px_30px_rgba(16,32,48,0.12)]">
        <div className="rounded-lg bg-[#fff4d6] px-3 py-2 text-center text-[13px] font-semibold text-[#7a5600]">ТЕСТОВАЯ ОПЛАТА — деньги не списываются</div>
        {!pay && !error && <div className="py-8 text-center text-[#5b6776]">Загружаем…</div>}
        {pay && (
          <>
            <div className="flex flex-col items-center gap-1 text-center">
              <span className="text-[14px] text-[#5b6776]">{pay.business}</span>
              <b className="text-[34px] leading-tight tabular-nums">{formatUZS(pay.amount)}</b>
              {pay.description && <span className="text-[14px] text-[#5b6776]">{pay.description}</span>}
            </div>
            {done ? (
              <div className="flex flex-col items-center gap-2 py-2 text-center" role="status">
                <span className="flex size-14 items-center justify-center rounded-full bg-[#dff5e7] text-[28px] text-[#1b8a4b]">✓</span>
                <b className="text-[18px]">Оплачено</b>
                <span className="text-[14px] text-[#5b6776]">Касса уже видит оплату. Можно закрыть страницу.</span>
              </div>
            ) : closed ? (
              <div className="py-2 text-center text-[15px] text-[#5b6776]" role="status">
                {pay.status === 'expired' ? 'Срок ссылки истёк — попросите кассира показать новый QR.' : 'Оплата по этой ссылке закрыта.'}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => act('pay')}
                  className="min-h-12 rounded-xl bg-[#1d6ef5] px-4 text-[16px] font-semibold text-white disabled:opacity-60"
                >
                  Оплатить {formatUZS(pay.amount)}
                </button>
                <button type="button" disabled={busy} onClick={() => act('decline')} className="min-h-12 rounded-xl border border-[#d5dbe3] px-4 text-[15px] text-[#16202c] disabled:opacity-60">
                  Отказаться
                </button>
              </div>
            )}
          </>
        )}
        {error && <div className="text-center text-[14px] text-[#c0392b]">{error}</div>}
      </div>
    </div>
  );
}
