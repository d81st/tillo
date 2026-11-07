import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatDateTime, formatUZS } from '../../shared/format';
import { BRAND } from '../../shared/brand';
import { Button } from '../../shared/ui/index';
import type { CafeOrder } from '../../shared/types';

/** Обслуживание: та же формула, что на сервере */
function serviceFor(base: number, pct: number) {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

/**
 * Пречек / чек заказа для гостя: узкая колонка как у кассовой ленты, печать с телефона (принтер или PDF).
 * Это не фискальный чек — фискализация подключается отдельно.
 */
export default function PrintOrderPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const order = usePolling(() => api<CafeOrder>(`/api/cafe/orders/${id}`), 0, [id]);
  const settings = usePolling(() => api<{ servicePct: number }>('/api/cafe/settings'), 0);
  const o = order.data;
  useEffect(() => {
    if (o && settings.data) setTimeout(() => window.print(), 300);
  }, [o, settings.data]);
  if (!o || !settings.data) return <div className="p-6 text-muted-foreground">Загрузка…</div>;
  const items = o.items.filter((i) => i.status !== 'cancelled');
  const gross = items.reduce((s, i) => s + i.price * i.qty, 0);
  const paid = o.status === 'paid';
  const discount = paid ? o.discountAmount : 0;
  const service = paid ? o.serviceAmount : o.tableId ? serviceFor(gross, settings.data.servicePct) : 0;
  const total = paid ? o.total : gross + service;

  return (
    <div className="min-h-screen bg-white text-black print:min-h-0">
      <div className="mx-auto flex max-w-[320px] flex-col gap-2 p-4 font-mono text-[13px] leading-[1.35]">
        <div className="text-center text-[16px] font-bold">{user?.clubName ?? BRAND.name}</div>
        <div className="text-center">{paid ? 'Чек (не фискальный)' : 'Пречек — счёт гостю'}</div>
        <div className="flex justify-between border-b border-dashed border-black pb-1">
          <span>{o.tableName ?? (o.label || 'С собой')}</span>
          <span>№ {o.id}</span>
        </div>
        <div>{formatDateTime(paid && o.closedAt ? o.closedAt : new Date().toISOString())}{o.waiterName ? ` · ${o.waiterName}` : ''}</div>
        <div className="flex flex-col gap-1 border-b border-dashed border-black pb-2">
          {items.map((i) => (
            <div key={i.id}>
              <div className="flex justify-between gap-2">
                <span>{i.name}</span>
                <span className="shrink-0">{formatUZS(i.price * i.qty)}</span>
              </div>
              {(i.qty > 1 || i.options.length > 0) && (
                <div className="text-[12px]">
                  {i.qty > 1 ? `${i.qty} × ${formatUZS(i.price)}` : ''}
                  {i.options.length > 0 ? `${i.qty > 1 ? ' · ' : ''}${i.options.map((x) => x.name).join(', ')}` : ''}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="flex justify-between"><span>Сумма</span><span>{formatUZS(gross)}</span></div>
        {discount > 0 && <div className="flex justify-between"><span>Скидка</span><span>−{formatUZS(discount)}</span></div>}
        {service > 0 && <div className="flex justify-between"><span>Обслуживание</span><span>{formatUZS(service)}</span></div>}
        <div className="flex justify-between border-t border-dashed border-black pt-1 text-[16px] font-bold"><span>ИТОГО</span><span>{formatUZS(total)}</span></div>
        <div className="mt-2 text-center">Спасибо!</div>
        <div className="mt-3 flex gap-2 print:hidden">
          <Button tone="primary" onClick={() => window.print()}>Печать</Button>
          <Button tone="secondary" onClick={() => navigate(-1)}>Назад</Button>
        </div>
      </div>
    </div>
  );
}
