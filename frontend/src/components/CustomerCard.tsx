import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling } from '../shared/hooks';
import { formatDate, formatDateTime, formatPhone, formatUZS, initials, methodLabel, TRUST_LABELS } from '../shared/format';
import { Icon, type IconName } from '../shared/icons';
import { Badge, ErrorState, IconButton, Sheet, Skeleton, lineLabel, lineRow, lineStack, lineValue, useToast } from '../shared/ui';
import type { Booking, BusinessSettings, Customer, CustomerDetail, DebtHistory } from '../shared/types';
import { CreditStats, LimitBar, TrustBadge, TrustScale } from './Credit';
import { HistorySheet, NewDebtSheet, PaySheet } from './DebtSheets';
import CustomerEditSheet from './CustomerEditSheet';
import { botInvite, useTelegramInfo } from './TelegramBot';
import { cn } from '@/lib/utils';

/** Брони клиента: сколько раз бронировал, приходил и не приходил */
function CustomerBookings({ customerId }: { customerId: number }) {
  const data = usePolling(() => api<{ total: number; arrived: number; noShow: number; cancelled: number; rows: Booking[] }>(`/api/bookings/customers/${customerId}`), 0, [customerId]);
  const d = data.data;
  if (!d) return <Skeleton lines={1} />;
  if (d.total === 0) return <div className="muted">Броней не было</div>;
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
  const settings = usePolling(() => api<BusinessSettings>('/api/settings/business'), 0);
  const s = settings.data;
  const c = detail.credit;
  return (
    <Sheet title={`Подробно · ${detail.name}`} onClose={onClose}>
      {withDebts && (
      <>
      <section className="info-section">
        <h3 className="info-title">
          <Icon name="shield" size={20} /> Уровень доверия
        </h3>
        <TrustScale status={detail.trustStatus} personalLimit={detail.personalLimit} limits={s ? { normal: s.creditLimitNormal, reliable: s.creditLimitReliable } : null} />
        {c.suggestedStatus !== detail.trustStatus && (
          <div className="notice notice-info">
            <Icon name="alert" size={20} />
            <span>
              По истории подходит «{TRUST_LABELS[c.suggestedStatus]}»: {c.suggestion.toLowerCase().replace(/\.$/, '')}. Решает администратор.
            </span>
          </div>
        )}
      </section>

      <section className="info-section">
        <h3 className="info-title">
          <Icon name="history" size={20} /> Как возвращает долги
        </h3>
        <CreditStats credit={c} />
      </section>
      </>
      )}

      {withDebts && detail.guarantor && (
        <section className="info-section">
          <h3 className="info-title">
            <Icon name="users" size={20} /> Поручитель
          </h3>
          <div className="row-between">
            <span>
              <b>{detail.guarantor.name}</b>
              {detail.guarantor.phone && <span className="muted"> · {formatPhone(detail.guarantor.phone)}</span>}
            </span>
            <TrustBadge status={detail.guarantor.trustStatus} />
          </div>
        </section>
      )}

      {hasModule('bookings') && (
        <section className="info-section">
          <h3 className="info-title">
            <Icon name="calendar" size={20} /> Брони
          </h3>
          <CustomerBookings customerId={detail.id} />
        </section>
      )}

      {hasModule('stations') && (
        <section className="info-section">
          <h3 className="info-title">
            <Icon name="gamepad" size={20} /> Последние визиты
          </h3>
          {detail.sessions.length === 0 ? (
            <div className="muted">Визитов пока нет</div>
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

      <section className="info-section">
        <h3 className="info-title">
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

function ActionTile({ icon, label, sub, tone, onClick }: { icon: IconName; label: string; sub?: string; tone?: 'success' | 'primary'; onClick: () => void }) {
  return (
    <button type="button" className={`action-tile ${tone ? `action-tile-${tone}` : ''}`} onClick={onClick}>
      <Icon name={icon} size={20} />
      <span className="action-tile-text">
        <span className="action-tile-label">{label}</span>
        {sub && <span className="action-tile-sub">{sub}</span>}
      </span>
      <Icon name="chevronRight" size={16} className="action-tile-chev" />
    </button>
  );
}

/**
 * Карточка клиента — только главное: долг сейчас, лимит, срок, уровень доверия.
 * Остальное — отдельными окнами: «История», «ⓘ Подробнее», «Изменить», «Оплата», «Долг».
 */
export default function CustomerCard({ customerId, onClose, onChanged }: { customerId: number; onClose: () => void; onChanged?: () => void }) {
  const { can, canAny, hasModule } = useAuth();
  // Модуль «Долги» выключен — карточка без долга, лимита и доверия: имя, телефон, визиты
  const withDebts = hasModule('debts');
  const canDebts = withDebts && canAny('debts.manage', 'reports.view');
  const manage = can('debts.manage');
  const canEdit = canAny('session.start', 'debts.manage', 'settings.manage');
  const detail = usePolling(() => api<CustomerDetail>(`/api/customers/${customerId}`), 0, [customerId]);
  const debt = usePolling(() => (canDebts ? api<DebtHistory>(`/api/debts/customers/${customerId}`) : Promise.resolve(null)), 0, [customerId, canDebts]);
  const [open, setOpen] = useState<'info' | 'history' | 'edit' | 'pay' | 'debt' | null>(null);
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

  return (
    <Sheet
      title="Карточка клиента"
      onClose={onClose}
      actions={d && <IconButton icon="info" label="Подробно о клиенте" onClick={() => setOpen('info')} />}
    >
      {detail.error ? (
        <ErrorState message={detail.error} onRetry={detail.refresh} />
      ) : !d ? (
        <Skeleton lines={6} />
      ) : (
        <>
          <div className="cc-head">
            <div className={`avatar-lg ${withDebts ? `trust-ring trust-${d.trustStatus}` : ''}`}>{initials(d.name)}</div>
            <div className="cc-who">
              <div className="cc-name">{d.name}</div>
              {d.phone ? (
                <a className="cc-phone" href={`tel:${d.phone}`}>
                  <Icon name="phone" size={16} /> {formatPhone(d.phone)}
                </a>
              ) : (
                <span className="muted">без телефона</span>
              )}
            </div>
            {withDebts && (
              <button type="button" className="cc-trust" onClick={() => setOpen('info')} aria-label="Уровень доверия — подробнее">
                <TrustBadge status={d.trustStatus} />
              </button>
            )}
          </div>

          {withDebts && (
          <div className={`cc-debt ${balance > 0 ? (overdue > 0 ? 'is-overdue' : 'is-owing') : 'is-clear'}`}>
            <div className="cc-debt-top">
              <div>
                <div className="cc-debt-label">{balance > 0 ? 'Долг сейчас' : 'Долгов нет'}</div>
                <div className="cc-debt-value num">{formatUZS(balance)}</div>
              </div>
              {balance > 0 && (
                <div className="cc-due">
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
            <div className="grid-3">
              <div className="mini-stat">
                <span>Брал всего</span>
                <b className="num">{formatUZS(h.total)}</b>
              </div>
              <div className="mini-stat">
                <span>Вернул</span>
                <b className="num text-money-in print:text-black">{formatUZS(h.paid)}</b>
              </div>
              <div className="mini-stat">
                <span>Осталось</span>
                <b className={`num ${h.remaining > 0 ? 'text-money-out print:text-black' : 'text-money-in print:text-black'}`}>{formatUZS(h.remaining)}</b>
              </div>
            </div>
          )}

          <div className="action-tiles">
            {manage && balance > 0 && <ActionTile icon="cash" tone="success" label="Принять оплату" sub={`остаток ${formatUZS(balance)}`} onClick={() => setOpen('pay')} />}
            {manage && <ActionTile icon="plus" label="Записать долг" sub={d.trustStatus === 'stop' ? 'стоп-лист' : `можно ещё ${formatUZS(Math.max(0, d.limit - balance))}`} onClick={() => setOpen('debt')} />}
            {canDebts && <ActionTile icon="history" label="История долгов" sub={h ? `${h.events.length} записей` : undefined} onClick={() => setOpen('history')} />}
            <ActionTile icon="info" label="Подробно о клиенте" sub={withDebts ? 'доверие, как возвращает, визиты' : 'визиты, брони, данные'} onClick={() => setOpen('info')} />
            {canEdit && <ActionTile icon="edit" label="Изменить данные" sub={withDebts ? 'имя, телефон, уровень, лимит' : 'имя, телефон, заметка'} onClick={() => setOpen('edit')} />}
            {bot?.enabled && d.phone && <ActionTile icon="send" label="Telegram-бот для клиента" sub="скопировать приглашение: долг и напоминания в Telegram" onClick={copyInvite} />}
          </div>
        </>
      )}

      {d && open === 'info' && <CustomerInfoSheet detail={d} onClose={() => setOpen(null)} />}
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
    </Sheet>
  );
}
