import { formatDate, plural } from '../../shared/format';
import type { Subscription } from '../../shared/types';

export const daysText = (n: number) => `${n} ${plural(n, 'день', 'дня', 'дней')}`;

export const STATE_LABELS: Record<Subscription['state'], string> = {
  free: 'без ограничения',
  paid: 'оплачено',
  trial: 'пробный период',
  grace: 'срок вышел',
  expired: 'только просмотр',
};

export const STATE_TONES: Record<Subscription['state'], 'neutral' | 'success' | 'info' | 'warning' | 'danger'> = {
  free: 'neutral',
  paid: 'success',
  trial: 'info',
  grace: 'warning',
  expired: 'danger',
};

/** Одна строка о подписке: что сейчас и до какого дня */
export function subscriptionLine(s: Subscription): string {
  const until = s.until ? formatDate(s.until) : '';
  switch (s.state) {
    case 'free':
      return 'Без ограничения по сроку';
    case 'paid':
      return `Оплачено до ${until} · осталось ${daysText(s.daysLeft ?? 0)}`;
    case 'trial':
      return `Пробный период до ${until} · осталось ${daysText(s.daysLeft ?? 0)}`;
    case 'grace':
      return `Срок вышел ${until} · ещё ${daysText(s.daysLeft ?? 0)} всё работает`;
    default:
      return until ? `Закончилась ${until} · только просмотр` : 'Не оплачена · только просмотр';
  }
}
