import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { enterFullscreen, exitFullscreen, getDevice, keepAwake, rearmWakeLock } from '../shared/device';
import { Icon } from '../solid/shared/icons.solid';
import { cn } from '@/lib/utils';
import { hdrBtn } from './shell';

/**
 * Касса клуба (устройство подключено кодом): в шапке — её название, нажатие разворачивает на весь экран.
 * Экран кассы не гаснет, пока открыта вкладка.
 */
export default function DeviceButton() {
  const device = getDevice();
  const [full, setFull] = createSignal(!!document.fullscreenElement);
  onMount(() => {
    if (!device) return;
    void keepAwake(true);
    const onVis = () => document.visibilityState === 'visible' && rearmWakeLock();
    const onFs = () => setFull(!!document.fullscreenElement);
    document.addEventListener('visibilitychange', onVis);
    document.addEventListener('fullscreenchange', onFs);
    onCleanup(() => {
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('fullscreenchange', onFs);
      void keepAwake(false);
    });
  });
  const canFull = typeof document.documentElement.requestFullscreen === 'function';
  return (
    <Show when={device}>
      {(d) => (
        <button
          type="button"
          class={cn(hdrBtn, 'inline-flex w-auto max-w-[160px] items-center gap-1.5 px-2.5 text-[13px] font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground max-[420px]:max-w-[44px]')}
          onClick={() => (canFull ? (full() ? exitFullscreen() : enterFullscreen()) : undefined)}
          title={canFull ? (full() ? 'Выйти из полноэкранного режима' : 'На весь экран') : `Касса «${d().name}»`}
          aria-label={`Касса «${d().name}»${canFull ? (full() ? ': выйти из полноэкранного режима' : ': на весь экран') : ''}`}
        >
          <Icon name="station" size={20} />
          <span class="truncate max-[420px]:hidden">{d().name}</span>
        </button>
      )}
    </Show>
  );
}
