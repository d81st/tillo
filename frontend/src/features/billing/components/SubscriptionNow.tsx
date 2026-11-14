import type { Subscription } from '../../../shared/types';
import { subscriptionLine } from '../billing.text';

/** Что с подпиской сейчас: одна строка со сроком и тариф, если он выбран */
export default function SubscriptionNow({ subscription: s }: { subscription: Subscription }) {
  return (
    <div className="rounded-md bg-surface-2 px-3 py-2.5">
      <div className="text-[15px] font-semibold">{subscriptionLine(s)}</div>
      {s.planName && <div className="mt-0.5 text-[13px] text-muted-foreground">Тариф «{s.planName}»</div>}
    </div>
  );
}
