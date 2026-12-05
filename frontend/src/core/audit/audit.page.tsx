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
import { screens } from '../../shared/screens';
import type { ModuleKey } from '../../shared/types';

/** Значение «было/стало» как JSON */
const json = 'rounded-[8px] bg-surface-2 p-2 font-[family-name:ui-monospace,SFMono-Regular,Menlo,monospace] text-[12px] [word-break:break-word] whitespace-pre-wrap text-muted-foreground';

const ACTIONS: Record<string, string> = {
  'announcement.create': 'Новое объявление',
  'announcement.delete': 'Объявление снято',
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
  'debt.trust_override': 'Долг без нужных баллов доверия',
  'file.upload': 'Файл приложен',
  'file.caption': 'Подпись файла изменена',
  'file.reorder': 'Порядок файлов изменён',
  'file.delete': 'Файл удалён',
  'trust.adjust': 'Баллы доверия изменены вручную',
  'trust.config': 'Баллы доверия: настройка',
  'numbering.config': 'Нумерация документов: настройка',
  'document.template': 'Загружен шаблон документа',
  'document.template_reset': 'Возвращён стандартный шаблон документа',
  'document.issue': 'Документ выдан (скачан)',
  'document.download': 'Документ скачан для проверки',
  'debt.reminder': 'Напоминание о долге',
  'debt.payment_approve': 'Погашения утверждены владельцем',
  'debt.payment_dispute': 'Погашение: «не сходится»',
  'staff.create': 'Новый сотрудник',
  'staff.permissions': 'Изменение прав',
  'staff.password_reset': 'Сброс пароля',
  'staff.activate': 'Включение сотрудника',
  'staff.deactivate': 'Отключение сотрудника',
  'staff.delete': 'Удаление сотрудника',
  'data.reset': 'Очистка тестовых данных',
  'product.price_change': 'Изменение цены товара',
  'stock.writeoff': 'Списание товара',
  'stock.in': 'Приход товара',
  'stock.to_bar': 'Выдача товара в бар',
  'stock.to_warehouse': 'Возврат товара на склад',
  'stock.inventory': 'Инвентаризация',
  'settings.update': 'Настройки бизнеса',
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
  'stock.receipt': 'Приход от поставщика',
  'supplier.create': 'Новый поставщик',
  'supplier.payment': 'Оплата поставщику',
  'sale.return': 'Возврат товара покупателем',
  'product.by_weight': 'Товар на вес / поштучно',
  'account.business_create': 'Новый бизнес владельца',
  'account.link': 'Подключён другой вход владельца',
  'customer.adopt': 'Клиент взят из группы бизнесов',
  'device.code': 'Код подключения кассы',
  'device.create': 'Новое устройство кассы',
  'device.policy': 'Вход только с касс — настройка',
  'device.rename': 'Устройство переименовано',
  'device.revoke': 'Устройство отключено',
  'group.add': 'Бизнес добавлен в группу',
  'group.create': 'Новая группа бизнесов',
  'group.dissolve': 'Группа распущена',
  'group.remove': 'Бизнес убран из группы',
  'group.rename': 'Группа переименована',
  'group.shares': 'Общие клиенты и каталог группы',
  'integration.save': 'Онлайн-оплата или фискальный чек: настройка',
  'integration.remove': 'Онлайн-оплата или фискальный чек отключены',
  'loyalty.adjust': 'Баллы клиента изменены вручную',
  'loyalty.settings': 'Бонусы клиентам: настройка',
  'payroll.advance': 'Аванс сотруднику',
  'payroll.bonus': 'Премия сотруднику',
  'payroll.payout': 'Выплата зарплаты',
  'payroll.penalty': 'Штраф сотруднику',
  'payroll.rates': 'Ставка сотрудника',
  'payroll.void': 'Отмена выплаты или премии',
  'product.recipe': 'Техкарта товара',
  'stock.count_start': 'Ревизия начата',
  'stock.count_finish': 'Ревизия завершена',
  'stock.count_cancel': 'Ревизия отменена',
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
  sale: { icon: 'cup', label: 'Продажа', tone: 'card' },
  shift: { icon: 'shift', label: 'Смена', tone: 'in' },
  user: { icon: 'users', label: 'Сотрудник', tone: 'pause' },
  customer: { icon: 'debt', label: 'Клиент', tone: 'debt' },
  debt: { icon: 'debt', label: 'Долг', tone: 'debt' },
  payment: { icon: 'cash', label: 'Оплата', tone: 'in' },
  expense: { icon: 'wallet', label: 'Расход', tone: 'out' },
  product: { icon: 'box', label: 'Товар', tone: 'card' },
  announcement: { icon: 'bell', label: 'Объявление', tone: 'pause' },
  business: { icon: 'settings', label: 'Настройки', tone: 'muted' },
  device: { icon: 'shield', label: 'Устройство', tone: 'muted' },
  integration: { icon: 'card', label: 'Оплата и чеки', tone: 'card' },
  business_group: { icon: 'users', label: 'Группа бизнесов', tone: 'muted' },
  file: { icon: 'camera', label: 'Файл', tone: 'muted' },
  stock_count: { icon: 'check', label: 'Ревизия', tone: 'card' },
  supplier: { icon: 'truck', label: 'Поставщик', tone: 'out' },
  receipt: { icon: 'truck', label: 'Приход', tone: 'card' },
};
/** Подписи ядра и всех модулей (старые записи выключенного модуля тоже подписаны) */
const MOD_ACTIONS: Record<string, string> = Object.assign({}, ...screens().map((x) => x.audit?.actions ?? {}));
const MOD_KINDS: Record<string, { icon: IconName; label: string; tone: string }> = Object.assign({}, ...screens().map((x) => x.audit?.kinds ?? {}));
const actionLabel = (a: string) => ACTIONS[a] ?? MOD_ACTIONS[a] ?? a;
const kindOf = (e: string) => KIND[e] ?? MOD_KINDS[e] ?? { icon: 'shield' as IconName, label: e, tone: 'muted' };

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
            // Записи ядра и модулей (сессии, точки, брони) — по порядку
            ...[
              { value: 'sale', label: 'Продажи', order: 20 },
              { value: 'shift', label: 'Смены', order: 30 },
              { value: 'user', label: 'Сотрудники', order: 40 },
              { value: 'customer', label: 'Долги', order: 50 },
              { value: 'expense', label: 'Расходы', order: 60 },
              { value: 'product', label: 'Товары', order: 90 },
              ...screens().flatMap((x) => (hasModule(x.module as ModuleKey) ? x.audit?.filters ?? [] : [])),
            ]
              .sort((a, b) => a.order - b.order)
              .map(({ value, label }) => ({ value, label })),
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
                          <b>{actionLabel(r.action)}</b>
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
                <div className={itemTitle}>{actionLabel(r.action)}</div>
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
        <Sheet title={actionLabel(open.action)} onClose={() => setOpen(null)}>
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
