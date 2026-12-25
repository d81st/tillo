import { Show } from 'solid-js';
import { useAuth } from '../../../shared/auth';
import { Icon } from '../../../shared/icons';
import { Link } from '../../../shared/Link';
import { Alert } from '../../../components/ui/parts';
import { daysText } from '../billing.text';

/** За сколько дней до конца срока напоминать */
const REMIND_DAYS = 5;

/**
 * Полоса над разделом: пробный период или подписка скоро закончатся, срок вышел, только просмотр.
 * Сотрудникам показывается только последнее — остальное решает тот, кто управляет бизнесом.
 */
export default function SubscriptionBanner() {
  const { user } = useAuth();
  const view = () => {
    const u = user();
    const s = u?.subscription;
    if (!u || !s || s.state === 'free') return null;
    const manager = u.role === 'owner' || u.role === 'admin';
    const days = s.daysLeft ?? 0;
    if (s.state === 'expired') {
      return {
        variant: 'danger' as const,
        icon: 'lock' as const,
        manager,
        text: manager ? 'Подписка закончилась: данные видны, но менять их нельзя.' : 'Подписка бизнеса закончилась: данные видны, но менять их нельзя. Обратитесь к владельцу.',
      };
    }
    if (!manager) return null;
    if (s.state === 'grace') return { variant: 'warning' as const, icon: 'alert' as const, manager, text: `Срок подписки вышел. Ещё ${daysText(days)} всё работает, потом — только просмотр.` };
    if (days > REMIND_DAYS) return null;
    if (s.state === 'trial') return { variant: 'info' as const, icon: 'alert' as const, manager, text: `Пробный период: осталось ${daysText(days)}.` };
    return { variant: 'warning' as const, icon: 'alert' as const, manager, text: `Подписка заканчивается через ${daysText(days)}.` };
  };
  return (
    <Show when={view()}>
      {(v) => (
        <Alert variant={v().variant} class="mb-3 items-center print:hidden">
          <Icon name={v().icon} size={20} />
          <span class="min-w-0 flex-1">{v().text}</span>
          <Show when={v().manager}>
            <Link to="/settings?tab=subscription" class="shrink-0 font-semibold text-primary no-underline">
              Подписка
            </Link>
          </Show>
        </Alert>
      )}
    </Show>
  );
}
