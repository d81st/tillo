import { Icon, type IconName } from '../shared/icons';
import { dependentsOf, MODULE_LABELS, MODULE_REQUIRES, withRequirements } from '../shared/modules';
import { Switch, useConfirm } from '../shared/ui';
import type { ModuleKey } from '../shared/types';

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
  { key: 'stations', label: 'Точки', description: 'Столы и приставки с таймерами, тарифы, пакеты, история сессий', icon: 'grid' },
  { key: 'bookings', label: 'Бронирование', description: 'Бронь точек на время: расписание дня, «Клиент пришёл», неявки', icon: 'calendar' },
  { key: 'bar', label: 'Бар и склад', description: 'Продажи товаров, остатки, приход и списание', icon: 'cup' },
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
    <div className="stack">
      <div className="card card-tight stack">
        <b>Всегда включены</b>
        {CORE_MODULES.map((m) => (
          <div className="row" key={m.label} style={{ gap: 10, alignItems: 'flex-start' }}>
            <Icon name={m.icon} size={20} />
            <div className="grow">
              <div className="item-title">{m.label}</div>
              <div className="item-sub">{m.description}</div>
            </div>
            <Icon name="lock" size={16} />
          </div>
        ))}
      </div>
      <div className="card card-tight stack">
        <b>По вашему выбору</b>
        {OPTIONAL_MODULES.map((m) => {
          const req = MODULE_REQUIRES[m.key] ?? [];
          return (
            <div key={m.key} className={req.length ? 'module-dep' : undefined}>
              <Switch
                checked={value.includes(m.key)}
                disabled={disabled}
                onChange={(on) => void toggle(m.key, on)}
                label={m.label}
                description={m.description}
              />
              {req.length > 0 && (
                <div className={`module-req ${req.every((r) => value.includes(r)) ? '' : 'is-missing'}`}>
                  <Icon name="chevronRight" size={16} /> Работает вместе с {req.length > 1 ? 'модулями' : 'модулем'} {names(req)}
                  {value.includes(m.key) ? '' : ' — включится сам'}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
