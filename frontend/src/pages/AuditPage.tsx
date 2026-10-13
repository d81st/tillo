import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { useDebounced, usePolling } from '../shared/hooks';
import { formatDateTime } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh } from '../shared/summary';
import { Button, Chips, EmptyState, ErrorState, Sheet, Skeleton, Toolbar } from '../shared/ui';
import type { AuditRow } from '../shared/types';

const ACTIONS: Record<string, string> = {
  'session.move': 'Перенос сессии',
  'session.cancel': 'Отмена сессии',
  'session.late_start': 'Старт с опозданием',
  'plan.update': 'План зала изменён',
  'announcement.create': 'Новое объявление',
  'announcement.delete': 'Объявление снято',
  'session.amount_override': 'Изменение суммы сессии',
  'session.discount': 'Скидка',
  'session.emergency_stop': 'Аварийная остановка',
  'sale.delete': 'Удаление продажи',
  'shift.open': 'Открытие смены',
  'shift.close': 'Сдача смены',
  'shift.confirm': 'Подтверждение смены',
  'cash.withdrawal': 'Инкассация',
  'cash.deposit': 'Внесение наличных',
  'expense.create': 'Новый расход',
  'expense.delete': 'Удаление расхода',
  'debt.create': 'Новый долг',
  'debt.writeoff': 'Списание долга',
  'debt.payment_void': 'Отмена оплаты долга',
  'debt.correct': 'Исправление долга',
  'debt.limit_override': 'Долг сверх лимита / из стоп-листа',
  'debt.reminder': 'Напоминание о долге',
  'debt.payment_approve': 'Погашения утверждены владельцем',
  'debt.payment_dispute': 'Погашение: «не сходится»',
  'staff.create': 'Новый сотрудник',
  'staff.permissions': 'Изменение прав',
  'staff.password_reset': 'Сброс пароля',
  'staff.activate': 'Включение сотрудника',
  'staff.deactivate': 'Отключение сотрудника',
  'station.create': 'Новая точка',
  'station.rate_change': 'Изменение тарифа точки',
  'station.deactivate': 'Отключение точки',
  'station.delete': 'Удаление точки',
  'staff.delete': 'Удаление сотрудника',
  'booking.create': 'Новая бронь',
  'booking.update': 'Бронь изменена',
  'booking.cancel': 'Бронь отменена',
  'booking.arrive': 'Клиент пришёл по брони',
  'booking.no_show': 'Клиент не пришёл по брони',
  'data.reset': 'Очистка тестовых данных',
  'product.price_change': 'Изменение цены товара',
  'stock.writeoff': 'Списание товара',
  'stock.inventory': 'Инвентаризация',
  'settings.update': 'Настройки бизнеса',
  'rate_plan.create': 'Новый тарифный план',
  'rate_plan.update': 'Изменение тарифного плана',
  'rate_plan.delete': 'Удаление тарифного плана',
  'package.create': 'Новый пакет',
  'package.update': 'Изменение пакета',
  'package.delete': 'Удаление пакета',
  'customer.update': 'Изменение клиента',
  'customer.trust_change': 'Статус или лимит клиента',
  'settings.modules': 'Модули клуба',
  'settings.onboarding': 'Первая настройка клуба',
  'platform.club_create': 'Клуб зарегистрирован',
  'platform.club_rename': 'Клуб переименован администратором системы',
  'platform.club_block': 'Клуб заблокирован',
  'platform.club_unblock': 'Клуб разблокирован',
  'platform.owner_password_reset': 'Пароль владельца сброшен администратором системы',
};

const PAGE = 50;

export default function AuditPage() {
  const { hasModule } = useAuth();
  const [entity, setEntity] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const dq = useDebounced(q, 300);
  const data = usePolling(() => api<{ rows: AuditRow[]; total: number }>(`/api/audit?limit=${limit}&entity=${entity}&q=${encodeURIComponent(dq)}`), 0, [entity, dq, limit]);
  usePageRefresh(data.refresh);
  const rows = data.data?.rows ?? [];
  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh} />
      <div className="stack">
        <Chips scroll
          options={[
            { value: '', label: 'Всё' },
            { value: 'session', label: 'Сессии' },
            { value: 'sale', label: 'Продажи' },
            { value: 'shift', label: 'Смены' },
            { value: 'user', label: 'Сотрудники' },
            { value: 'customer', label: 'Долги' },
            { value: 'expense', label: 'Расходы' },
            { value: 'station', label: 'Точки' },
            ...(hasModule('bookings') ? [{ value: 'booking', label: 'Брони' }] : []),
            { value: 'product', label: 'Товары' },
          ]}
          value={entity}
          onChange={(v) => { setEntity(v); setLimit(PAGE); }}
        />
        <div className="search">
          <Icon name="search" size={16} />
          <input type="search" value={q} placeholder="Поиск по действию или причине" onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {data.error && <div className="mt"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      <div className="list mt">
        {data.loading && !data.data ? (
          <Skeleton lines={6} />
        ) : rows.length === 0 ? (
          <EmptyState icon="shield" title="Записей нет" />
        ) : (
          rows.map((r) => (
            <button key={r.id} type="button" className="item" onClick={() => setOpen(r)}>
              <div className="item-main">
                <div className="item-title">{ACTIONS[r.action] ?? r.action}</div>
                <div className="item-sub">
                  {formatDateTime(r.createdAt)} · {r.user ?? 'система'}
                  {r.entityId ? ` · ${r.entity} #${r.entityId}` : ''}
                </div>
                {r.note && <div className="item-sub">«{r.note}»</div>}
              </div>
              <Icon name="chevronRight" size={20} />
            </button>
          ))
        )}
        {data.data && rows.length < data.data.total && (
          <Button tone="secondary" block onClick={() => setLimit(limit + PAGE)}>
            Показать ещё
          </Button>
        )}
      </div>
      {open && (
        <Sheet title={ACTIONS[open.action] ?? open.action} onClose={() => setOpen(null)}>
          <dl className="kv">
            <dt>Когда</dt><dd>{formatDateTime(open.createdAt)}</dd>
            <dt>Кто</dt><dd>{open.user ?? 'система'}</dd>
            <dt>Объект</dt><dd>{open.entity}{open.entityId ? ` #${open.entityId}` : ''}</dd>
            {open.note && (<><dt>Причина</dt><dd>{open.note}</dd></>)}
          </dl>
          {open.oldValue != null && (<><b>Было</b><pre className="json">{JSON.stringify(open.oldValue, null, 2)}</pre></>)}
          {open.newValue != null && (<><b>Стало</b><pre className="json">{JSON.stringify(open.newValue, null, 2)}</pre></>)}
        </Sheet>
      )}
    </div>
  );
}
