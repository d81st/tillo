import { Icon, type IconName } from '../shared/icons';
import { Switch } from '../shared/ui';
import type { ModuleKey } from '../shared/types';

/** Что есть в любом клубе — показываем, чтобы было видно всё приложение целиком */
export const CORE_MODULES: Array<{ label: string; description: string; icon: IconName }> = [
  { label: 'Клиенты и долги', description: 'Клиентская база, кредитная история, лимиты, «Позвонить»', icon: 'debt' },
  { label: 'Сотрудники', description: 'Роли, права, лимиты скидок и списаний', icon: 'users' },
  { label: 'Отчёты', description: 'Деньги по каналам, долги, выручка', icon: 'chart' },
  { label: 'Аудит', description: 'Кто, что и когда изменил', icon: 'shield' },
  { label: 'Настройки', description: 'Клуб, лимиты и сроки долгов, модули', icon: 'settings' },
];

export const OPTIONAL_MODULES: Array<{ key: ModuleKey; label: string; description: string; icon: IconName }> = [
  { key: 'stations', label: 'Точки', description: 'Столы и приставки с таймерами, тарифы, пакеты, история сессий', icon: 'grid' },
  { key: 'bookings', label: 'Бронирование', description: 'Бронь точек на время: расписание дня, «Клиент пришёл», неявки. Работает вместе с «Точками»', icon: 'calendar' },
  { key: 'bar', label: 'Бар и склад', description: 'Продажи товаров, остатки, приход и списание', icon: 'cup' },
  { key: 'shifts', label: 'Смены и касса', description: 'Открытие и сдача смены, сверка наличных. Без модуля деньги принимаются без смены', icon: 'shift' },
  { key: 'expenses', label: 'Расходы', description: 'Закупки, зарплата, аренда — в отчётах и прибыли', icon: 'wallet' },
];

/** Все модули на одном экране: постоянные — с замком, остальные — переключатели */
export default function ModulesPicker({ value, onChange, disabled }: { value: ModuleKey[]; onChange: (v: ModuleKey[]) => void; disabled?: boolean }) {
  // «Бронирование» живёт внутри «Точек»: включается вместе с ними и выключается, если точки выключить
  const toggle = (k: ModuleKey, on: boolean) => {
    let next = on ? [...new Set([...value, k])] : value.filter((x) => x !== k);
    if (on && k === 'bookings' && !next.includes('stations')) next = [...next, 'stations'];
    if (!on && k === 'stations') next = next.filter((x) => x !== 'bookings');
    onChange(next);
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
        {OPTIONAL_MODULES.map((m) => (
          <Switch key={m.key} checked={value.includes(m.key)} disabled={disabled} onChange={(on) => toggle(m.key, on)} label={m.label} description={m.description} />
        ))}
      </div>
    </div>
  );
}
