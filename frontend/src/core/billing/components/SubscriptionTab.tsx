import { useAuth } from '../../../shared/auth';
import { formatDate, formatUZS, plural } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, EmptyState, ErrorState, Skeleton, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle } from '../../../shared/ui';
import { Alert } from '@/components/ui/alert';
import { Card, CardTitle } from '@/components/ui/card';
import * as billingApi from '../billing.api';
import { STATE_LABELS, STATE_TONES, daysText } from '../billing.text';
import SubscriptionNow from './SubscriptionNow';
import type { MySubscription } from '../billing.types';

const monthsText = (n: number) => `${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}`;

/** Настройки → «Подписка»: что сейчас, тарифы, как оплатить и история оплат */
export default function SubscriptionTab() {
  const { user } = useAuth();
  const data = usePolling(() => billingApi.loadSubscription<MySubscription>(), 120000);
  if (data.error && !data.data) return <ErrorState message={data.error} onRetry={data.refresh} />;
  if (!data.data) return <Skeleton lines={5} />;
  const { subscription: s, plans, payContact, graceDays, payments, quote } = data.data;

  return (
    <div className="flex flex-col gap-[14px] lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
      <Card>
        <CardTitle>
          <Icon name="shield" size={20} /> Подписка «{user?.businessName}»
          <Badge tone={STATE_TONES[s.state]}>{STATE_LABELS[s.state]}</Badge>
        </CardTitle>
        <SubscriptionNow subscription={s} />
        {s.state === 'expired' && (
          <Alert variant="danger" className="mt-3">
            <Icon name="lock" size={20} />
            <span>Данные сохранены и видны, но открыть смену, продать или изменить что-либо нельзя, пока подписка не оплачена.</span>
          </Alert>
        )}
        {(s.state === 'trial' || s.state === 'paid' || s.state === 'grace') && (
          <p className="mt-3 mb-0 text-[13px] text-muted-foreground">
            {s.state === 'grace'
              ? 'Когда льготные дни закончатся, данные останутся видны, но менять их будет нельзя — до оплаты.'
              : `После окончания срока ещё ${daysText(graceDays)} всё работает как обычно. Потом данные остаются видны, но менять их нельзя — до оплаты.`}
          </p>
        )}
        {s.state === 'free' && <p className="mt-3 mb-0 text-[13px] text-muted-foreground">Этот бизнес работает без ограничения по сроку — оплачивать ничего не нужно.</p>}
      </Card>

      {s.state !== 'free' && (
        <Card>
          <CardTitle>
            <Icon name="wallet" size={20} /> Как оплатить
          </CardTitle>
          {payContact ? (
            <p className="m-0 text-[15px] whitespace-pre-line">{payContact}</p>
          ) : (
            <p className="m-0 text-[14px] text-muted-foreground">Свяжитесь с тем, кто подключал вам Tillo, — он примет оплату и продлит срок.</p>
          )}
          <p className="mt-2 mb-0 text-[13px] text-muted-foreground">После оплаты срок продлевается от конца текущего периода — оставшиеся дни не сгорают.</p>
        </Card>
      )}

      {s.state !== 'free' && quote.priced && (
        <Card>
          <CardTitle>
            <Icon name="chart" size={20} /> Сколько стоит
          </CardTitle>
          <div className={cardList}>
            {quote.lines.map((l) => (
              <div {...cardItem()} key={l.title}>
                <div className={itemMain}>
                  <div className={itemTitle}>{l.title}</div>
                  {l.note && <div className={itemSub}>{l.note}</div>}
                </div>
                <div className={itemSide}>
                  <b className="tabular-nums">{l.amount ? formatUZS(l.amount) : '—'}</b>
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 mb-0 text-[15px]">
            Итого <b className="tabular-nums">{formatUZS(quote.month)}</b> в месяц
          </p>
          <p className="mt-1 mb-0 text-[13px] text-muted-foreground">
            За год вперёд — <b className="tabular-nums">{formatUZS(quote.year)}</b> (год по цене {quote.yearMonths} {plural(quote.yearMonths, 'месяца', 'месяцев', 'месяцев')}). Модуль, который вы включили позже, первые дни бесплатен.
          </p>
        </Card>
      )}

      {s.state !== 'free' && plans.length > 0 && (
        <Card>
          <CardTitle>
            <Icon name="grid" size={20} /> Тарифы
          </CardTitle>
          <div className={cardList}>
            {plans.map((p) => (
              <div {...cardItem()} key={p.id}>
                <div className={itemMain}>
                  <div className={itemTitle}>
                    {p.name}
                    {s.planName === p.name && <Badge tone="accent" className="ml-2">ваш тариф</Badge>}
                  </div>
                  {p.description && <div className={itemSub}>{p.description}</div>}
                </div>
                <div className={itemSide}>
                  <b className="tabular-nums">{formatUZS(p.price)}</b>
                  <small className="block text-[12px] text-muted-foreground">в месяц</small>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {user?.role === 'owner' && s.state !== 'free' && (
        <Card>
          <CardTitle>
            <Icon name="history" size={20} /> Оплаты
          </CardTitle>
          {payments.length === 0 ? (
            <EmptyState icon="wallet" title="Оплат пока нет" text="Здесь появится каждая принятая оплата подписки." />
          ) : (
            <div className={cardList}>
              {payments.map((p) => (
                <div {...cardItem()} key={p.id}>
                  <div className={itemMain}>
                    <div className={itemTitle}>
                      {monthsText(p.months)}
                      {p.planName ? ` · ${p.planName}` : ''}
                    </div>
                    <div className={itemSub}>
                      {formatDate(p.periodFrom)} — {formatDate(p.periodTo)}
                      {p.note ? ` · ${p.note}` : ''}
                    </div>
                  </div>
                  <div className={itemSide}>
                    <b className="tabular-nums">{formatUZS(p.amount)}</b>
                    <small className="block text-[12px] text-muted-foreground">{formatDate(p.createdAt)}</small>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
