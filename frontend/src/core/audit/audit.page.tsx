import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { useDebounced, useMediaQuery, usePolling } from '../../shared/hooks';
import { formatDateTime, formatTime, isoDate, todayISO, addDays } from '../../shared/format';
import { Icon, type IconName } from '../../shared/icons';
import { usePageRefresh } from '../../shared/summary';
import { Button, Chips, EmptyState, ErrorState, SearchBox, Sheet, Skeleton, Toolbar, cardItem, cardList, itemMain, itemSub, itemTitle, kvGrid } from '../../shared/ui';
import type { AuditRow } from './audit.types';
import DataTable from '../../shared/DataTable';
import { cn } from '@/lib/utils';
import * as auditApi from './audit.api';

/** Значение «было/стало» как JSON */
const json = 'rounded-[8px] bg-surface-2 p-2 font-[family-name:ui-monospace,SFMono-Regular,Menlo,monospace] text-[12px] [word-break:break-word] whitespace-pre-wrap text-muted-foreground';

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
  'session.extend': 'Продление сессии',
  'session.unextend': 'Продление убрано',
  'session.early_finish': 'Досрочное завершение',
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
  'stock.in': 'Приход товара',
  'stock.to_bar': 'Выдача товара в бар',
  'stock.to_warehouse': 'Возврат товара на склад',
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
  'settings.modules': 'Модули бизнеса',
  'settings.onboarding': 'Первая настройка бизнеса',
  'platform.business_create': 'Бизнес зарегистрирован',
  'signup.business_create': 'Бизнес зарегистрирован владельцем',
  'platform.subscription_payment': 'Оплата подписки принята',
  'platform.subscription_access': 'Доступ без оплаты изменён администратором системы',
  'platform.business_rename': 'Бизнес переименован администратором системы',
  'platform.business_block': 'Бизнес заблокирован',
  'platform.business_unblock': 'Бизнес разблокирован',
  'settings.owner_works': 'Владелец за кассой (старая настройка)',
  'staff.attach_admin': 'Админ подключён из другого бизнеса',
  'staff.master': 'Настройки мастера',
  'stock.receipt': 'Приход от поставщика',
  'supplier.create': 'Новый поставщик',
  'hotel.room': 'Новый номер гостиницы',
  'hotel.prepay': 'Предоплата за проживание',
  'hotel.checkout': 'Выезд гостя',
  'hotel.cancel': 'Бронь номера отменена',
  'hotel.charge_remove': 'Убран товар из счёта номера',
  'shop.pay': 'Оплата заказа магазина',
  'shop.cancel': 'Заказ магазина отменён',
  'shop.online_settings': 'Заказы из Telegram: настройка изменена',
  'delivery.advance': 'Статус доставки',
  'supplier.payment': 'Оплата поставщику',
  'sale.return': 'Возврат товара покупателем',
  'product.by_weight': 'Товар на вес / поштучно',
  'product.options': 'Добавки к блюду',
  'cafe.settings': 'Настройки кафе',
  'cafe.discount': 'Скидка на заказ',
  'cafe.item_cancel': 'Отмена позиции заказа',
  'cafe.order_cancel': 'Отмена заказа',
  'cafe.table_create': 'Новый стол',
  'salon.settings': 'Настройки салона',
  'salon.schedule': 'График мастера',
  'salon.day_off': 'Выходной мастера',
  'salon.day_off_remove': 'Выходной отменён',
  'service.create': 'Новая услуга',
  'service.price_change': 'Изменение цены услуги',
  'visit.cancel': 'Запись отменена',
  'visit.discount': 'Скидка на визит',
  'visit.online_booking': 'Запись через Telegram',
  'visit.online_cancel': 'Клиент отменил запись в Telegram',
  'platform.owner_password_reset': 'Пароль владельца сброшен администратором системы',
};

const PAGE = 50;

/** Раздел записи журнала: значок и цвет метки */
/** Цвет значка раздела: мягкий фон и насыщенный значок */
const TONE: Record<string, string> = {
  accent: 'bg-[var(--accent-soft)] text-primary',
  card: 'bg-[var(--card-soft)] text-money-card',
  in: 'bg-[var(--in-soft)] text-money-in',
  out: 'bg-[var(--out-soft)] text-money-out',
  debt: 'bg-[var(--debt-soft)] text-money-debt',
  pause: 'bg-[color-mix(in_srgb,var(--pause)_16%,transparent)] text-pause',
  muted: 'bg-surface-2 text-muted-foreground',
};

const KIND: Record<string, { icon: IconName; label: string; tone: string }> = {
  session: { icon: 'timer', label: 'Сессия', tone: 'accent' },
  sale: { icon: 'cup', label: 'Продажа', tone: 'card' },
  shift: { icon: 'shift', label: 'Смена', tone: 'in' },
  user: { icon: 'users', label: 'Сотрудник', tone: 'pause' },
  customer: { icon: 'debt', label: 'Клиент', tone: 'debt' },
  debt: { icon: 'debt', label: 'Долг', tone: 'debt' },
  payment: { icon: 'cash', label: 'Оплата', tone: 'in' },
  expense: { icon: 'wallet', label: 'Расход', tone: 'out' },
  station: { icon: 'grid', label: 'Точка', tone: 'accent' },
  booking: { icon: 'calendar', label: 'Бронь', tone: 'card' },
  product: { icon: 'box', label: 'Товар', tone: 'card' },
  plan: { icon: 'map', label: 'План зала', tone: 'accent' },
  announcement: { icon: 'bell', label: 'Объявление', tone: 'pause' },
  business: { icon: 'settings', label: 'Настройки', tone: 'muted' },
  cafe_order: { icon: 'receipt', label: 'Заказ', tone: 'card' },
  hotel_room: { icon: 'moon', label: 'Номер', tone: 'accent' },
  hotel_stay: { icon: 'moon', label: 'Проживание', tone: 'card' },
  shop_order: { icon: 'store', label: 'Заказ магазина', tone: 'card' },
  cafe_table: { icon: 'grid', label: 'Стол', tone: 'accent' },
  visit: { icon: 'scissors', label: 'Запись', tone: 'card' },
  service: { icon: 'tag', label: 'Услуга', tone: 'accent' },
  supplier: { icon: 'truck', label: 'Поставщик', tone: 'out' },
  receipt: { icon: 'truck', label: 'Приход', tone: 'card' },
  rate_plan: { icon: 'clock', label: 'Тариф', tone: 'accent' },
  package: { icon: 'gift', label: 'Пакет', tone: 'accent' },
};
const kindOf = (e: string) => KIND[e] ?? { icon: 'shield' as IconName, label: e, tone: 'muted' };

function dayLabel(day: string): string {
  if (day === todayISO()) return 'Сегодня';
  if (day === addDays(todayISO(), -1)) return 'Вчера';
  return new Date(`${day}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' });
}

/** Было → стало: значения рядом, чтобы видно было, что изменилось */
function Changes({ r }: { r: AuditRow }) {
  if (r.oldValue == null && r.newValue == null) return <div className="text-muted-foreground">Без подробностей.</div>;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3">
      {r.oldValue != null && (
        <div>
          <b className="mb-1 block text-[13px] text-muted-foreground">Было</b>
          <pre className={`${json} m-0 max-h-[280px] overflow-auto`}>{JSON.stringify(r.oldValue, null, 2)}</pre>
        </div>
      )}
      {r.newValue != null && (
        <div>
          <b className="mb-1 block text-[13px] text-muted-foreground">Стало</b>
          <pre className={`${json} m-0 max-h-[280px] overflow-auto`}>{JSON.stringify(r.newValue, null, 2)}</pre>
        </div>
      )}
    </div>
  );
}

export default function AuditPage() {
  const { hasModule } = useAuth();
  const [entity, setEntity] = useState('');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<AuditRow | null>(null);
  const dq = useDebounced(q, 300);
  const data = usePolling(() => auditApi.loadAudit<{ rows: AuditRow[]; total: number }>(limit, entity, encodeURIComponent(dq)), 0, [entity, dq, limit]);
  usePageRefresh(data.refresh);
  const rows = data.data?.rows ?? [];
  const desktop = useMediaQuery('(min-width: 1024px)');
  const days = [...new Set(rows.map((r) => isoDate(new Date(r.createdAt))))];
  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh} />
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <Chips scroll
          className="lg:m-0 lg:min-w-0 lg:flex-1 lg:flex-nowrap lg:overflow-x-auto lg:py-0.5 lg:[scrollbar-width:none] lg:[mask-image:linear-gradient(90deg,#000_calc(100%-32px),transparent)] lg:[&>*]:flex-none"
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
        <SearchBox className="lg:m-0 lg:flex-[0_0_300px]" type="search" value={q} placeholder="Поиск по действию или причине" onChange={(e) => setQ(e.target.value)}/>
      </div>
      {data.error && <div className="mt-3"><ErrorState message={data.error} onRetry={data.refresh} /></div>}
      <div className={cn(cardList, 'mt-3')}>
        {data.loading && !data.data ? (
          <Skeleton lines={6} />
        ) : rows.length === 0 ? (
          <EmptyState icon="shield" title="Записей нет" />
        ) : desktop ? (
          days.map((day) => (
            <section key={day} className="mb-[14px] flex flex-col gap-2">
              <div className="text-[12.5px] font-extrabold uppercase tracking-[0.05em] text-muted-foreground">{dayLabel(day)}</div>
              <DataTable
                rows={rows.filter((r) => isoDate(new Date(r.createdAt)) === day)}
                rowKey={(r) => r.id}
                caption={`Журнал за ${dayLabel(day)}`}
                expand={(r) => <Changes r={r} />}
                columns={[
                  { key: 't', title: 'Время', width: '76px', render: (r) => <span className="text-muted-foreground tabular-nums">{formatTime(r.createdAt)}</span> },
                  {
                    key: 'a',
                    title: 'Действие',
                    render: (r) => {
                      const k = kindOf(r.entity);
                      return (
                        <span className="inline-flex min-w-0 items-center gap-2.5 [&_b]:font-bold">
                          <span className={`grid size-7 flex-none place-items-center rounded-[8px] ${TONE[k.tone] ?? TONE.muted}`} aria-hidden>
                            <Icon name={k.icon} size={16} />
                          </span>
                          <b>{ACTIONS[r.action] ?? r.action}</b>
                        </span>
                      );
                    },
                  },
                  { key: 'u', title: 'Кто', width: '18%', render: (r) => r.user ?? <span className="text-faint">система</span> },
                  {
                    key: 'o',
                    title: 'Объект',
                    width: '15%',
                    render: (r) => (
                      <span className="text-muted-foreground">
                        {kindOf(r.entity).label}
                        {r.entityId ? ` #${r.entityId}` : ''}
                      </span>
                    ),
                  },
                  { key: 'n', title: 'Причина', width: '26%', render: (r) => (r.note ? <span className="line-clamp-2 text-[13px] text-muted-foreground">«{r.note}»</span> : <span className="text-faint">—</span>) },
                ]}
              />
            </section>
          ))
        ) : (
          rows.map((r) => (
            <button key={r.id} type="button" {...cardItem({ button: true })} onClick={() => setOpen(r)}>
              <div className={itemMain}>
                <div className={itemTitle}>{ACTIONS[r.action] ?? r.action}</div>
                <div className={itemSub}>
                  {formatDateTime(r.createdAt)} · {r.user ?? 'система'}
                  {r.entityId ? ` · ${kindOf(r.entity).label.toLowerCase()} №${r.entityId}` : ''}
                </div>
                {r.note && <div className={itemSub}>«{r.note}»</div>}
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
          <dl className={kvGrid}>
            <dt>Когда</dt><dd>{formatDateTime(open.createdAt)}</dd>
            <dt>Кто</dt><dd>{open.user ?? 'система'}</dd>
            <dt>Объект</dt><dd>{kindOf(open.entity).label}{open.entityId ? ` №${open.entityId}` : ''}</dd>
            {open.note && (<><dt>Причина</dt><dd>{open.note}</dd></>)}
          </dl>
          {open.oldValue != null && (<><b>Было</b><pre className={json}>{JSON.stringify(open.oldValue, null, 2)}</pre></>)}
          {open.newValue != null && (<><b>Стало</b><pre className={json}>{JSON.stringify(open.newValue, null, 2)}</pre></>)}
        </Sheet>
      )}
    </div>
  );
}
