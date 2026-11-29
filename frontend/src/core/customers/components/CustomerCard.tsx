import { useEffect, useState } from 'react';
import { useAuth } from '../../../shared/auth';
import { usePolling } from '../../../shared/hooks';
import { formatDate, formatDateTime, formatPhone, formatUZS, initials, methodLabel, TRUST_LABELS } from '../../../shared/format';
import { Icon, type IconName } from '../../../shared/icons';
import { Badge, ErrorState, IconButton, Sheet, Skeleton, lineLabel, lineRow, lineStack, lineValue, miniStat, statGrid, useToast } from '../../../shared/ui';
import type { Booking } from '../../../shared/types';
import type { BusinessSettings } from '../../settings';
import type { Customer, CustomerDetail } from '../customers.types';
import type { DebtHistory } from '../../debts';
import { CreditStats, debtsApi, HistorySheet, LimitBar, NewDebtSheet, PaySheet, TrustBadge, TrustScale, trustVars } from '../../debts';
import CustomerEditSheet from './CustomerEditSheet';
import { botInvite, settingsApi, useTelegramInfo } from '../../settings';
import { cn } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { bookingsApi } from '../../../industries/club/bookings';
import { ClientHistory } from '../../../industries/salon';
import { CustomerPoints } from '../../loyalty';
import * as customersApi from '../customers.api';

/** Брони клиента: сколько раз бронировал, приходил и не приходил */
function CustomerBookings({ customerId }: { customerId: number }) {
  const data = usePolling(() => bookingsApi.customerBookings<{ total: number; arrived: number; noShow: number; cancelled: number; rows: Booking[] }>(customerId), 0, [customerId]);
  const d = data.data;
  if (!d) return <Skeleton lines={1} />;
  if (d.total === 0) return <div className="text-muted-foreground">Броней не было</div>;
  return (
    <div className={lineStack}>
      <div {...lineRow()}><span className={lineLabel}>Бронировал</span><span className={lineValue}>{d.total} раз</span></div>
      <div {...lineRow()}><span className={lineLabel}>Пришёл</span><span className={cn(lineValue, 'text-money-in print:text-black')}>{d.arrived}</span></div>
      <div {...lineRow()}><span className={lineLabel}>Не пришёл</span><span className={cn(lineValue, d.noShow > 0 ? 'text-money-out print:text-black' : '')}>{d.noShow}</span></div>
      <div {...lineRow()}><span className={lineLabel}>Отменено</span><span className={lineValue}>{d.cancelled}</span></div>
      {d.rows[0] && <div {...lineRow()}><span className={lineLabel}>Последняя</span><span className={lineValue}>{formatDateTime(d.rows[0].startsAt)}</span></div>}
    </div>
  );
}

/** «ⓘ Подробнее»: уровень доверия по цветам, как возвращает, поручитель, брони, визиты, данные */
function CustomerInfoSheet({ detail, onClose }: { detail: CustomerDetail; onClose: () => void }) {
  const { hasModule } = useAuth();
  const withDebts = hasModule('debts');
  const settings = usePolling(() => settingsApi.getBusiness<BusinessSettings>(), 0);
  const s = settings.data;
  const c = detail.credit;
  return (
    <Sheet title={`Подробно · ${detail.name}`} onClose={onClose}>
      {withDebts && (
      <>
      <section className={infoSection}>
        <h3 className={infoTitle}>
          <Icon name="shield" size={20} /> Уровень доверия
        </h3>
        <TrustScale status={detail.trustStatus} personalLimit={detail.personalLimit} limits={s ? { normal: s.creditLimitNormal, reliable: s.creditLimitReliable } : null} />
        {c.suggestedStatus !== detail.trustStatus && (
          <Alert variant="info">
            <Icon name="alert" size={20} />
            <span>
              По истории подходит «{TRUST_LABELS[c.suggestedStatus]}»: {c.suggestion.toLowerCase().replace(/\.$/, '')}. Решает администратор.
            </span>
          </Alert>
        )}
      </section>

      <section className={infoSection}>
        <h3 className={infoTitle}>
          <Icon name="history" size={20} /> Как возвращает долги
        </h3>
        <CreditStats credit={c} />
      </section>
      </>
      )}

      {withDebts && detail.guarantor && (
        <section className={infoSection}>
          <h3 className={infoTitle}>
            <Icon name="users" size={20} /> Поручитель
          </h3>
          <div className="flex items-center justify-between gap-2">
            <span>
              <b>{detail.guarantor.name}</b>
              {detail.guarantor.phone && <span className="text-muted-foreground"> · {formatPhone(detail.guarantor.phone)}</span>}
            </span>
            <TrustBadge status={detail.guarantor.trustStatus} />
          </div>
        </section>
      )}

      {hasModule('bookings') && (
        <section className={infoSection}>
          <h3 className={infoTitle}>
            <Icon name="calendar" size={20} /> Брони
          </h3>
          <CustomerBookings customerId={detail.id} />
        </section>
      )}

      {hasModule('stations') && (
        <section className={infoSection}>
          <h3 className={infoTitle}>
            <Icon name="gamepad" size={20} /> Последние визиты
          </h3>
          {detail.sessions.length === 0 ? (
            <div className="text-muted-foreground">Визитов пока нет</div>
          ) : (
            <div className={lineStack}>
              {detail.sessions.slice(0, 10).map((v) => (
                <div {...lineRow()} key={v.id}>
                  <span className={lineLabel}>
                    <span>
                      {v.stationName}
                      <small style={{ display: 'block' }}>
                        {formatDateTime(v.startedAt)} · {methodLabel(v.paymentMethod)}
                      </small>
                    </span>
                  </span>
                  <span className={lineValue}>{formatUZS(v.total)}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <section className={infoSection}>
        <h3 className={infoTitle}>
          <Icon name="user" size={20} /> Данные
        </h3>
        <div className={lineStack}>
          <div {...lineRow()}><span className={lineLabel}>Телефон</span><span className={lineValue}>{detail.phone ? formatPhone(detail.phone) : '—'}</span></div>
          <div {...lineRow()}><span className={lineLabel}>В базе с</span><span className={lineValue}>{formatDate(detail.createdAt)}</span></div>
          <div {...lineRow()}>
            <span className={lineLabel}>Согласие на хранение данных</span>
            <span className={lineValue}>{detail.consentAt ? formatDate(detail.consentAt) : 'нет'}</span>
          </div>
          {hasModule('stations') && detail.defaultDiscountPct > 0 && (
            <div {...lineRow()}><span className={lineLabel}>Скидка по умолчанию</span><span className={lineValue}>{detail.defaultDiscountPct}%</span></div>
          )}
          {detail.note && <div {...lineRow()}><span className={lineLabel}>Заметка</span><span className={lineValue} style={{ whiteSpace: 'normal', textAlign: 'right' }}>{detail.note}</span></div>}
        </div>
      </section>
    </Sheet>
  );
}

/** Разделы «Подробно»: заголовок со значком, между разделами — линия */
const infoSection = 'flex flex-col gap-2.5 [section+&]:border-t [section+&]:border-border [section+&]:pt-3.5';
const infoTitle = 'flex items-center gap-2 text-[15px] font-bold [&_.icon]:text-muted-foreground';

function ActionTile({ icon, label, sub, tone, onClick }: { icon: IconName; label: string; sub?: string; tone?: 'success' | 'primary'; onClick: () => void }) {
  return (
    <button
      type="button"
      className={cn(
        'flex min-h-14 w-full items-center gap-3 rounded-md border border-border bg-surface-2 px-3 py-2.5 text-left hover:border-border-strong [&>.icon:first-child]:text-primary',
        tone === 'success' && 'border-[color-mix(in_srgb,var(--in)_40%,transparent)] [&>.icon:first-child]:text-money-in',
      )}
      onClick={onClick}
    >
      <Icon name={icon} size={20} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold">{label}</span>
        {sub && <span className="text-[12px] text-muted-foreground [overflow-wrap:anywhere]">{sub}</span>}
      </span>
      <Icon name="chevronRight" size={16} className="text-faint" />
    </button>
  );
}

/**
 * Карточка клиента — только главное: долг сейчас, лимит, срок, уровень доверия.
 * Остальное — отдельными окнами: «История», «ⓘ Подробнее», «Изменить», «Оплата», «Долг».
 */
export default function CustomerCard({
  customerId,
  onClose,
  onChanged,
  /** Рядом со списком, внутри страницы. Не перекрывает меню и шапку */
  inline = false,
}: {
  customerId: number;
  onClose: () => void;
  onChanged?: () => void;
  inline?: boolean;
}) {
  const { can, canAny, hasModule } = useAuth();
  // Модуль «Долги» выключен — карточка без долга, лимита и доверия: имя, телефон, визиты
  const withDebts = hasModule('debts');
  const canDebts = withDebts && canAny('debts.manage', 'reports.view');
  const manage = can('debts.manage');
  const canEdit = canAny('session.start', 'debts.manage', 'settings.manage');
  const detail = usePolling(() => customersApi.getCustomer<CustomerDetail>(customerId), 0, [customerId]);
  const debt = usePolling(() => (canDebts ? debtsApi.customerLedger<DebtHistory>(customerId) : Promise.resolve(null)), 0, [customerId, canDebts]);
  const [open, setOpen] = useState<'info' | 'history' | 'edit' | 'pay' | 'debt' | 'color' | null>(null);
  const bot = useTelegramInfo().data;
  const toast = useToast();
  const copyInvite = async () => {
    if (!bot?.link) return;
    try {
      await navigator.clipboard.writeText(botInvite(bot.link));
      toast.success('Текст со ссылкой на бота скопирован — отправьте клиенту');
    } catch {
      toast.error('Не удалось скопировать');
    }
  };
  const d = detail.data;
  const h = debt.data;
  const balance = d?.credit.balance ?? 0;
  const overdue = d?.credit.currentOverdueDays ?? 0;

  const changed = () => {
    detail.refresh();
    debt.refresh();
    onChanged?.();
  };
  const closeAndRefresh = () => {
    setOpen(null);
    changed();
  };

  useEffect(() => {
    if (!inline || open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inline, open, onClose]);

  const body = detail.error ? (
        <ErrorState message={detail.error} onRetry={detail.refresh} />
      ) : !d ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <div className="flex items-center gap-3">
            <Avatar tone="solid" size="lg" className={cn(withDebts && ['shadow-[0_0_0_3px_var(--surface),0_0_0_5px_var(--trust)]', trustVars[d.trustStatus]])}>
              <AvatarFallback>{initials(d.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="text-[18px] font-bold [overflow-wrap:anywhere]">{d.name}</div>
              {d.phone ? (
                <a className="inline-flex min-h-8 items-center gap-1.5 text-[15px] text-primary no-underline" href={`tel:${d.phone}`}>
                  <Icon name="phone" size={16} /> {formatPhone(d.phone)}
                </a>
              ) : (
                <span className="text-muted-foreground">без телефона</span>
              )}
            </div>
            {withDebts && (
              <button type="button" className="grid min-h-11 shrink-0 place-items-center rounded-full" onClick={() => setOpen('info')} aria-label="Уровень доверия — подробнее">
                <TrustBadge status={d.trustStatus} />
              </button>
            )}
          </div>

          {withDebts && (
          <div
            className={cn(
              'flex flex-col gap-3 rounded-lg border border-border bg-surface-2 p-3.5 [&_[data-slot=limit-head]]:flex-wrap',
              balance > 0 &&
                (overdue > 0
                  ? 'border-[color-mix(in_srgb,var(--out)_55%,transparent)] bg-[linear-gradient(0deg,var(--out-soft),var(--out-soft))]'
                  : 'border-[color-mix(in_srgb,var(--debt)_45%,transparent)] bg-[linear-gradient(0deg,var(--debt-soft),var(--debt-soft))]'),
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div>
                <div className="text-[13px] text-muted-foreground">{balance > 0 ? 'Долг сейчас' : 'Долгов нет'}</div>
                <div className={cn('tabular-nums text-[28px] leading-[1.15] font-extrabold', balance > 0 ? (overdue > 0 ? 'text-money-out' : 'text-money-debt') : 'text-money-in')}>{formatUZS(balance)}</div>
              </div>
              {balance > 0 && (
                <div>
                  {overdue > 0 ? (
                    <Badge tone="danger" icon="clock">просрочка {overdue} дн.</Badge>
                  ) : d.credit.nextDueDate ? (
                    <Badge tone="neutral" icon="calendar">вернуть до {formatDate(d.credit.nextDueDate)}</Badge>
                  ) : null}
                </div>
              )}
            </div>
            <LimitBar balance={balance} limit={d.limit} />
          </div>
          )}

          {h && h.total > 0 && (
            <div className={statGrid}>
              <div className={miniStat}>
                <span>Брал всего</span>
                <b className="tabular-nums">{formatUZS(h.total)}</b>
              </div>
              <div className={miniStat}>
                <span>Вернул</span>
                <b className="tabular-nums text-money-in print:text-black">{formatUZS(h.paid)}</b>
              </div>
              <div className={miniStat}>
                <span>Осталось</span>
                <b className={`tabular-nums ${h.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(h.remaining)}</b>
              </div>
            </div>
          )}

          {manage && (
            <div className={cn('grid gap-2', balance > 0 && 'grid-cols-2')}>
              <ActionTile icon="plus" label="В долг" sub={d.trustStatus === 'stop' ? 'стоп-лист' : 'записать сумму'} onClick={() => setOpen('debt')} />
              {balance > 0 && <ActionTile icon="cash" tone="success" label="Оплата" sub={formatUZS(balance)} onClick={() => setOpen('pay')} />}
            </div>
          )}

          <CustomerPoints customerId={d.id} />

          <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
            {canDebts && <ActionTile icon="history" label="История долгов" sub={h ? `${h.events.length} записей` : undefined} onClick={() => setOpen('history')} />}
            {hasModule('salon') && <ActionTile icon="camera" label="Краска и фото" sub="формула окрашивания и снимки" onClick={() => setOpen('color')} />}
            <ActionTile icon="info" label="Подробно о клиенте" sub={withDebts ? 'доверие, как возвращает, визиты' : 'визиты, брони, данные'} onClick={() => setOpen('info')} />
            {canEdit && <ActionTile icon="edit" label="Изменить данные" sub={withDebts ? 'имя, телефон, уровень, лимит' : 'имя, телефон, заметка'} onClick={() => setOpen('edit')} />}
            {bot?.enabled && d.phone && <ActionTile icon="send" label="Telegram-бот для клиента" sub="скопировать приглашение: долг и напоминания в Telegram" onClick={copyInvite} />}
          </div>
        </>
      );

  const nested = (
    <>
      {d && open === 'info' && <CustomerInfoSheet detail={d} onClose={() => setOpen(null)} />}
      {d && open === 'color' && (
        <Sheet title={`Краска и фото · ${d.name}`} onClose={() => setOpen(null)}>
          <ClientHistory customerId={d.id} />
        </Sheet>
      )}
      {open === 'history' && <HistorySheet customerId={customerId} onClose={() => setOpen(null)} onChanged={changed} />}
      {d && open === 'edit' && <CustomerEditSheet customer={d as Customer} onClose={() => setOpen(null)} onDone={closeAndRefresh} />}
      {d && open === 'pay' && <PaySheet d={{ customerId: d.id, name: d.name, phone: d.phone, remaining: balance }} onClose={() => setOpen(null)} onDone={closeAndRefresh} />}
      {d && open === 'debt' && (
        <NewDebtSheet
          initial={{ customerId: d.id, customerName: d.name, phone: d.phone, trustStatus: d.trustStatus, debt: balance }}
          onClose={() => setOpen(null)}
          onDone={closeAndRefresh}
        />
      )}
    </>
  );

  if (inline) {
    return (
      <aside
        className="flex min-h-[70dvh] flex-col overflow-hidden rounded-lg border border-border bg-card lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6.5rem)] lg:min-h-0"
        aria-label="Карточка клиента"
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <div className="min-w-0 flex-1 text-[17px] font-extrabold">Карточка клиента</div>
          {d && <IconButton icon="info" label="Подробно о клиенте" onClick={() => setOpen('info')} />}
          <IconButton icon="close" label="Закрыть" onClick={onClose} />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4">{body}</div>
        {nested}
      </aside>
    );
  }

  return (
    <Sheet
      title="Карточка клиента"
      onClose={onClose}
      actions={d && <IconButton icon="info" label="Подробно о клиенте" onClick={() => setOpen('info')} />}
    >
      {body}
      {nested}
    </Sheet>
  );
}
