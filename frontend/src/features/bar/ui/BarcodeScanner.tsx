import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../../shared/icons';
import { Button, Sheet } from '../../../shared/ui/index';

/**
 * Сканер штрихкодов камерой телефона — отдельный сканер не нужен.
 * continuous — касса: сканируем товары один за другим, окно не закрывается; иначе — один код и закрыть.
 * Один и тот же код повторно засчитывается не раньше чем через 1,5 с (камера видит его много раз подряд).
 * Библиотека распознавания грузится только при открытии сканера.
 */
export default function BarcodeScanner({
  onScan,
  onClose,
  continuous,
  title = 'Сканер штрихкодов',
  hint,
}: {
  onScan: (code: string) => void;
  onClose: () => void;
  continuous?: boolean;
  title?: string;
  hint?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [last, setLast] = useState<string | null>(null);
  const [manual, setManual] = useState('');
  // Колбэки — через ref: родитель перерисовывается (опрос данных), а камера не должна перезапускаться
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    let stop: (() => void) | null = null;
    let alive = true;
    const seen = new Map<string, number>();
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('NO_CAMERA');
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (!alive || !video.current) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video.current, (result) => {
          if (!result || !alive) return;
          const code = result.getText().trim();
          const now = Date.now();
          if (!code || now - (seen.get(code) ?? 0) < 1500) return;
          seen.set(code, now);
          navigator.vibrate?.(60);
          setLast(code);
          onScanRef.current(code);
          if (!continuous) {
            alive = false;
            controls.stop();
            onCloseRef.current();
          }
        });
        stop = () => controls.stop();
        if (!alive) controls.stop();
      } catch (e) {
        const name = (e as { name?: string; message?: string }).name ?? '';
        setError(
          name === 'NotAllowedError'
            ? 'Нет доступа к камере. Разрешите камеру для этого сайта в настройках браузера.'
            : name === 'NotFoundError' || (e as Error).message === 'NO_CAMERA'
              ? 'Камера не найдена. Введите код вручную ниже.'
              : 'Не удалось включить камеру. Введите код вручную ниже.',
        );
      }
    })();
    return () => {
      alive = false;
      stop?.();
    };
  }, [continuous]);

  const submitManual = () => {
    const code = manual.trim();
    if (!code) return;
    onScan(code);
    setLast(code);
    setManual('');
    if (!continuous) onClose();
  };

  return (
    <Sheet title={title} onClose={onClose}>
      <div className="flex flex-col gap-3">
        {error ? (
          <div className="rounded-md border border-border bg-surface-2 p-4 text-[14px]">{error}</div>
        ) : (
          <div className="relative overflow-hidden rounded-lg bg-black">
            <video ref={video} className="aspect-[4/3] w-full object-cover" muted playsInline />
            {/* Рамка: куда навести штрихкод */}
            <div className="pointer-events-none absolute inset-x-[12%] top-1/2 h-[28%] -translate-y-1/2 rounded-md border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          </div>
        )}
        <div className="text-[13px] text-muted-foreground">
          {hint ?? (continuous ? 'Наводите камеру на штрихкоды по очереди — каждый товар добавится в корзину.' : 'Наведите камеру на штрихкод.')}
        </div>
        {last && (
          <div className="flex items-center gap-2 text-[14px]">
            <Icon name="check" size={16} className="text-money-in" />
            Считан код <b className="font-mono">{last}</b>
          </div>
        )}
        <div className="flex gap-2">
          <input
            className="h-11 min-w-0 flex-1 rounded-md border border-border bg-card px-3 font-mono"
            inputMode="numeric"
            placeholder="Ввести код вручную"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submitManual()}
            aria-label="Штрихкод вручную"
          />
          <Button tone="secondary" onClick={submitManual} disabled={!manual.trim()}>
            OK
          </Button>
        </div>
        {continuous && (
          <Button tone="primary" onClick={onClose}>
            Готово
          </Button>
        )}
      </div>
    </Sheet>
  );
}
