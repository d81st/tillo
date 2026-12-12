/** @jsxImportSource solid-js */
import { createEffect, createMemo, For, Show } from 'solid-js';
import { BRAND } from '../../shared/brand';
import { formatDateTime, formatUZS } from '../../shared/format';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery } from '../../solid/shared/hooks';
import { useLocation } from '../../solid/shared/router';
import { Button } from '../../solid/shared/ui';
import type { CafeOrder } from './cafe.types';
import * as cafeApi from './cafe.api';

/** Обслуживание: та же формула, что на сервере */
function serviceFor(base: number, pct: number) {
  if (pct <= 0 || base <= 0) return 0;
  return Math.round((base * pct) / 100 / 100) * 100;
}

/**
 * Пречек / чек заказа для гостя (`/print/order/:id`): узкая колонка как у кассовой ленты, печать с телефона (принтер или PDF).
 * Это не фискальный чек — фискализация подключается отдельно. Данные грузятся один раз: печатается то, что увидели.
 */
export default function PrintOrderPage() {
  const location = useLocation();
  const { user } = useAuth();
  const id = createMemo(() => location().pathname.split('/')[3] ?? '');
  const order = createLiveQuery({ source: id, fetch: (oid) => cafeApi.getOrder<CafeOrder>(oid) });
  const settings = createLiveQuery({ fetch: () => cafeApi.getSettings<{ servicePct: number }>() });
  let printed = false;
  createEffect(() => {
    if (order.data() && settings.data() && !printed) {
      printed = true;
      setTimeout(() => window.print(), 300);
    }
  });
  return (
    <Show when={order.data() && settings.data()} fallback={<div class="p-6 text-muted-foreground">Загрузка…</div>}>
      {(() => {
        const o = () => order.data()!;
        const items = () => o().items.filter((i) => i.status !== 'cancelled');
        const gross = () => items().reduce((s, i) => s + i.price * i.qty, 0);
        const paid = () => o().status === 'paid';
        const discount = () => (paid() ? o().discountAmount : 0);
        const service = () => (paid() ? o().serviceAmount : o().tableId ? serviceFor(gross(), settings.data()!.servicePct) : 0);
        const total = () => (paid() ? o().total : gross() + service());
        return (
          <div class="min-h-screen bg-white text-black print:min-h-0">
            <div class="mx-auto flex max-w-[320px] flex-col gap-2 p-4 font-mono text-[13px] leading-[1.35]">
              <div class="text-center text-[16px] font-bold">{user()?.businessName ?? BRAND.name}</div>
              <div class="text-center">{paid() ? 'Чек (не фискальный)' : 'Пречек — счёт гостю'}</div>
              <div class="flex justify-between border-b border-dashed border-black pb-1">
                <span>{o().tableName ?? (o().label || 'С собой')}</span>
                <span>№ {o().id}</span>
              </div>
              <div>
                {formatDateTime(paid() && o().closedAt ? o().closedAt! : new Date().toISOString())}
                {o().waiterName ? ` · ${o().waiterName}` : ''}
              </div>
              <div class="flex flex-col gap-1 border-b border-dashed border-black pb-2">
                <For each={items()}>
                  {(i) => (
                    <div>
                      <div class="flex justify-between gap-2">
                        <span>{i.name}</span>
                        <span class="shrink-0">{formatUZS(i.price * i.qty)}</span>
                      </div>
                      <Show when={i.qty > 1 || i.options.length > 0}>
                        <div class="text-[12px]">
                          {i.qty > 1 ? `${i.qty} × ${formatUZS(i.price)}` : ''}
                          {i.options.length > 0 ? `${i.qty > 1 ? ' · ' : ''}${i.options.map((x) => x.name).join(', ')}` : ''}
                        </div>
                      </Show>
                    </div>
                  )}
                </For>
              </div>
              <div class="flex justify-between">
                <span>Сумма</span>
                <span>{formatUZS(gross())}</span>
              </div>
              <Show when={discount() > 0}>
                <div class="flex justify-between">
                  <span>Скидка</span>
                  <span>−{formatUZS(discount())}</span>
                </div>
              </Show>
              <Show when={service() > 0}>
                <div class="flex justify-between">
                  <span>Обслуживание</span>
                  <span>{formatUZS(service())}</span>
                </div>
              </Show>
              <div class="flex justify-between border-t border-dashed border-black pt-1 text-[16px] font-bold">
                <span>ИТОГО</span>
                <span>{formatUZS(total())}</span>
              </div>
              <div class="mt-2 text-center">Спасибо!</div>
              <div class="mt-3 flex gap-2 print:hidden">
                <Button tone="primary" onClick={() => window.print()}>
                  Печать
                </Button>
                <Button tone="secondary" onClick={() => history.back()}>
                  Назад
                </Button>
              </div>
            </div>
          </div>
        );
      })()}
    </Show>
  );
}
