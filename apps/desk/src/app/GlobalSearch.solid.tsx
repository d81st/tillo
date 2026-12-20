import { Dialog as K } from '@kobalte/core/dialog';
import { createEffect, createMemo, createSignal, createUniqueId, For, on, onCleanup, Show } from 'solid-js';
import { api } from '../shared/api';
import { formatPhone, formatTime, formatUZS } from '../shared/format';
import { createDebounced } from '../solid/shared/hooks';
import { Icon, type IconName } from '../solid/shared/icons.solid';
import { useNavigate } from '../solid/shared/router';
import { spinner } from '../solid/shared/ui';

interface SearchResp {
  customers: Array<{ id: number; name: string; phone: string; debt: number }>;
  stations: Array<{ id: number; name: string; zone: string; busy: boolean }>;
  sessions: Array<{ id: number; status: string; startedAt: string; stationName: string; customerName: string | null; total: number | null }>;
  products: Array<{ id: number; name: string; price: number; stock: number | null }>;
}

interface Hit {
  key: string;
  group: string;
  icon: IconName;
  title: string;
  sub?: string;
  go: string;
}

/**
 * Быстрый поиск по всему клубу: Ctrl+K или значок лупы в шапке.
 * Клиент, стол, сессия по номеру (#123), товар или раздел — Enter открывает.
 * Окно — Kobalte Dialog, список — командная палитра (как cmdk у версии на React): стрелки по кругу, Enter, Home/End, Esc.
 */
export default function GlobalSearch(props: { pages: Array<{ to: string; label: string; icon: string }>; onClose: () => void }) {
  const navigate = useNavigate();
  const uid = createUniqueId();
  const [q, setQ] = createSignal('');
  const [data, setData] = createSignal<SearchResp | null>(null);
  const [loading, setLoading] = createSignal(false);
  const [selected, setSelected] = createSignal(0);
  const dq = createDebounced(() => q().trim(), 200);
  let seq = 0;

  createEffect(
    on(dq, (s) => {
      const my = ++seq;
      if (s.length < 2 && !/^#?\d+$/.test(s)) {
        setData(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      api<SearchResp>(`/api/search?q=${encodeURIComponent(s)}`)
        .then((d) => my === seq && setData(d))
        .catch(() => my === seq && setData(null))
        .finally(() => my === seq && setLoading(false));
    }),
  );
  onCleanup(() => seq++);

  const hits = createMemo<Hit[]>(() => {
    const out: Hit[] = [];
    const lq = dq().toLowerCase();
    if (lq) {
      for (const p of props.pages.filter((p) => p.label.toLowerCase().includes(lq)).slice(0, 4)) {
        out.push({ key: `p${p.to}`, group: 'Разделы', icon: p.icon as IconName, title: p.label, go: p.to });
      }
    }
    const d = data();
    if (d) {
      for (const s of d.sessions) {
        out.push({
          key: `se${s.id}`,
          group: 'Сессия',
          icon: 'history',
          title: `#${s.id} · ${s.stationName}`,
          sub: [s.status === 'active' ? 'идёт сейчас' : s.status === 'cancelled' ? 'отменена' : formatUZS(s.total), `с ${formatTime(s.startedAt)}`, s.customerName].filter(Boolean).join(' · '),
          go: s.status === 'active' ? `/stations` : `/history?q=${encodeURIComponent(`#${s.id}`)}`,
        });
      }
      for (const c of d.customers) {
        out.push({
          key: `c${c.id}`,
          group: 'Клиенты',
          icon: 'user',
          title: c.name,
          sub: [c.phone ? formatPhone(c.phone) : 'без телефона', c.debt > 0 ? `долг ${formatUZS(c.debt)}` : ''].filter(Boolean).join(' · '),
          go: `/customers?open=${c.id}`,
        });
      }
      for (const s of d.stations) {
        out.push({ key: `s${s.id}`, group: 'Столы', icon: 'grid', title: s.name, sub: [s.zone, s.busy ? 'занят' : 'свободен'].filter(Boolean).join(' · '), go: `/stations?open=${s.id}` });
      }
      for (const p of d.products) {
        out.push({
          key: `pr${p.id}`,
          group: 'Товары',
          icon: 'cup',
          title: p.name,
          sub: [formatUZS(p.price), p.stock !== null ? `на складе ${p.stock}` : ''].filter(Boolean).join(' · '),
          go: `/bar?q=${encodeURIComponent(p.name)}`,
        });
      }
    }
    return out;
  });
  // Новые результаты — выбор снова на первом (как у cmdk)
  createEffect(on(hits, () => setSelected(0)));
  const groups = () => [...new Set(hits().map((h) => h.group))];
  const itemId = (h: Hit) => `${uid}-${h.key}`;

  const open = (h: Hit) => {
    props.onClose();
    navigate(h.go);
  };
  const move = (to: number) => {
    const n = hits().length;
    if (!n) return;
    const i = ((to % n) + n) % n;
    setSelected(i);
    document.getElementById(itemId(hits()[i]))?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') move(selected() + 1);
    else if (e.key === 'ArrowUp') move(selected() - 1);
    else if (e.key === 'Home') move(0);
    else if (e.key === 'End') move(hits().length - 1);
    else if (e.key === 'Enter') {
      const h = hits()[selected()];
      if (h) open(h);
    } else return;
    e.preventDefault();
  };

  return (
    <K open onOpenChange={(o) => !o && props.onClose()}>
      <K.Portal>
        <K.Overlay
          data-slot="sheet-overlay"
          class="fixed inset-0 z-90 flex animate-fade items-start justify-center bg-[rgba(3,6,10,0.62)] px-3 pt-[calc(env(safe-area-inset-top,0px)+10vh)] pb-3 backdrop-blur-[4px] in-data-[theme=light]:bg-[rgba(15,22,35,0.4)] max-[601px]:pt-[calc(env(safe-area-inset-top,0px)+12px)]"
        >
          <K.Content
            class="flex max-h-[min(70vh,640px)] w-[min(620px,100%)] animate-search-in flex-col overflow-hidden rounded-[18px] border border-border-strong bg-card shadow-[var(--shadow)] focus:outline-none [&_kbd]:rounded-[6px] [&_kbd]:border [&_kbd]:border-border-strong [&_kbd]:bg-surface-2 [&_kbd]:px-1.5 [&_kbd]:py-px [&_kbd]:font-mono [&_kbd]:text-[11px] [&_kbd]:text-muted-foreground [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-2.5 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[11px] [&_[cmdk-group-heading]]:font-extrabold [&_[cmdk-group-heading]]:tracking-[0.06em] [&_[cmdk-group-heading]]:text-faint [&_[cmdk-group-heading]]:uppercase"
          >
            <K.Title class="sr-only">Поиск</K.Title>
            <div class="flex min-h-0 flex-1 flex-col" aria-label="Поиск по клубу">
              <div class="flex items-center gap-2.5 border-b border-border px-3.5 text-muted-foreground">
                <Icon name="search" size={20} />
                <input
                  class="min-h-14 w-full min-w-0 flex-1 rounded-md border-0 bg-transparent p-0 text-[17px] outline-none placeholder:text-faint"
                  value={q()}
                  onInput={(e) => setQ(e.currentTarget.value)}
                  onKeyDown={onKeyDown}
                  maxLength={60}
                  placeholder="Клиент, телефон, стол, #сессия, товар…"
                  aria-label="Что найти"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls={`${uid}-list`}
                  aria-autocomplete="list"
                  aria-activedescendant={hits()[selected()] ? itemId(hits()[selected()]) : undefined}
                  autocomplete="off"
                  spellcheck={false}
                  ref={(el) => queueMicrotask(() => el.focus())}
                />
                <Show when={loading()}>
                  <span class={spinner} aria-hidden="true" />
                </Show>
                <kbd class="max-[601px]:hidden">Esc</kbd>
              </div>
              <div id={`${uid}-list`} role="listbox" aria-label="Результаты" class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1.5">
                <Show
                  when={hits().length > 0}
                  fallback={
                    <div class="px-4 py-[22px] text-center text-[14px] text-muted-foreground">
                      {dq().length < 2 ? 'Начните вводить: имя или телефон клиента, название стола, номер сессии через #, товар.' : loading() ? 'Ищем…' : 'Ничего не нашли.'}
                    </div>
                  }
                >
                  <For each={groups()}>
                    {(g) => (
                      <div role="group" aria-label={g}>
                        <div cmdk-group-heading="" aria-hidden="true">
                          {g}
                        </div>
                        <For each={hits().filter((h) => h.group === g)}>
                          {(h) => (
                            <div
                              id={itemId(h)}
                              role="option"
                              aria-selected={hits()[selected()] === h}
                              data-selected={hits()[selected()] === h ? 'true' : undefined}
                              onPointerMove={() => setSelected(hits().indexOf(h))}
                              onClick={() => open(h)}
                              class="flex w-full cursor-pointer items-center gap-3 rounded-md p-2.5 text-left text-muted-foreground data-[selected=true]:bg-[var(--accent-soft)] data-[selected=true]:text-primary"
                            >
                              <Icon name={h.icon} size={20} />
                              <span class="flex min-w-0 flex-1 flex-col [&>b]:truncate [&>b]:text-[15px] [&>b]:text-foreground [&>span]:truncate [&>span]:text-[12.5px] [&>span]:text-muted-foreground">
                                <b>{h.title}</b>
                                <Show when={h.sub}>
                                  <span>{h.sub}</span>
                                </Show>
                              </span>
                              <Icon name="arrowRight" size={16} />
                            </div>
                          )}
                        </For>
                      </div>
                    )}
                  </For>
                </Show>
              </div>
            </div>
            <div class="flex flex-wrap gap-4 border-t border-border px-3.5 py-2.5 text-[12px] text-faint max-[601px]:hidden [&>span]:inline-flex [&>span]:items-center [&>span]:gap-1">
              <span>
                <kbd>↑</kbd>
                <kbd>↓</kbd> выбрать
              </span>
              <span>
                <kbd>Enter</kbd> открыть
              </span>
              <span>
                <kbd>Ctrl</kbd>+<kbd>K</kbd> поиск из любого раздела
              </span>
            </div>
          </K.Content>
        </K.Overlay>
      </K.Portal>
    </K>
  );
}
