/** @jsxImportSource solid-js */
import { createMemo, createSignal, For, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatDate, formatPhone, formatUZS, initials, TRUST_LABELS } from '../../../shared/format';
import type { IconName } from '../../../shared/icon-paths';
import { CreditStats, LimitBar, TrustScale } from '../../debts/components/Credit.solid';
import { HistorySheet, NewDebtSheet, PaySheet } from '../../debts/components/DebtSheets.solid';
import { TrustBadge } from '../../debts/components/TrustBadge.solid';
import { trustVars } from '../../debts/debts.trust';
import type { DebtHistory } from '../../debts/debts.types';
import * as debtsApi from '../../debts/debts.api';
import CustomerPoints from '../../loyalty/components/CustomerPoints.solid';
import type { BusinessSettings } from '../../settings/settings.types';
import { botInvite, type TelegramInfo } from '../../settings/settings.telegram';
import * as settingsApi from '../../settings/settings.api';
import CustomerTrust from '../../trust/components/CustomerTrust.solid';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { ScreenPart } from '../../../solid/shared/ScreenPart.solid';
import { Alert, Avatar, AvatarFallback } from '../../../solid/components/ui/parts.solid';
import { Badge, ErrorState, IconButton, Sheet, Skeleton, lineLabel, lineRow, lineStack, lineValue, miniStat, statGrid, useToast } from '../../../solid/shared/ui';
import { infoSection, infoTitle } from '../customers.classes';
import { createCustomerModules } from '../customers.modules.solid';
import type { Customer, CustomerDetail } from '../customers.types';
import CustomerEditSheet from './CustomerEditSheet.solid';
import * as customersApi from '../customers.api';

/** «ⓘ Подробнее»: уровень доверия по цветам, как возвращает, поручитель, брони, визиты, данные */
function CustomerInfoSheet(props: { detail: CustomerDetail; onClose: () => void }) {
  const { hasModule } = useAuth();
  const withDebts = () => hasModule('debts');
  const settings = createLiveQuery({ fetch: () => settingsApi.getBusiness<BusinessSettings>(), topics: ['settings'] });
  const modules = createCustomerModules();
  const sections = createMemo(() =>
    modules()
      .flatMap((m) => m.sections ?? [])
      .filter((x) => !x.module || hasModule(x.module))
      .sort((a, b) => a.order - b.order),
  );
  const d = () => props.detail;
  const c = () => d().credit;
  return (
    <Sheet title={`Подробно · ${d().name}`} onClose={props.onClose}>
      <Show when={withDebts()}>
        <section class={infoSection}>
          <h3 class={infoTitle}>
            <Icon name="shield" size={20} /> Уровень доверия
          </h3>
          <TrustScale status={d().trustStatus} personalLimit={d().personalLimit} limits={settings.data() ? { normal: settings.data()!.creditLimitNormal, reliable: settings.data()!.creditLimitReliable } : null} />
          <Show when={c().suggestedStatus !== d().trustStatus}>
            <Alert variant="info">
              <Icon name="alert" size={20} />
              <span>
                По истории подходит «{TRUST_LABELS[c().suggestedStatus]}»: {c().suggestion.toLowerCase().replace(/\.$/, '')}. Решает администратор.
              </span>
            </Alert>
          </Show>
        </section>
        <section class={infoSection}>
          <h3 class={infoTitle}>
            <Icon name="history" size={20} /> Как возвращает долги
          </h3>
          <CreditStats credit={c()} />
        </section>
      </Show>

      <Show when={withDebts() && d().guarantor}>
        {(g) => (
          <section class={infoSection}>
            <h3 class={infoTitle}>
              <Icon name="users" size={20} /> Поручитель
            </h3>
            <div class="flex items-center justify-between gap-2">
              <span>
                <b>{g().name}</b>
                <Show when={g().phone}>
                  <span class="text-muted-foreground"> · {formatPhone(g().phone)}</span>
                </Show>
              </span>
              <TrustBadge status={g().trustStatus} />
            </div>
          </section>
        )}
      </Show>

      <For each={sections()}>{(x) => <ScreenPart load={x.load} props={{ get detail() { return props.detail; } }} />}</For>

      <section class={infoSection}>
        <h3 class={infoTitle}>
          <Icon name="user" size={20} /> Данные
        </h3>
        <div class={lineStack}>
          <div {...lineRow()}>
            <span class={lineLabel}>Телефон</span>
            <span class={lineValue}>{d().phone ? formatPhone(d().phone) : '—'}</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>В базе с</span>
            <span class={lineValue}>{formatDate(d().createdAt)}</span>
          </div>
          <div {...lineRow()}>
            <span class={lineLabel}>Согласие на хранение данных</span>
            <span class={lineValue}>{d().consentAt ? formatDate(d().consentAt!) : 'нет'}</span>
          </div>
          <Show when={d().defaultDiscountPct > 0}>
            <div {...lineRow()}>
              <span class={lineLabel}>Скидка по умолчанию</span>
              <span class={lineValue}>{d().defaultDiscountPct}%</span>
            </div>
          </Show>
          <Show when={d().note}>
            <div {...lineRow()}>
              <span class={lineLabel}>Заметка</span>
              <span class={lineValue} style={{ 'white-space': 'normal', 'text-align': 'right' }}>
                {d().note}
              </span>
            </div>
          </Show>
        </div>
      </section>
    </Sheet>
  );
}

function ActionTile(props: { icon: IconName; label: string; sub?: string; tone?: 'success' | 'primary'; onClick: () => void }) {
  return (
    <button
      type="button"
      class={cn(
        'flex min-h-14 w-full items-center gap-3 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left hover:border-border-strong [&>.icon:first-child]:text-primary',
        props.tone === 'success' && 'border-[color-mix(in_srgb,var(--in)_40%,transparent)] [&>.icon:first-child]:text-money-in',
      )}
      onClick={() => props.onClick()}
    >
      <Icon name={props.icon} size={20} />
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="font-semibold">{props.label}</span>
        <Show when={props.sub}>
          <span class="text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{props.sub}</span>
        </Show>
      </span>
      <Icon name="chevronRight" size={16} class="text-faint" />
    </button>
  );
}

/**
 * Карточка клиента — только главное: долг сейчас, лимит, срок, уровень доверия (как CustomerCard.tsx).
 * Живые данные (темы customers, debts, sessions): долг, записанный на кассе, или оплата долга с другого устройства
 * меняют открытую карточку сразу.
 */
export default function CustomerCard(props: { customerId: number; onClose: () => void; onChanged?: () => void; inline?: boolean }) {
  const { can, canAny, hasModule } = useAuth();
  // Модуль «Долги» выключен — карточка без долга, лимита и доверия: имя, телефон, визиты
  const withDebts = () => hasModule('debts');
  const canDebts = () => withDebts() && canAny('debts.manage', 'reports.view');
  const manage = () => can('debts.manage');
  const canEdit = () => canAny('session.start', 'debts.manage', 'settings.manage');
  const detail = createLiveQuery({ source: () => props.customerId, fetch: (id) => customersApi.getCustomer<CustomerDetail>(id), topics: ['customers', 'debts', 'sessions', 'bookings'] });
  const debtSource = createMemo(() => (canDebts() ? props.customerId : 0));
  const debt = createLiveQuery<DebtHistory | null, number>({
    source: debtSource,
    fetch: (id) => (id ? debtsApi.customerLedger<DebtHistory>(id) : Promise.resolve(null)),
    topics: ['debts'],
  });
  const [open, setOpen] = createSignal<string | null>(null);
  // Действия модулей (салон: краска и фото) — плитка и лист
  const modules = createCustomerModules();
  const actions = createMemo(() => modules().flatMap((m) => m.actions ?? []).filter((x) => !x.module || hasModule(x.module)));
  const action = () => actions().find((x) => `action:${x.key}` === open());
  const bot = createLiveQuery({ fetch: () => settingsApi.getTelegramInfo<TelegramInfo>() });
  const toast = useToast();
  const copyInvite = async () => {
    const link = bot.data()?.link;
    if (!link) return;
    try {
      await navigator.clipboard.writeText(botInvite(link));
      toast.success('Текст со ссылкой на бота скопирован — отправьте клиенту');
    } catch {
      toast.error('Не удалось скопировать');
    }
  };
  const d = () => detail.data();
  const h = () => debt.data();
  const balance = () => d()?.credit.balance ?? 0;
  const overdue = () => d()?.credit.currentOverdueDays ?? 0;

  const changed = () => {
    void detail.refresh();
    void debt.refresh();
    props.onChanged?.();
  };
  const closeAndRefresh = () => {
    setOpen(null);
    changed();
  };

  // Карточка рядом со списком закрывается Esc, если поверх неё ничего не открыто. Слушаем в фазе перехвата — раньше
  // окна: Esc, который закрывает «Подробно» или другое окно, карточку не закрывает (у React закрывались оба)
  onMount(() => {
    if (!props.inline) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !open() && !document.querySelector('[data-slot=sheet], [role=menu], [role=alertdialog]')) props.onClose();
    };
    window.addEventListener('keydown', onKey, true);
    onCleanup(() => window.removeEventListener('keydown', onKey, true));
  });

  const body = (): JSX.Element => (
    <Show when={!detail.error()} fallback={<ErrorState message={detail.error()} onRetry={detail.refresh} />}>
      <Show when={d()} fallback={<Skeleton lines={6} />}>
        {(x) => (
          <>
            <div class="flex items-center gap-3">
              <Avatar tone="solid" size="lg" class={cn(withDebts() && ['shadow-[0_0_0_3px_var(--surface),0_0_0_5px_var(--trust)]', trustVars[x().trustStatus]])}>
                <AvatarFallback>{initials(x().name)}</AvatarFallback>
              </Avatar>
              <div class="min-w-0 flex-1">
                <div class="text-[18px] font-bold [overflow-wrap:anywhere]">{x().name}</div>
                <Show when={x().phone} fallback={<span class="text-muted-foreground">без телефона</span>}>
                  <a class="inline-flex min-h-10 items-center gap-1.5 text-[15px] text-primary no-underline lg:min-h-8" href={`tel:${x().phone}`}>
                    <Icon name="phone" size={16} /> {formatPhone(x().phone)}
                  </a>
                </Show>
              </div>
              <Show when={withDebts()}>
                <button type="button" class="grid min-h-11 shrink-0 place-items-center rounded-full" onClick={() => setOpen('info')} aria-label="Уровень доверия — подробнее">
                  <TrustBadge status={x().trustStatus} />
                </button>
              </Show>
            </div>

            <Show when={withDebts()}>
              <div
                class={cn(
                  'flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3.5 [&_[data-slot=limit-head]]:flex-wrap',
                  balance() > 0 &&
                    (overdue() > 0
                      ? 'border-[color-mix(in_srgb,var(--out)_55%,transparent)] bg-[linear-gradient(0deg,var(--out-soft),var(--out-soft))]'
                      : 'border-[color-mix(in_srgb,var(--debt)_45%,transparent)] bg-[linear-gradient(0deg,var(--debt-soft),var(--debt-soft))]'),
                )}
              >
                <div class="flex flex-wrap items-start justify-between gap-2.5">
                  <div>
                    <div class="text-[13px] text-muted-foreground">{balance() > 0 ? 'Долг сейчас' : 'Долгов нет'}</div>
                    <div class={cn('tabular-nums text-[28px] leading-[1.15] font-extrabold', balance() > 0 ? (overdue() > 0 ? 'text-money-out' : 'text-money-debt') : 'text-money-in')}>{formatUZS(balance())}</div>
                  </div>
                  <Show when={balance() > 0}>
                    <div>
                      <Show
                        when={overdue() > 0}
                        fallback={
                          <Show when={x().credit.nextDueDate}>
                            <Badge tone="neutral" icon="calendar">
                              вернуть до {formatDate(x().credit.nextDueDate!)}
                            </Badge>
                          </Show>
                        }
                      >
                        <Badge tone="danger" icon="clock">
                          просрочка {overdue()} дн.
                        </Badge>
                      </Show>
                    </div>
                  </Show>
                </div>
                <LimitBar balance={balance()} limit={x().limit} />
              </div>
            </Show>

            <Show when={h() && h()!.total > 0}>
              <div class={statGrid}>
                <div class={miniStat}>
                  <span>Брал всего</span>
                  <b class="tabular-nums">{formatUZS(h()!.total)}</b>
                </div>
                <div class={miniStat}>
                  <span>Вернул</span>
                  <b class="tabular-nums text-money-in print:text-black">{formatUZS(h()!.paid)}</b>
                </div>
                <div class={miniStat}>
                  <span>Осталось</span>
                  <b class={`tabular-nums ${h()!.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(h()!.remaining)}</b>
                </div>
              </div>
            </Show>

            <Show when={manage()}>
              <div class={cn('grid gap-2', balance() > 0 && 'grid-cols-2')}>
                <ActionTile icon="plus" label="В долг" sub={x().trustStatus === 'stop' ? 'стоп-лист' : 'записать сумму'} onClick={() => setOpen('debt')} />
                <Show when={balance() > 0}>
                  <ActionTile icon="cash" tone="success" label="Оплата" sub={formatUZS(balance())} onClick={() => setOpen('pay')} />
                </Show>
              </div>
            </Show>

            <Show when={canDebts()}>
              <CustomerTrust customerId={x().id} />
            </Show>

            <CustomerPoints customerId={x().id} />

            <div class="grid grid-cols-[minmax(0,1fr)] gap-2">
              <Show when={canDebts()}>
                <ActionTile icon="history" label="История долгов" sub={h() ? `${h()!.events.length} записей` : undefined} onClick={() => setOpen('history')} />
              </Show>
              <For each={actions()}>{(a) => <ActionTile icon={a.icon} label={a.label} sub={a.sub} onClick={() => setOpen(`action:${a.key}`)} />}</For>
              <ActionTile icon="info" label="Подробно о клиенте" sub={withDebts() ? 'доверие, как возвращает, визиты' : 'визиты, брони, данные'} onClick={() => setOpen('info')} />
              <Show when={canEdit()}>
                <ActionTile icon="edit" label="Изменить данные" sub={withDebts() ? 'имя, телефон, уровень, лимит' : 'имя, телефон, заметка'} onClick={() => setOpen('edit')} />
              </Show>
              <Show when={bot.data()?.enabled && x().phone}>
                <ActionTile icon="send" label="Telegram-бот для клиента" sub="скопировать приглашение: долг и напоминания в Telegram" onClick={() => void copyInvite()} />
              </Show>
            </div>
          </>
        )}
      </Show>
    </Show>
  );

  const nested = (): JSX.Element => (
    <>
      <Show when={d() && open() === 'info'}>
        <CustomerInfoSheet detail={d()!} onClose={() => setOpen(null)} />
      </Show>
      <Show when={d() && action()}>
        {(a) => (
          <Sheet title={`${a().title} · ${d()!.name}`} onClose={() => setOpen(null)}>
            <ScreenPart load={a().load} props={{ customerId: d()!.id }} fallback={<Skeleton lines={3} />} />
          </Sheet>
        )}
      </Show>
      <Show when={open() === 'history'}>
        <HistorySheet customerId={props.customerId} onClose={() => setOpen(null)} onChanged={changed} />
      </Show>
      <Show when={d() && open() === 'edit'}>
        <CustomerEditSheet customer={JSON.parse(JSON.stringify(d())) as Customer} onClose={() => setOpen(null)} onDone={closeAndRefresh} />
      </Show>
      <Show when={d() && open() === 'pay'}>
        <PaySheet d={{ customerId: d()!.id, name: d()!.name, phone: d()!.phone, remaining: balance() }} onClose={() => setOpen(null)} onDone={closeAndRefresh} />
      </Show>
      <Show when={d() && open() === 'debt'}>
        <NewDebtSheet initial={{ customerId: d()!.id, customerName: d()!.name, phone: d()!.phone, trustStatus: d()!.trustStatus, debt: balance() }} onClose={() => setOpen(null)} onDone={closeAndRefresh} />
      </Show>
    </>
  );

  return (
    <Show
      when={props.inline}
      fallback={
        <Sheet title="Карточка клиента" onClose={props.onClose} actions={d() && <IconButton icon="info" label="Подробно о клиенте" onClick={() => setOpen('info')} />}>
          {body()}
          {nested()}
        </Sheet>
      }
    >
      <aside class="flex min-h-[70dvh] flex-col overflow-hidden rounded-lg border border-border bg-card lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6.5rem)] lg:min-h-0" aria-label="Карточка клиента">
        <div class="flex items-center gap-2 border-b border-border px-4 py-3">
          <div class="min-w-0 flex-1 text-[17px] font-extrabold">Карточка клиента</div>
          <Show when={d()}>
            <IconButton icon="info" label="Подробно о клиенте" onClick={() => setOpen('info')} />
          </Show>
          <IconButton icon="close" label="Закрыть" onClick={props.onClose} />
        </div>
        <div class="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4">{body()}</div>
        {nested()}
      </aside>
    </Show>
  );
}
