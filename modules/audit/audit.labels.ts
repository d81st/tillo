import { addDays, todayISO } from '@/shared/format';
import type { IconName } from '@/shared/icon-paths';
import { screens } from '@/shared/screens';

/** Подписи журнала аудита: действия, разделы записей и их цвета (ядро и модули) */

/** Значение «было/стало» как JSON */
export const json = 'rounded-[8px] bg-surface-2 p-2 font-[family-name:ui-monospace,SFMono-Regular,Menlo,monospace] text-[12px] [word-break:break-word] whitespace-pre-wrap text-muted-foreground';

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
  'platform.extra_on': 'Услуга подключена администратором системы',
  'platform.extra_off': 'Услуга отключена администратором системы',
  'api.key_create': 'Создан ключ API',
  'api.key_revoke': 'Ключ API отозван',
  'brand.update': 'Фирменный стиль изменён',
  'brand.picture': 'Картинка фирменного стиля',
  'platform.business_block': 'Бизнес заблокирован',
  'platform.business_unblock': 'Бизнес разблокирован',
  'settings.owner_works': 'Владелец сам за кассой',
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
  'online.refunded': 'Оплата по QR возвращена гостю',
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

export const PAGE = 50;

/** Цвет значка раздела: мягкий фон и насыщенный значок */
export const TONE: Record<string, string> = {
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
export const actionLabel = (a: string) => ACTIONS[a] ?? MOD_ACTIONS[a] ?? a;
export const kindOf = (e: string) => KIND[e] ?? MOD_KINDS[e] ?? { icon: 'shield' as IconName, label: e, tone: 'muted' };

export function dayLabel(day: string): string {
  if (day === todayISO()) return 'Сегодня';
  if (day === addDays(todayISO(), -1)) return 'Вчера';
  return new Date(`${day}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', weekday: 'short' });
}
