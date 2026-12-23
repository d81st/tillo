import { createEffect, createSignal, For, on, Show } from 'solid-js';
import QRCode from 'qrcode';
import { BRAND } from '@/shared/brand';
import { brand } from '@/shared/brand.look';
import { createLiveQuery } from '@/solid/shared/hooks';
import Logo from '@/solid/shared/Logo.solid';
import { Button } from '@/solid/shared/ui';
import { menuUrl } from './cafe.links';
import { rpc } from '@/shared/rpc';

/**
 * Наклейки с QR-меню для каждого стола (и общая — на вход или витрину): печать на A4. Столы — живые (тема cafe):
 * добавили стол в настройках на другом устройстве — наклейка для него появится, пока страница открыта.
 */
export default function MenuQrPrintPage() {
  const link = createLiveQuery({ queryKey: ['cafe.menu.link'], fetch: () => rpc.cafe.menu.link(), topics: ['cafe'], key: 'token' });
  const tables = createLiveQuery({ fetch: () => rpc.cafe.tables.list({ all: true }), topics: ['cafe'] });
  const [codes, setCodes] = createSignal<Array<{ key: string; title: string; src: string }> | null>(null);
  // Коды перерисовываются, только когда сменились ссылка или столы (их названия и состав)
  const sig = () => {
    const token = link.data()?.token;
    const list = tables.data();
    if (!token || !list) return null;
    return JSON.stringify([token, list.filter((t) => t.isActive).map((t) => [t.id, t.name])]);
  };
  createEffect(
    on(sig, (key) => {
      if (!key) return;
      const [token, list] = JSON.parse(key) as [string, Array<[number, string]>];
      const all = [{ key: 'all', title: 'Меню', url: menuUrl(token) }, ...list.map(([id, name]) => ({ key: String(id), title: name, url: menuUrl(token, id) }))];
      void Promise.all(all.map(async (x) => ({ key: x.key, title: x.title, src: await QRCode.toDataURL(x.url, { margin: 1, width: 360, errorCorrectionLevel: 'M' }) }))).then((c) => sig() === key && setCodes(c));
    }),
  );

  return (
    <div class="min-h-dvh bg-white p-4 text-black print:p-0">
      <div class="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <Button tone="secondary" icon="chevronLeft" onClick={() => history.back()}>
          Назад
        </Button>
        <Button tone="primary" icon="printer" onClick={() => window.print()} disabled={!codes()}>
          Печать
        </Button>
        <span class="text-[13px] text-gray-500">Вырежьте и наклейте на столы. Код стола показывает гостю его стол.</span>
      </div>
      <Show when={codes()} fallback={<div class="text-gray-500">Готовим QR-коды…</div>}>
        <div class="grid grid-cols-2 gap-4 min-[700px]:grid-cols-3 print:grid-cols-3 print:gap-3">
          <For each={codes()}>
            {(c) => (
              <div class="flex break-inside-avoid flex-col items-center gap-2 rounded-xl border border-gray-300 p-4 text-center">
                <div class="flex items-center gap-1.5 text-[13px] font-semibold">
                  <Show when={brand()} fallback={<><Logo size={20} /> {BRAND.name}</>}>
                    {(b) => (
                      <>
                        <Show when={b().logo}>{(src) => <img src={src()} alt="" class="size-6 object-contain" />}</Show> {b().business}
                      </>
                    )}
                  </Show>
                </div>
                <img src={c.src} alt={`QR-код меню: ${c.title}`} class="aspect-square w-full max-w-[220px]" />
                <b class="text-[18px]">{c.title}</b>
                <span class="text-[12px] text-gray-600">Наведите камеру — откроется меню</span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
