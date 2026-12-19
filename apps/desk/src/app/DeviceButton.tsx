import { useEffect, useState } from 'react';
import { enterFullscreen, exitFullscreen, getDevice, keepAwake, rearmWakeLock } from '../shared/device';
import { Icon } from '../shared/icons';
import { cn } from '@/lib/utils';
import { hdrBtn } from './shell';

/**
 * Касса клуба (устройство подключено кодом): в шапке — её название, нажатие разворачивает на весь экран.
 * Экран кассы не гаснет, пока открыта вкладка.
 */
export default function DeviceButton() {
  const device = getDevice();
  const [full, setFull] = useState(() => !!document.fullscreenElement);

  useEffect(() => {
    if (!device) return;
    void keepAwake(true);
    const onVis = () => document.visibilityState === 'visible' && rearmWakeLock();
    const onFs = () => setFull(!!document.fullscreenElement);
    document.addEventListener('visibilitychange', onVis);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('fullscreenchange', onFs);
      void keepAwake(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [device?.token]);

  if (!device) return null;
  const canFull = typeof document.documentElement.requestFullscreen === 'function';
  return (
    <button
      type="button"
      className={cn(hdrBtn, 'inline-flex w-auto max-w-[160px] items-center gap-1.5 px-2.5 text-[13px] font-semibold text-muted-foreground hover:bg-surface-2 hover:text-foreground max-[420px]:max-w-[44px]')}
      onClick={() => (canFull ? (full ? exitFullscreen() : enterFullscreen()) : undefined)}
      title={canFull ? (full ? 'Выйти из полноэкранного режима' : 'На весь экран') : `Касса «${device.name}»`}
      aria-label={`Касса «${device.name}»${canFull ? (full ? ': выйти из полноэкранного режима' : ': на весь экран') : ''}`}
    >
      <Icon name="station" size={20} />
      <span className="truncate max-[420px]:hidden">{device.name}</span>
    </button>
  );
}
