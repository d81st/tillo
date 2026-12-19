/** @jsxImportSource solid-js */
import { createEffect, createMemo, createSignal, For, on, Show } from 'solid-js';
import { BRAND } from '../../shared/brand';
import { formatUZS } from '../../shared/format';
import { useLocation } from '../../solid/shared/router';
import Logo from '../../solid/shared/Logo.solid';

interface MenuView {
  business: string;
  table: string | null;
  servicePct: number;
  categories: Array<{ name: string; items: Array<{ id: number; name: string; price: number; options: Array<{ group: string; kind: 'one' | 'add'; name: string; priceDelta: number }> }> }>;
}

/** Меню без входа: открытый адрес, ни токена, ни канала живых данных */
async function loadMenu(src: { token: string; table: string | null }): Promise<MenuView> {
  const r = await fetch(`/api/public/menu/${encodeURIComponent(src.token)}${src.table ? `?t=${encodeURIComponent(src.table)}` : ''}`);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error ?? 'Меню не найдено');
  document.title = `Меню — ${data.business}`;
  return data as MenuView;
}

/**
 * QR-меню для гостя (`/m/:token`): открывается со стола без входа. Категории, поиск, цены и варианты блюд.
 * Светлое и крупное — читается при любом освещении в зале.
 */
export default function PublicMenuPage() {
  const location = useLocation();
  const src = createMemo(() => ({ token: decodeURIComponent(location().pathname.split('/')[2] ?? ''), table: new URLSearchParams(location().search).get('t') }), undefined, {
    equals: (a, b) => a.token === b.token && a.table === b.table,
  });
  const [menu, setMenu] = createSignal<MenuView | null>(null);
  const [error, setError] = createSignal('');
  createEffect(
    on(src, (s) => {
      loadMenu(s).then(
        (m) => s === src() && (setMenu(m), setError('')),
        (e) => s === src() && setError(e instanceof Error ? e.message : 'Меню не найдено'),
      );
    }),
  );
  const [q, setQ] = createSignal('');
  const [cat, setCat] = createSignal<string | null>(null);

  const shown = createMemo(() => {
    const m = menu();
    if (!m) return [];
    const needle = q().trim().toLowerCase();
    return m.categories
      .filter((c) => !cat() || c.name === cat())
      .map((c) => ({ ...c, items: needle ? c.items.filter((i) => i.name.toLowerCase().includes(needle)) : c.items }))
      .filter((c) => c.items.length);
  });

  return (
    <Show
      when={!error()}
      fallback={
        <div class="grid min-h-dvh place-items-center bg-[#f7f5f0] p-6 text-center text-[#1b1a17]">
          <div class="flex flex-col items-center gap-3">
            <Logo size={48} />
            <b class="text-[18px]">{error()}</b>
            <span class="text-[14px] text-[#6b665c]">Попросите официанта — он подскажет новый код.</span>
          </div>
        </div>
      }
    >
      <Show when={menu()} fallback={<div class="grid min-h-dvh place-items-center bg-[#f7f5f0] text-[#6b665c]">Загружаем меню…</div>}>
        {(m) => (
          <div class="min-h-dvh bg-[#f7f5f0] text-[#1b1a17]">
            <header class="sticky top-0 z-10 flex flex-col gap-2.5 border-b border-[#e6e1d6] bg-[#f7f5f0]/95 px-4 pt-4 pb-3 backdrop-blur">
              <div class="mx-auto flex w-full max-w-[720px] items-center gap-3">
                <div class="min-w-0 flex-1">
                  <h1 class="m-0 truncate font-heading text-[22px] font-bold">{m().business}</h1>
                  <div class="text-[13px] text-[#6b665c]">{m().table ? `${m().table} · меню` : 'Меню'}</div>
                </div>
              </div>
              <div class="mx-auto flex w-full max-w-[720px] flex-col gap-2">
                <input
                  type="search"
                  value={q()}
                  onInput={(e) => setQ(e.currentTarget.value)}
                  placeholder="Найти блюдо"
                  aria-label="Найти блюдо"
                  class="h-11 w-full rounded-xl border border-[#e6e1d6] bg-white px-3.5 text-[16px] outline-none focus:border-[#b07e22]"
                />
                <Show when={m().categories.length > 1}>
                  <div class="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5" role="tablist" aria-label="Разделы меню">
                    <For each={[null, ...m().categories.map((c) => c.name)]}>
                      {(c) => (
                        <button
                          type="button"
                          role="tab"
                          aria-selected={cat() === c}
                          onClick={() => setCat(c)}
                          class={`h-9 shrink-0 rounded-full border px-3.5 text-[14px] font-medium ${cat() === c ? 'border-[#1b1a17] bg-[#1b1a17] text-white' : 'border-[#e6e1d6] bg-white'}`}
                        >
                          {c === null ? 'Всё' : c || 'Блюда'}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </header>
            <main class="mx-auto flex w-full max-w-[720px] flex-col gap-5 px-4 py-4">
              <Show when={shown().length === 0}>
                <div class="py-10 text-center text-[#6b665c]">{q() ? 'Ничего не нашлось' : 'Меню пока пустое'}</div>
              </Show>
              <For each={shown()}>
                {(c) => (
                  <section class="flex flex-col gap-2">
                    <h2 class="m-0 text-[13px] font-bold tracking-[0.06em] text-[#8a6418] uppercase">{c.name || 'Блюда'}</h2>
                    <ul class="m-0 flex list-none flex-col divide-y divide-[#ece7dc] rounded-2xl bg-white p-0 shadow-[0_1px_0_#e6e1d6]">
                      <For each={c.items}>
                        {(i) => (
                          <li class="flex flex-col gap-1 px-4 py-3">
                            <div class="flex items-baseline gap-3">
                              <span class="min-w-0 flex-1 text-[16px] font-semibold">{i.name}</span>
                              <span class="shrink-0 text-[16px] font-bold tabular-nums">{formatUZS(i.price)}</span>
                            </div>
                            <Show when={i.options.length > 0}>
                              <div class="text-[13px] text-[#6b665c]">{i.options.map((o) => `${o.name}${o.priceDelta ? ` ${o.priceDelta > 0 ? '+' : '−'}${formatUZS(Math.abs(o.priceDelta))}` : ''}`).join(' · ')}</div>
                            </Show>
                          </li>
                        )}
                      </For>
                    </ul>
                  </section>
                )}
              </For>
              <Show when={m().servicePct > 0}>
                <div class="text-center text-[13px] text-[#6b665c]">К счёту за столом добавляется обслуживание {m().servicePct}%.</div>
              </Show>
              <footer class="flex items-center justify-center gap-1.5 py-4 text-[12px] text-[#8b867b]">
                <Logo size={16} /> Меню работает на {BRAND.name}
              </footer>
            </main>
          </div>
        )}
      </Show>
    </Show>
  );
}
