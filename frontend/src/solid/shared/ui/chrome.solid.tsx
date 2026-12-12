/** @jsxImportSource solid-js */
import { createSignal, onCleanup, type JSX } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatAgo } from '../../../shared/format';
import { toolbar, toolbarActions, toolbarFill, toolbarRefresh, toolbarRefreshSpin } from '../../../shared/ui/classes';
import { Icon } from '../icons.solid';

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
