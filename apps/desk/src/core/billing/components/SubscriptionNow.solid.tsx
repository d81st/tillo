/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import type { Subscription } from '../../../shared/types';
import { subscriptionLine } from '../billing.text';

/** Что с подпиской сейчас: одна строка со сроком и тариф, если он выбран */
export default function SubscriptionNow(props: { subscription: Subscription }) {
  return (
    <div class="rounded-md bg-surface-2 px-3 py-2.5">
      <div class="text-[15px] font-semibold">{subscriptionLine(props.subscription)}</div>
      <Show when={props.subscription.planName}>
        <div class="mt-0.5 text-[13px] text-muted-foreground">Тариф «{props.subscription.planName}»</div>
      </Show>
    </div>
  );
}
