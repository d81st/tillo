import { Link } from 'react-router-dom';
import { useAuth } from '../../../shared/auth';
import { Icon } from '../../../shared/icons';
import { Alert } from '@/components/ui/alert';
import { daysText } from '../billing.text';

/** За сколько дней до конца срока напоминать */
const REMIND_DAYS = 5;

/**
 * Полоса над разделом: пробный период или подписка скоро закончатся, срок вышел, только просмотр.
 * Сотрудникам показывается только последнее — остальное решает тот, кто управляет бизнесом.
 */
export default function SubscriptionBanner() {
  const { user } = useAuth();
  const s = user?.subscription;
  if (!user || !s || s.state === 'free') return null;
  const manager = user.role === 'owner' || user.role === 'admin';
  const days = s.daysLeft ?? 0;

  let variant: 'info' | 'warning' | 'danger';
  let text: string;
  if (s.state === 'expired') {
    variant = 'danger';
    text = manager ? 'Подписка закончилась: данные видны, но менять их нельзя.' : 'Подписка бизнеса закончилась: данные видны, но менять их нельзя. Обратитесь к владельцу.';
  } else if (!manager) {
    return null;
  } else if (s.state === 'grace') {
    variant = 'warning';
    text = `Срок подписки вышел. Ещё ${daysText(days)} всё работает, потом — только просмотр.`;
  } else if (days > REMIND_DAYS) {
    return null;
  } else if (s.state === 'trial') {
    variant = 'info';
    text = `Пробный период: осталось ${daysText(days)}.`;
  } else {
    variant = 'warning';
    text = `Подписка заканчивается через ${daysText(days)}.`;
  }

  return (
    <Alert variant={variant} className="mb-3 items-center print:hidden">
      <Icon name={s.state === 'expired' ? 'lock' : 'alert'} size={20} />
      <span className="min-w-0 flex-1">{text}</span>
      {manager && (
        <Link to="/settings?tab=subscription" className="shrink-0 font-semibold text-primary no-underline">
          Подписка
        </Link>
      )}
    </Alert>
  );
}
