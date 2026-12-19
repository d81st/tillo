/** @jsxImportSource solid-js */
import { createSignal, onCleanup, onMount, Show } from 'solid-js';
import { Icon } from '../../../solid/shared/icons.solid';
import { Button, Sheet } from '../../../solid/shared/ui';

/**
 * Сканер штрихкодов камерой телефона (как BarcodeScanner.tsx) — отдельный сканер не нужен.
 * continuous — касса: сканируем товары один за другим, окно не закрывается; иначе — один код и закрыть.
 * Один и тот же код повторно засчитывается не раньше чем через 1,5 с (камера видит его много раз подряд).
 * Библиотека распознавания грузится только при открытии сканера. Камера включается один раз: перемены на странице
 * (живые данные) её не перезапускают — у Solid компонент не перерисовывается.
 */
export default function BarcodeScanner(props: { onScan: (code: string) => void; onClose: () => void; continuous?: boolean; title?: string; hint?: string }) {
  let video!: HTMLVideoElement;
  const [error, setError] = createSignal('');
  const [last, setLast] = createSignal<string | null>(null);
  const [manual, setManual] = createSignal('');
  let alive = true;
  let stop: (() => void) | null = null;

  onMount(() => {
    const seen = new Map<string, number>();
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('NO_CAMERA');
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (!alive) return;
        const reader = new BrowserMultiFormatReader();
        const controls = await reader.decodeFromConstraints({ video: { facingMode: { ideal: 'environment' } } }, video, (result) => {
          if (!result || !alive) return;
          const code = result.getText().trim();
          const now = Date.now();
          if (!code || now - (seen.get(code) ?? 0) < 1500) return;
          seen.set(code, now);
          navigator.vibrate?.(60);
          setLast(code);
          props.onScan(code);
          if (!props.continuous) {
            alive = false;
            controls.stop();
            props.onClose();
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
  });
  onCleanup(() => {
    alive = false;
    stop?.();
  });

  const submitManual = () => {
    const code = manual().trim();
    if (!code) return;
    props.onScan(code);
    setLast(code);
    setManual('');
    if (!props.continuous) props.onClose();
  };

  return (
    <Sheet title={props.title ?? 'Сканер штрихкодов'} onClose={props.onClose}>
      <div class="flex flex-col gap-3">
        <Show
          when={!error()}
          fallback={<div class="rounded-md border border-border bg-surface-2 p-4 text-[14px]">{error()}</div>}
        >
          <div class="relative overflow-hidden rounded-lg bg-black">
            <video ref={video} class="aspect-[4/3] w-full object-cover" muted playsinline />
            {/* Рамка: куда навести штрихкод */}
            <div class="pointer-events-none absolute inset-x-[12%] top-1/2 h-[28%] -translate-y-1/2 rounded-md border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
          </div>
        </Show>
        <div class="text-[13px] text-muted-foreground">
          {props.hint ?? (props.continuous ? 'Наводите камеру на штрихкоды по очереди — каждый товар добавится в корзину.' : 'Наведите камеру на штрихкод.')}
        </div>
        <Show when={last()}>
          <div class="flex items-center gap-2 text-[14px]">
            <Icon name="check" size={16} class="text-money-in" />
            Считан код <b class="font-mono">{last()}</b>
          </div>
        </Show>
        <div class="flex gap-2">
          <input
            class="h-11 min-w-0 flex-1 rounded-md border border-border bg-card px-3 font-mono"
            inputmode="numeric"
            placeholder="Ввести код вручную"
            value={manual()}
            onInput={(e) => setManual(e.currentTarget.value)}
            onKeyDown={(e) => e.key === 'Enter' && submitManual()}
            aria-label="Штрихкод вручную"
          />
          <Button tone="secondary" onClick={submitManual} disabled={!manual().trim()}>
            OK
          </Button>
        </div>
        <Show when={props.continuous}>
          <Button tone="primary" onClick={() => props.onClose()}>
            Готово
          </Button>
        </Show>
      </div>
    </Sheet>
  );
}
