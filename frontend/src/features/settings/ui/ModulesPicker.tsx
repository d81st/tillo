import { Icon, type IconName } from '../../../shared/icons';
import { dependentsOf, MODULE_LABELS, MODULE_REQUIRES, withRequirements } from '../../../shared/modules';
import { Switch, itemSub, itemTitle, useConfirm } from '../../../shared/ui/index';
import type { ModuleKey } from '../../../shared/types';
import { Card } from '@/components/ui/card';

/** Что есть в любом клубе — показываем, чтобы было видно всё приложение целиком */
export const CORE_MODULES: Array<{ label: string; description: string; icon: IconName }> = [
  { label: 'Клиенты', description: 'Клиентская база: имя, телефон, заметки, визиты', icon: 'book' },
  { label: 'Сотрудники', description: 'Роли, права, лимиты скидок и списаний', icon: 'users' },
  { label: 'Отчёты', description: 'Деньги по каналам, выручка', icon: 'chart' },
  { label: 'Аудит', description: 'Кто, что и когда изменил', icon: 'shield' },
  { label: 'Настройки', description: 'Клуб, модули, тарифы', icon: 'settings' },
];

export const OPTIONAL_MODULES: Array<{ key: ModuleKey; label: string; description: string; icon: IconName }> = [
  { key: 'debts', label: 'Долги', description: 'Запись в долг, лимиты и уровни доверия, кредитная история, «Позвонить», утверждение погашений', icon: 'debt' },
  { key: 'telegram', label: 'Telegram-бот для клиентов', description: 'Клиент видит свой долг и историю, получает напоминания', icon: 'send' },
  { key: 'cafe', label: 'Кафе', description: 'Столы зала, заказы официантов, экран кухни, счёт через кассу смены', icon: 'cup' },
  { key: 'salon', label: 'Салон', description: 'Мастера и услуги, запись по времени и живая очередь, процент мастеру', icon: 'scissors' },
  { key: 'stations', label: 'Точки', description: 'Столы и приставки с таймерами, тарифы, пакеты, история сессий', icon: 'grid' },
  { key: 'bookings', label: 'Бронирование', description: 'Бронь точек на время: расписание дня, «Клиент пришёл», неявки', icon: 'calendar' },
  { key: 'bar', label: 'Каталог и склад', description: 'Общие товары: касса, кафе и интернет-магазин продают отсюда', icon: 'cup' },
  { key: 'shop', label: 'Интернет-магазин', description: 'Заказы из каталога: самовывоз или доставка. Оплата идёт в общую кассу', icon: 'store' },
  { key: 'delivery', label: 'Доставка', description: 'Курьер ведёт заказы магазина с адресом: готов, в пути, вручили', icon: 'truck' },
  { key: 'hotel', label: 'Гостиница', description: 'Номера и ночи. Гость в общей базе, оплата в общую кассу, выручка отдельно от бара', icon: 'moon' },
  { key: 'shifts', label: 'Смены и касса', description: 'Открытие и сдача смены, сверка наличных. Без модуля деньги принимаются без смены', icon: 'shift' },
  { key: 'expenses', label: 'Расходы', description: 'Закупки, зарплата, аренда — в отчётах и прибыли', icon: 'wallet' },
];

const names = (mods: ModuleKey[]) => mods.map((m) => `«${MODULE_LABELS[m]}»`).join(', ');

/**
 * Все модули на одном экране: постоянные — с замком, остальные — переключатели.
 * Связанные модули: включили модуль — включаются и нужные ему (бронь → точки, бот → долги);
 * выключаете нужный другим — спрашиваем и выключаем вместе с зависимыми.
 */
export default function ModulesPicker({ value, onChange, disabled }: { value: ModuleKey[]; onChange: (v: ModuleKey[]) => void; disabled?: boolean }) {
  const confirm = useConfirm();
  const toggle = async (k: ModuleKey, on: boolean) => {
    if (on) {
      onChange(withRequirements(value, k));
      return;
    }
    const deps = dependentsOf(value, k);
    if (deps.length) {
      const c = await confirm({
        title: `Выключить «${MODULE_LABELS[k]}»?`,
        message: `Вместе с ним выключится ${names(deps)} — без модуля «${MODULE_LABELS[k]}» ${deps.length > 1 ? 'они не работают' : 'он не работает'}.`,
        confirmText: 'Выключить',
        danger: true,
      });
      if (!c.ok) return;
    }
    onChange(value.filter((x) => x !== k && !deps.includes(x)));
  };
  return (
    <div className="flex flex-col gap-2.5">
      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Всегда включены</b>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-x-4 gap-y-2">
          {CORE_MODULES.map((m) => (
            <div className="flex min-w-0 items-start gap-2.5 py-1.5" key={m.label}>
              <Icon name={m.icon} size={20} className="mt-0.5 flex-none text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className={itemTitle}>{m.label}</div>
                <div className={itemSub}>{m.description}</div>
              </div>
              <Icon name="lock" size={16} className="flex-none text-faint" />
            </div>
          ))}
        </div>
      </Card>
      <Card className="flex flex-col gap-2.5 px-3 py-2.5">
        <b>Направления</b>
        <div className="text-[13px] text-muted-foreground">Готовые части Tillo. Включите нужные и свяжите их: каталог один, оплата одна, отчёт один.</div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-2.5 max-[421px]:grid-cols-[minmax(0,1fr)]">
          {OPTIONAL_MODULES.map((m) => {
            const req = MODULE_REQUIRES[m.key] ?? [];
            const on = value.includes(m.key);
            return (
              <div
                key={m.key}
                className={`flex min-w-0 items-start gap-3 rounded-[var(--radius-sm)] border px-[14px] py-3 transition-[border-color,background] duration-200 ease-[ease] [&_[data-slot=switch-row]]:min-h-9 [&_[data-slot=switch-row]]:p-0 ${
                  on ? 'border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[var(--accent-soft)]' : 'border-border bg-surface-2'
                }`}
              >
                <span className={`grid size-9 flex-none place-items-center rounded-[10px] ${on ? 'bg-primary text-white' : 'bg-surface-3 text-muted-foreground'}`} aria-hidden>
                  <Icon name={m.icon} size={20} />
                </span>
                <div className="min-w-0 flex-1">
                  <Switch checked={on} disabled={disabled} onChange={(v) => void toggle(m.key, v)} label={m.label} description={m.description} />
                  {req.length > 0 && (
                    <div className={`mt-1 flex items-center gap-1 text-[12px] ${req.every((r) => value.includes(r)) ? 'text-muted-foreground' : 'text-money-debt'}`}>
                      <Icon name="chevronRight" size={16} /> Работает вместе с {req.length > 1 ? 'модулями' : 'модулем'} {names(req)}
                      {on ? '' : ' — включится сам'}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}
