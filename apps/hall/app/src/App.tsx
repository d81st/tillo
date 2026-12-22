import { createEffect, createSignal, Match, onCleanup, Show, Switch } from 'solid-js';
import { HallAlerts } from './features/alerts/HallAlerts';
import { LoginPage, SetupPage } from './features/auth/AuthPages';
import { BarPage } from './features/bar/BarPage';
import { BookingsPage } from './features/bookings/BookingsPage';
import { GuestsPage } from './features/guests/GuestsPage';
import { HallPage } from './features/hall/HallPage';
import { HistoryPage } from './features/history/HistoryPage';
import { SKEW_WARN_MS, skewText } from './features/settings/CloudTab';
import { SettingsPage, type SettingsTab } from './features/settings/SettingsPage';
import { ShiftPage } from './features/shift/ShiftPage';
import { get, hasToken, post, setAuthLostHandler, setToken } from './shared/api';
import { clock, sum } from './shared/format';
import { HallProvider, useHall } from './shared/hall';
import type { DemoInfo, KassaStatus, StaffView } from './shared/types';
import { cn, ToastProvider } from './shared/ui';

/** Экран кассы: первая настройка → вход → зал, брони, бар, смена, гости, история, настройки */

type Phase = { at: 'loading' } | { at: 'down' } | { at: 'setup' } | { at: 'login'; club: string; demo?: DemoInfo } | { at: 'app'; me: StaffView };
export type Page = 'hall' | 'bookings' | 'bar' | 'shift' | 'guests' | 'history' | 'settings';

const PAGES: Array<{ id: Page; label: string; admin?: boolean }> = [
  { id: 'hall', label: 'Зал' },
  { id: 'bookings', label: 'Брони' },
  { id: 'bar', label: 'Бар' },
  { id: 'shift', label: 'Смена' },
  { id: 'guests', label: 'Гости' },
  { id: 'history', label: 'История' },
  { id: 'settings', label: 'Настройки', admin: true },
];

export function App() {
  const [phase, setPhase] = createSignal<Phase>({ at: 'loading' });

  const boot = async () => {
    try {
      const status = await get<KassaStatus>('/status');
      if (status.setup) return setPhase({ at: 'setup' });
      if (hasToken()) {
        try {
          return setPhase({ at: 'app', me: await get<StaffView>('/me') });
        } catch {
          setToken(null);
        }
      }
      setPhase({ at: 'login', club: status.club, demo: status.demo });
    } catch {
      setPhase({ at: 'down' });
    }
  };

  setAuthLostHandler(() => void boot());
  void boot();

  // Сервер зала ещё запускается — пробуем снова, пока не ответит
  createEffect(() => {
    if (phase().at !== 'down') return;
    const t = setTimeout(() => void boot(), 3000);
    onCleanup(() => clearTimeout(t));
  });

  const logout = async () => {
    await post('/logout').catch(() => {});
    setToken(null);
    void boot();
  };

  return (
    <ToastProvider>
      <Switch>
        <Match when={phase().at === 'loading'}>
          <div class="grid min-h-dvh place-items-center text-sm text-muted">Загрузка…</div>
        </Match>
        <Match when={phase().at === 'down'}>
          <div class="grid min-h-dvh place-items-center px-6 text-center">
            <div>
              <div class="text-lg font-extrabold">Сервер зала не отвечает</div>
              <div class="mt-2 text-sm text-muted">Проверьте, что программа кассы запущена. Экран подключится сам.</div>
            </div>
          </div>
        </Match>
        <Match when={phase().at === 'setup'}>
          <SetupPage onDone={(me) => setPhase({ at: 'app', me })} />
        </Match>
        <Match when={(() => { const p = phase(); return p.at === 'login' ? p : null; })()}>
          {(p) => <LoginPage club={p().club} demo={p().demo} onDone={(me) => setPhase({ at: 'app', me })} />}
        </Match>
        <Match when={(() => { const p = phase(); return p.at === 'app' ? p : null; })()} keyed>
          {(p) => (
            <HallProvider me={p.me}>
              <Shell onLogout={() => void logout()} />
            </HallProvider>
          )}
        </Match>
      </Switch>
    </ToastProvider>
  );
}

function Shell(props: { onLogout: () => void }) {
  const { data, offline, me } = useHall();
  const [page, setPage] = createSignal<Page>('hall');
  const [settingsTab, setSettingsTab] = createSignal<SettingsTab>('pcs');
  // Раздел открывается с начала страницы
  createEffect(() => {
    page();
    window.scrollTo(0, 0);
  });
  const pages = PAGES.filter((p) => !p.admin || me.role === 'admin');
  const shift = () => data()?.shift ?? null;
  const cloud = () => data()?.cloud ?? null;
  const skew = () => {
    const c = cloud();
    return c?.linked && c.clockSkewMs !== null && Math.abs(c.clockSkewMs) >= SKEW_WARN_MS ? c.clockSkewMs : null;
  };
  // Значок связи с сайтом: кассиру — только когда что-то не так, администратору — ещё и «не подключено»
  const cloudChip = () => {
    const c = cloud();
    if (!c) return null;
    if (c.revoked) return { tone: 'out', text: 'Сайт отключил кассу' };
    if (!c.linked) return me.role === 'admin' ? { tone: 'muted', text: 'Сайт не подключён' } : null;
    if (c.rejected > 0) return { tone: 'out', text: `Сайт не принял: ${c.rejected}` };
    if (c.lastError) return { tone: 'warn', text: c.pending > 0 ? `Сайт: нет связи, в очереди ${c.pending}` : 'Сайт: нет связи' };
    return { tone: 'in', text: 'Сайт на связи' };
  };
  const openCloud = () => {
    if (me.role !== 'admin') return;
    setSettingsTab('cloud');
    setPage('settings');
  };

  return (
    <div class="flex min-h-dvh flex-col">
      <header class="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div class="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 lg:px-6">
          <div class="flex min-w-0 items-center gap-2.5">
            <div class="grid size-9 shrink-0 place-items-center rounded-[10px] bg-accent text-[15px] font-extrabold text-white">T</div>
            <div class="min-w-0">
              <div class="truncate text-[15px] leading-tight font-extrabold">{data()?.club ?? '…'}</div>
              <div class="text-[12px] leading-tight text-muted">касса зала</div>
            </div>
          </div>

          <nav class="order-last flex w-full gap-1 overflow-x-auto md:order-none md:ml-4 md:w-auto" aria-label="Разделы">
            {pages.map((p) => (
              <button
                type="button"
                onClick={() => {
                  setSettingsTab('pcs');
                  setPage(p.id);
                }}
                aria-current={page() === p.id ? 'page' : undefined}
                class={cn('h-10 flex-1 rounded-[10px] px-4 text-sm font-bold whitespace-nowrap transition md:flex-none', page() === p.id ? 'bg-surface-3 text-foreground' : 'text-muted hover:bg-surface-2 hover:text-foreground')}
              >
                {p.label}
              </button>
            ))}
          </nav>

          <div class="ml-auto flex items-center gap-2">
            <Show when={data()?.demo}>
              <span title="Компьютеры, гости и деньги придуманы; ничего не сохраняется" class="flex h-10 items-center rounded-[10px] border border-dashed border-warn/40 px-3 text-[13px] font-semibold text-warn">
                Показ
              </span>
            </Show>
            <Show when={cloudChip()}>
              {(chip) => (
                <button
                  type="button"
                  onClick={openCloud}
                  title={chip().text}
                  aria-label={chip().text}
                  class={cn(
                    'flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold transition',
                    me.role !== 'admin' && 'cursor-default',
                    chip().tone === 'in' && 'border-border text-muted',
                    chip().tone === 'muted' && 'border-dashed border-border text-faint',
                    chip().tone === 'warn' && 'border-warn/30 bg-warn-soft text-warn',
                    chip().tone === 'out' && 'border-out/30 bg-out-soft text-out',
                  )}
                >
                  <svg viewBox="0 0 20 20" class="size-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M6 15.5a3.5 3.5 0 0 1-.6-6.95 4.75 4.75 0 0 1 9.2-.9A3.9 3.9 0 0 1 14.5 15.5H6Z" />
                  </svg>
                  <span class={cn(chip().tone === 'in' || chip().tone === 'muted' ? 'hidden xl:inline' : 'hidden md:inline')}>{chip().text}</span>
                </button>
              )}
            </Show>
            <button
              type="button"
              onClick={() => setPage('shift')}
              class={cn('flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold transition', shift() ? 'border-in/30 bg-in-soft text-in hover:brightness-110' : 'border-warn/30 bg-warn-soft text-warn hover:brightness-110')}
            >
              <span class={cn('size-2 rounded-full', shift() ? 'bg-in' : 'animate-blink bg-warn')} />
              <Show when={shift()} fallback="Смена закрыта">
                {(s) => (
                  <span>
                    Смена с {clock(s().openedAt)}
                    <Show when={!s().moneyHidden}>
                      <span class="num ml-2 hidden text-foreground sm:inline">{sum(s().cashExpected)}</span>
                    </Show>
                  </span>
                )}
              </Show>
            </button>
            <HallAlerts />
            <div class="hidden text-right leading-tight sm:block">
              <div class="max-w-40 truncate text-[13px] font-semibold">{me.name}</div>
              <div class="text-[12px] text-muted">{me.role === 'admin' ? 'администратор' : 'кассир'}</div>
            </div>
            <button type="button" onClick={() => props.onLogout()} title="Выйти" aria-label="Выйти" class="grid size-10 place-items-center rounded-[10px] text-muted hover:bg-surface-2 hover:text-foreground">
              <svg viewBox="0 0 20 20" class="size-5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M8 3H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3M13 14l4-4-4-4M17 10H8" />
              </svg>
            </button>
          </div>
        </div>
        <Show when={(() => { const l = data()?.license; return l && (l.state === 'warn' || l.state === 'expired') ? l : null; })()}>
          {(l) => (
            <div class={cn('px-4 py-1.5 text-center text-[13px] font-semibold', l().state === 'expired' ? 'bg-out-soft text-out' : 'bg-warn-soft text-warn')} role="alert">
              {l().message}
            </div>
          )}
        </Show>
        <Show when={offline()}>
          <div class="bg-out-soft px-4 py-1.5 text-center text-[13px] font-semibold text-out">Нет связи с сервером зала — данные на экране могут быть устаревшими</div>
        </Show>
        <Show when={skew() !== null}>
          <div class="bg-warn-soft px-4 py-1.5 text-center text-[13px] font-semibold text-warn">{skewText(skew()!)} — сайт может не принять сессии. Поправьте время на компьютере кассы.</div>
        </Show>
      </header>

      <main class="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4 lg:px-6 lg:py-5">
        <Show when={data()} fallback={<div class="py-20 text-center text-sm text-muted">Загрузка зала…</div>}>
          <Switch>
            <Match when={page() === 'hall'}>
              <HallPage go={setPage} />
            </Match>
            <Match when={page() === 'bookings'}>
              <BookingsPage />
            </Match>
            <Match when={page() === 'bar'}>
              <BarPage />
            </Match>
            <Match when={page() === 'shift'}>
              <ShiftPage />
            </Match>
            <Match when={page() === 'guests'}>
              <GuestsPage goShift={() => setPage('shift')} />
            </Match>
            <Match when={page() === 'history'}>
              <HistoryPage />
            </Match>
            <Match when={page() === 'settings'}>
              {/* Новая вкладка — новые настройки */}
              <Show when={settingsTab()} keyed>
                {(tab) => <SettingsPage initial={tab} />}
              </Show>
            </Match>
          </Switch>
        </Show>
      </main>
    </div>
  );
}
