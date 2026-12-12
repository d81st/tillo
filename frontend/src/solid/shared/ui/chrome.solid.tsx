/** @jsxImportSource solid-js */
import { createSignal, onCleanup, Show, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatAgo } from '../../../shared/format';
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
