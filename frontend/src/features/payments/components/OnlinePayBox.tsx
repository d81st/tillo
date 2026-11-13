import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { formatUZS } from '../../../shared/format';
import { Badge, Button, spinner } from '../../../shared/ui';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import type { OnlinePayment } from '../payments.types';
import * as paymentsApi from '../payments.api';

/**
 * Оплата по QR: кассир показывает гостю код на сумму счёта, гость платит в приложении банка,
 * а окно само узнаёт, что деньги пришли (опрос раз в 2 секунды). После «Оплачено» кассир проводит расчёт как обычно.
 */
export default function OnlinePayBox({ total, value, onChange }: { total: number; value: OnlinePayment | null; onChange: (v: OnlinePayment | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [qr, setQr] = useState('');
  // Опрос видит свежую заявку и свежий onChange, не перезапуская таймер
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  const stale = value && value.amount !== total;
  const live = value && !stale && (value.status === 'pending' || value.status === 'paid') ? value : null;

  useEffect(() => {
    setQr('');
    if (!live || live.status !== 'pending') return;
    let cancelled = false;
    QRCode.toDataURL(live.payUrl, { margin: 1, width: 320, errorCorrectionLevel: 'M' }).then((src) => !cancelled && setQr(src));
    return () => {
      cancelled = true;
    };
  }, [live?.id, live?.status, live?.payUrl]);

  useEffect(() => {
    if (!live || live.status !== 'pending') return;
    const id = live.id;
    const timer = setInterval(async () => {
      try {
        const fresh = await paymentsApi.getOnlinePayment<OnlinePayment>(id);
        const cur = latest.current;
        if (cur.value?.id === id && fresh.status !== cur.value.status) cur.onChange(fresh);
      } catch {
        // Сеть мигнула — спросим ещё раз через 2 секунды
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [live?.id, live?.status]);

  async function create() {
    setBusy(true);
    setError('');
    try {
      // Сумма изменилась — старая заявка больше не нужна
      if (value && value.status === 'pending') void paymentsApi.cancelOnlinePayment(value.id).catch(() => {});
      onChange(await paymentsApi.createOnlinePayment<OnlinePayment>({ amount: total, purpose: 'other' }));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось создать оплату');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (!value) return;
    setBusy(true);
    try {
      onChange(await paymentsApi.cancelOnlinePayment<OnlinePayment>(value.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось отменить');
    } finally {
      setBusy(false);
    }
  }

  if (live?.status === 'paid') {
    return (
      <Card className="flex flex-row items-center gap-3 border-money-in/40 px-3 py-2.5" role="status">
        <span className="flex size-9 flex-none items-center justify-center rounded-full bg-money-in/15 text-[18px] font-bold text-money-in">✓</span>
        <div className="min-w-0 flex-1">
          <b className="block">Оплачено онлайн: {formatUZS(live.amount)}</b>
          <span className="text-[13px] text-muted-foreground">Осталось провести расчёт кнопкой ниже</span>
        </div>
        {live.test && <Badge tone="warning">тест</Badge>}
      </Card>
    );
  }

  if (live?.status === 'pending') {
    return (
      <Card className="flex flex-col items-center gap-2.5 px-3 py-3 text-center">
        <div className="flex items-center gap-2">
          <b className="text-[17px] tabular-nums">{formatUZS(live.amount)}</b>
          {live.test && <Badge tone="warning">тест — деньги не списываются</Badge>}
        </div>
        <div className="flex size-[220px] items-center justify-center rounded-lg bg-white p-2">
          {qr ? <img src={qr} alt="QR для оплаты" className="size-full" /> : <span className={spinner} aria-hidden />}
        </div>
        <span className="flex items-center gap-2 text-[14px] text-muted-foreground" role="status">
          <span className={cn(spinner, 'size-4')} aria-hidden /> Ждём оплату — гость сканирует код в приложении банка
        </span>
        <div className="flex flex-wrap justify-center gap-2">
          <Button tone="secondary" size="sm" icon="send" onClick={() => window.open(live.payUrl, '_blank', 'noopener')}>
            Открыть ссылку
          </Button>
          <Button tone="secondary" size="sm" icon="close" onClick={cancel} loading={busy}>
            Отменить QR
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-2 px-3 py-2.5">
      <span className="text-[13px] text-muted-foreground">
        {stale
          ? 'Сумма счёта изменилась — покажите гостю новый QR.'
          : value?.status === 'cancelled' || value?.status === 'failed'
            ? 'Оплата отменена. Можно показать QR ещё раз.'
            : value?.status === 'expired'
              ? 'Срок QR истёк — покажите новый.'
              : 'Гость оплатит со своего телефона: Click, Payme или приложение банка.'}
      </span>
      <Button tone="primary" icon="scan" onClick={create} loading={busy} disabled={total <= 0}>
        Показать QR на {formatUZS(total)}
      </Button>
      {error && <span className="text-[13px] text-money-out">{error}</span>}
    </Card>
  );
}
