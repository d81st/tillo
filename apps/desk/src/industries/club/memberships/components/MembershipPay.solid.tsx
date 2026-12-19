/** @jsxImportSource solid-js */
import { createSignal, Show } from 'solid-js';
import { formatUZS, plural } from '../../../../shared/format';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Card, Switch } from '../../../../solid/components/ui/parts.solid';
import { Chips, SearchBox, Skeleton } from '../../../../solid/shared/ui';
import { hoursText } from '../memberships.model';
import type { Membership } from '../memberships.types';
import * as membershipsApi from '../memberships.api';

/**
 * Оплата времени абонементом в окне закрытия сессии (как MembershipPay.tsx). У сессии с клиентом — его абонементы;
 * без клиента — поиск по имени или телефону (сервер всё равно проверит, что часы — этого гостя).
 */
export default function MembershipPay(props: { customerId: number | null; value: Membership | null; onChange: (m: Membership | null) => void; covered: { minutes: number; amount: number } | null }) {
  const [on, setOn] = createSignal(false);
  const [q, setQ] = createSignal('');
  const own = createLiveQuery({ source: () => props.customerId, fetch: (cid) => (cid ? membershipsApi.customerMemberships<Membership[]>(cid) : Promise.resolve([] as Membership[])) });
  const found = createLiveQuery({
    source: () => [on(), props.customerId, q().trim()] as const,
    fetch: ([o, cid, text]) => (o && !cid && text.length >= 2 ? membershipsApi.listMemberships<Membership[]>(text) : Promise.resolve([] as Membership[])),
  });
  // Сначала тот, что сгорит раньше (бессрочные — в конце), при равенстве — где меньше осталось
  const ownActive = () =>
    (own.data() ?? [])
      .filter((m) => m.state === 'active')
      .sort((a, b) => (a.expiresAt ? new Date(a.expiresAt).getTime() : Infinity) - (b.expiresAt ? new Date(b.expiresAt).getTime() : Infinity) || a.minutesLeft - b.minutesLeft);
  const list = () => (props.customerId ? ownActive() : (found.data() ?? []).filter((m) => m.state === 'active'));
  const loadingList = () => (props.customerId ? own.loading() && !own.data() : found.loading() && q().trim().length >= 2 && !found.data());
  const hint = () => {
    const c = props.covered;
    if (props.value && c) return `Спишется ${hoursText(c.minutes)} — ${formatUZS(c.amount)} за время`;
    if (props.customerId) {
      const a = ownActive();
      return `У клиента ${a.length === 1 ? `«${a[0].name}», осталось ${hoursText(a[0].minutesLeft)}` : `${a.length} ${plural(a.length, 'абонемент', 'абонемента', 'абонементов')} — подставлен тот, что истекает раньше`}`;
    }
    return 'Часы спишутся с абонемента гостя, бар — оплачивается отдельно';
  };

  return (
    // У клиента нет действующих абонементов — переключатель не нужен
    <Show when={!(props.customerId && !own.loading() && ownActive().length === 0)}>
      <Card class="flex flex-col gap-2.5 px-3 py-2.5">
        <div class="flex items-start justify-between gap-3">
          <label for="pay-membership" class="min-w-0">
            <b class="block">Оплатить абонементом</b>
            <span class="text-[13px] text-muted-foreground">{hint()}</span>
          </label>
          <Switch
            id="pay-membership"
            checked={on()}
            onCheckedChange={(v) => {
              setOn(v);
              if (!v) props.onChange(null);
              else if (props.customerId && ownActive().length > 0) props.onChange(ownActive()[0]);
            }}
            aria-label="Оплатить абонементом"
          />
        </div>
        <Show when={on()}>
          <Show when={!props.customerId}>
            <SearchBox placeholder="Имя или телефон гостя" value={q()} onInput={(e) => setQ(e.currentTarget.value)} aria-label="Поиск абонемента" />
          </Show>
          <Show
            when={!loadingList()}
            fallback={<Skeleton lines={1} />}
          >
            <Show
              when={list().length > 0}
              fallback={
                <Show when={!props.customerId && q().trim().length >= 2}>
                  <div class="text-[13px] text-muted-foreground">Действующих абонементов не нашлось</div>
                </Show>
              }
            >
              <Show when={props.customerId ? list().length > 1 : true}>
                <Chips
                  value={props.value?.id ?? null}
                  onChange={(id) => props.onChange(list().find((m) => m.id === id) ?? null)}
                  options={list().map((m) => ({ value: m.id, label: `${props.customerId ? '' : `${m.customerName} · `}${m.name} · ${hoursText(m.minutesLeft)}${m.zone ? ` · «${m.zone}»` : ''}` }))}
                />
              </Show>
            </Show>
          </Show>
        </Show>
      </Card>
    </Show>
  );
}
