import { useState } from 'react';
import { formatUZS, plural } from '../../../../shared/format';
import { usePolling } from '../../../../shared/hooks';
import { Chips, SearchBox, Skeleton } from '../../../../shared/ui';
import { Card } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { hoursText } from '../memberships.model';
import type { Membership } from '../memberships.types';
import * as membershipsApi from '../memberships.api';

/**
 * Оплата времени абонементом в окне закрытия сессии. У сессии с клиентом — его абонементы;
 * без клиента — поиск по имени или телефону (сервер всё равно проверит, что часы — этого гостя).
 */
export default function MembershipPay({
  customerId,
  value,
  onChange,
  covered,
}: {
  customerId: number | null;
  value: Membership | null;
  onChange: (m: Membership | null) => void;
  /** Сколько минут и на какую сумму покроет выбранный абонемент */
  covered: { minutes: number; amount: number } | null;
}) {
  const [on, setOn] = useState(false);
  const [q, setQ] = useState('');
  const own = usePolling(() => (customerId ? membershipsApi.customerMemberships<Membership[]>(customerId) : Promise.resolve([] as Membership[])), 0, [customerId]);
  const found = usePolling(() => (on && !customerId && q.trim().length >= 2 ? membershipsApi.listMemberships<Membership[]>(q.trim()) : Promise.resolve([] as Membership[])), 0, [on, customerId, q]);
  // Сначала тот, что сгорит раньше (бессрочные — в конце), при равенстве — где меньше осталось
  const ownActive = (own.data ?? [])
    .filter((m) => m.state === 'active')
    .sort((a, b) => (a.expiresAt ? new Date(a.expiresAt).getTime() : Infinity) - (b.expiresAt ? new Date(b.expiresAt).getTime() : Infinity) || a.minutesLeft - b.minutesLeft);
  // У клиента нет действующих абонементов — переключатель не нужен
  if (customerId && !own.loading && ownActive.length === 0) return null;
  const list = customerId ? ownActive : (found.data ?? []).filter((m) => m.state === 'active');

  return (
    <Card className="flex flex-col gap-2.5 px-3 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <label htmlFor="pay-membership" className="min-w-0">
          <b className="block">Оплатить абонементом</b>
          <span className="text-[13px] text-muted-foreground">
            {value && covered
              ? `Спишется ${hoursText(covered.minutes)} — ${formatUZS(covered.amount)} за время`
              : customerId
                ? `У клиента ${ownActive.length === 1 ? `«${ownActive[0].name}», осталось ${hoursText(ownActive[0].minutesLeft)}` : `${ownActive.length} ${plural(ownActive.length, 'абонемент', 'абонемента', 'абонементов')} — подставлен тот, что истекает раньше`}`
                : 'Часы спишутся с абонемента гостя, бар — оплачивается отдельно'}
          </span>
        </label>
        <Switch
          id="pay-membership"
          checked={on}
          onCheckedChange={(v) => {
            setOn(v);
            if (!v) onChange(null);
            else if (customerId && ownActive.length > 0) onChange(ownActive[0]);
          }}
          aria-label="Оплатить абонементом"
        />
      </div>
      {on && (
        <>
          {!customerId && <SearchBox placeholder="Имя или телефон гостя" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Поиск абонемента" />}
          {(customerId ? own.loading && !own.data : found.loading && q.trim().length >= 2 && !found.data) ? (
            <Skeleton lines={1} />
          ) : list.length > 0 ? (
            (customerId ? list.length > 1 : true) && (
              <Chips
                value={value?.id ?? null}
                onChange={(id) => onChange(list.find((m) => m.id === id) ?? null)}
                options={list.map((m) => ({
                  value: m.id,
                  label: `${customerId ? '' : `${m.customerName} · `}${m.name} · ${hoursText(m.minutesLeft)}${m.zone ? ` · «${m.zone}»` : ''}`,
                }))}
              />
            )
          ) : (
            !customerId && q.trim().length >= 2 && <div className="text-[13px] text-muted-foreground">Действующих абонементов не нашлось</div>
          )}
        </>
      )}
    </Card>
  );
}
