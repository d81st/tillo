import { cn } from '@/lib/utils';
import { formatNumber } from '../format';
import { moneyTone } from './styles';

/** Сумма «150 000 сум»; ноль — без цвета (красный «0 сум» в расходах выглядит как тревога) */
export function Money({ value, tone, signed }: { value: number; tone?: 'in' | 'out' | 'debt' | 'card' | 'auto'; signed?: boolean }) {
  const t = Math.round(value) === 0 ? undefined : tone === 'auto' ? (value > 0 ? 'in' : 'out') : tone;
  const abs = formatNumber(Math.abs(Math.round(value)));
  const sign = signed ? (value > 0 ? '+' : value < 0 ? '−' : '') : value < 0 ? '−' : '';
  return <span className={cn('whitespace-nowrap tabular-nums', t && moneyTone[t])}>{`${sign}${abs} сум`}</span>;
}
