/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { formatDate, formatUZS, plural } from '../../../shared/format';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Alert, Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Badge, EmptyState, ErrorState, Skeleton, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle } from '../../../solid/shared/ui';
import { STATE_LABELS, STATE_TONES, daysText, subscriptionLine } from '../billing.text';
import type { MySubscription } from '../billing.types';
import * as billingApi from '../billing.api';

const monthsText = (n: number) => `${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}`;

/**
 * Настройки → «Подписка» (как SubscriptionTab.tsx): что сейчас, сколько стоит, тарифы, как оплатить и история оплат.
 * Живые данные (тема billing): оплату или новый срок вносит администратор системы — вкладка у владельца обновится сама
 * (раньше — раз в 2 минуты).
 */
export default function SubscriptionTab() {
  const { user } = useAuth();
  const data = createLiveQuery({ fetch: () => billingApi.loadSubscription<MySubscription>(), topics: ['billing'], pollMs: 120000 });
  return (
    <Show when={data.data()} fallback={<Show when={data.error()} fallback={<Skeleton lines={5} />}>{<ErrorState message={data.error()} onRetry={() => void data.refresh()} />}</Show>}>
      {(d) => {
        const s = () => d().subscription;
        const paidLike = () => s().state !== 'free';
        return (
          <div class="flex flex-col gap-[14px] lg:grid lg:grid-cols-2 lg:items-start lg:gap-4">
            <Card>
              <CardTitle>
                <Icon name="shield" size={20} /> Подписка «{user()?.businessName}»<Badge tone={STATE_TONES[s().state]}>{STATE_LABELS[s().state]}</Badge>
              </CardTitle>
              <div class="rounded-md bg-surface-2 px-3 py-2.5">
                <div class="text-[15px] font-semibold">{subscriptionLine(s())}</div>
                <Show when={s().planName}>
                  <div class="mt-0.5 text-[13px] text-muted-foreground">Тариф «{s().planName}»</div>
                </Show>
              </div>
              <Show when={s().state === 'expired'}>
                <Alert variant="danger" class="mt-3">
                  <Icon name="lock" size={20} />
                  <span>Данные сохранены и видны, но открыть смену, продать или изменить что-либо нельзя, пока подписка не оплачена.</span>
                </Alert>
              </Show>
              <Show when={s().state === 'trial' || s().state === 'paid' || s().state === 'grace'}>
                <p class="mt-3 mb-0 text-[13px] text-muted-foreground">
                  {s().state === 'grace'
                    ? 'Когда льготные дни закончатся, данные останутся видны, но менять их будет нельзя — до оплаты.'
                    : `После окончания срока ещё ${daysText(d().graceDays)} всё работает как обычно. Потом данные остаются видны, но менять их нельзя — до оплаты.`}
                </p>
              </Show>
              <Show when={s().state === 'free'}>
                <p class="mt-3 mb-0 text-[13px] text-muted-foreground">Этот бизнес работает без ограничения по сроку — оплачивать ничего не нужно.</p>
              </Show>
            </Card>

            <Show when={paidLike()}>
              <Card>
                <CardTitle>
                  <Icon name="wallet" size={20} /> Как оплатить
                </CardTitle>
                <Show when={d().payContact} fallback={<p class="m-0 text-[14px] text-muted-foreground">Свяжитесь с тем, кто подключал вам Tillo, — он примет оплату и продлит срок.</p>}>
                  <p class="m-0 text-[15px] whitespace-pre-line">{d().payContact}</p>
                </Show>
                <p class="mt-2 mb-0 text-[13px] text-muted-foreground">После оплаты срок продлевается от конца текущего периода — оставшиеся дни не сгорают.</p>
              </Card>
            </Show>

            <Show when={paidLike() && d().quote.priced}>
              <Card>
                <CardTitle>
                  <Icon name="chart" size={20} /> Сколько стоит
                </CardTitle>
                <div class={cardList}>
                  <For each={d().quote.lines}>
                    {(l) => (
                      <div {...cardItem()}>
                        <div class={itemMain}>
                          <div class={itemTitle}>{l.title}</div>
                          <Show when={l.note}>
                            <div class={itemSub}>{l.note}</div>
                          </Show>
                        </div>
                        <div class={itemSide}>
                          <b class="tabular-nums">{l.amount ? formatUZS(l.amount) : '—'}</b>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
                <p class="mt-3 mb-0 text-[15px]">
                  Итого <b class="tabular-nums">{formatUZS(d().quote.month)}</b> в месяц
                </p>
                <p class="mt-1 mb-0 text-[13px] text-muted-foreground">
                  За год вперёд — <b class="tabular-nums">{formatUZS(d().quote.year)}</b> (год по цене {d().quote.yearMonths} {plural(d().quote.yearMonths, 'месяца', 'месяцев', 'месяцев')}). Модуль, который
                  вы включили позже, первые дни бесплатен.
                </p>
              </Card>
            </Show>

            <Show when={paidLike() && d().plans.length > 0}>
              <Card>
                <CardTitle>
                  <Icon name="grid" size={20} /> Тарифы
                </CardTitle>
                <div class={cardList}>
                  <For each={d().plans}>
                    {(p) => (
                      <div {...cardItem()}>
                        <div class={itemMain}>
                          <div class={itemTitle}>
                            {p.name}
                            <Show when={s().planName === p.name}>
                              <Badge tone="accent" class="ml-2">
                                ваш тариф
                              </Badge>
                            </Show>
                          </div>
                          <Show when={p.description}>
                            <div class={itemSub}>{p.description}</div>
                          </Show>
                        </div>
                        <div class={itemSide}>
                          <b class="tabular-nums">{formatUZS(p.price)}</b>
                          <small class="block text-[12px] text-muted-foreground">в месяц</small>
                        </div>
                      </div>
                    )}
                  </For>
                </div>
              </Card>
            </Show>

            <Show when={user()?.role === 'owner' && paidLike()}>
              <Card>
                <CardTitle>
                  <Icon name="history" size={20} /> Оплаты
                </CardTitle>
                <Show when={d().payments.length > 0} fallback={<EmptyState icon="wallet" title="Оплат пока нет" text="Здесь появится каждая принятая оплата подписки." />}>
                  <div class={cardList}>
                    <For each={d().payments}>
                      {(p) => (
                        <div {...cardItem()}>
                          <div class={itemMain}>
                            <div class={itemTitle}>
                              {monthsText(p.months)}
                              {p.planName ? ` · ${p.planName}` : ''}
                            </div>
                            <div class={itemSub}>
                              {formatDate(p.periodFrom)} — {formatDate(p.periodTo)}
                              {p.note ? ` · ${p.note}` : ''}
                            </div>
                          </div>
                          <div class={itemSide}>
                            <b class="tabular-nums">{formatUZS(p.amount)}</b>
                            <small class="block text-[12px] text-muted-foreground">{formatDate(p.createdAt)}</small>
                          </div>
                        </div>
                      )}
                    </For>
                  </div>
                </Show>
              </Card>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}
