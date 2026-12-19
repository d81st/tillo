/** @jsxImportSource solid-js */
import { createSignal, onCleanup, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatAgo, formatNumber } from '../../../shared/format';
import { moneyTone } from '../../../shared/ui/styles';
import { toolbar, toolbarActions, toolbarFill, toolbarRefresh, toolbarRefreshSpin } from '../../../shared/ui/classes';
import { Icon, type IconName } from '../icons.solid';
import { Badge as UiBadge } from '../../components/ui/form.solid';

/** Строка «обновлено N сек назад» + кнопка обновления + действия раздела (как Toolbar в shared/ui/chrome.tsx) */
export function Toolbar(props: { updatedAt: number | null; onRefresh: () => unknown; loading?: boolean; fill?: boolean; children?: JSX.Element }) {
  // Надпись «обновлено N назад» пересчитывается раз в 5 секунд
  const [tick, setTick] = createSignal(0);
  const t = setInterval(() => setTick((x) => x + 1), 5000);
  onCleanup(() => clearInterval(t));
  const [spinning, setSpinning] = createSignal(false);
  const label = () => {
    tick();
    return props.updatedAt ? `обновлено ${formatAgo(Date.now() - props.updatedAt)}` : 'загрузка…';
  };
  return (
    <div class={toolbar}>
      <button
        type="button"
        class={cn(toolbarRefresh, (spinning() || props.loading) && toolbarRefreshSpin)}
        onClick={async () => {
          setSpinning(true);
          try {
            await props.onRefresh();
          } finally {
            setSpinning(false);
          }
        }}
        aria-label="Обновить"
      >
        <Icon name="refresh" size={16} />
        <span>{label()}</span>
      </button>
      <div class={cn(toolbarActions, props.fill && toolbarFill)}>{props.children}</div>
    </div>
  );
}

/** Метка с цветом (как Badge в shared/ui/chrome.tsx) */
export function Badge(props: { tone?: 'neutral' | 'success' | 'danger' | 'warning' | 'info' | 'accent'; children: JSX.Element; icon?: IconName; class?: string }) {
  return (
    <UiBadge variant={props.tone ?? 'neutral'} class={props.class}>
      <Show when={props.icon}>
        <Icon name={props.icon!} size={16} />
      </Show>
      {props.children}
    </UiBadge>
  );
}

/** Сумма «150 000 сум» (как Money в shared/ui/money.tsx); ноль — без цвета */
export function Money(props: { value: number; tone?: 'in' | 'out' | 'debt' | 'card' | 'auto'; signed?: boolean }) {
  const text = () => {
    const v = Math.round(props.value);
    const sign = props.signed ? (v > 0 ? '+' : v < 0 ? '−' : '') : v < 0 ? '−' : '';
    return `${sign}${formatNumber(Math.abs(v))} сум`;
  };
  const tone = () => (Math.round(props.value) === 0 ? undefined : props.tone === 'auto' ? (props.value > 0 ? 'in' : 'out') : props.tone);
  return <span class={cn('whitespace-nowrap tabular-nums', tone() && moneyTone[tone()!])}>{text()}</span>;
}
