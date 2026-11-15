import { useCallback, useEffect, useState } from 'react';
import { LoginPage, SetupPage } from './features/auth/AuthPages';
import { HallPage } from './features/hall/HallPage';
import { HistoryPage } from './features/history/HistoryPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { ShiftPage } from './features/shift/ShiftPage';
import { get, hasToken, post, setAuthLostHandler, setToken } from './shared/api';
import { clock, sum } from './shared/format';
import { HallProvider, useHall } from './shared/hall';
import type { StaffView } from './shared/types';
import { cn, ToastProvider } from './shared/ui';

/** Экран кассы: первая настройка → вход → зал, смена, история, настройки */

type Phase = { at: 'loading' } | { at: 'down' } | { at: 'setup' } | { at: 'login'; club: string } | { at: 'app'; me: StaffView };
export type Page = 'hall' | 'shift' | 'history' | 'settings';

const PAGES: Array<{ id: Page; label: string; admin?: boolean }> = [
  { id: 'hall', label: 'Зал' },
  { id: 'shift', label: 'Смена' },
  { id: 'history', label: 'История' },
  { id: 'settings', label: 'Настройки', admin: true },
];

export function App() {
  const [phase, setPhase] = useState<Phase>({ at: 'loading' });

  const boot = useCallback(async () => {
    try {
      const status = await get<{ setup: boolean; club: string }>('/status');
      if (status.setup) return setPhase({ at: 'setup' });
      if (hasToken()) {
        try {
          return setPhase({ at: 'app', me: await get<StaffView>('/me') });
        } catch {
          setToken(null);
        }
      }
      setPhase({ at: 'login', club: status.club });
    } catch {
      setPhase({ at: 'down' });
    }
  }, []);

  useEffect(() => {
    setAuthLostHandler(() => void boot());
    void boot();
  }, [boot]);

  // Сервер зала ещё запускается — пробуем снова, пока не ответит
  useEffect(() => {
    if (phase.at !== 'down') return;
    const t = setTimeout(() => void boot(), 3000);
    return () => clearTimeout(t);
  }, [phase, boot]);

  return (
    <ToastProvider>
      {phase.at === 'loading' && <div className="grid min-h-dvh place-items-center text-sm text-muted">Загрузка…</div>}
      {phase.at === 'down' && (
        <div className="grid min-h-dvh place-items-center px-6 text-center">
          <div>
            <div className="text-lg font-extrabold">Сервер зала не отвечает</div>
            <div className="mt-2 text-sm text-muted">Проверьте, что программа кассы запущена. Экран подключится сам.</div>
          </div>
        </div>
      )}
      {phase.at === 'setup' && <SetupPage onDone={(me) => setPhase({ at: 'app', me })} />}
      {phase.at === 'login' && <LoginPage club={phase.club} onDone={(me) => setPhase({ at: 'app', me })} />}
      {phase.at === 'app' && (
        <HallProvider me={phase.me}>
          <Shell
            onLogout={async () => {
              await post('/logout').catch(() => {});
              setToken(null);
              void boot();
            }}
          />
        </HallProvider>
      )}
    </ToastProvider>
  );
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const { data, offline, me } = useHall();
  const [page, setPage] = useState<Page>('hall');
  // Раздел открывается с начала страницы. Скобки обязательны: в новых браузерах scrollTo возвращает значение,
  // а эффект не должен возвращать ничего, кроме функции очистки
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  const pages = PAGES.filter((p) => !p.admin || me.role === 'admin');
  const shift = data?.shift ?? null;

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 lg:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-accent text-[15px] font-extrabold text-white">T</div>
            <div className="min-w-0">
              <div className="truncate text-[15px] leading-tight font-extrabold">{data?.club ?? '…'}</div>
              <div className="text-[12px] leading-tight text-muted">касса зала</div>
            </div>
          </div>

          <nav className="order-last flex w-full gap-1 overflow-x-auto md:order-none md:ml-4 md:w-auto" aria-label="Разделы">
            {pages.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPage(p.id)}
                aria-current={page === p.id ? 'page' : undefined}
                className={cn('h-10 flex-1 rounded-[10px] px-4 text-sm font-bold whitespace-nowrap transition md:flex-none', page === p.id ? 'bg-surface-3 text-foreground' : 'text-muted hover:bg-surface-2 hover:text-foreground')}
              >
                {p.label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage('shift')}
              className={cn('flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold transition', shift ? 'border-in/30 bg-in-soft text-in hover:brightness-110' : 'border-warn/30 bg-warn-soft text-warn hover:brightness-110')}
            >
              <span className={cn('size-2 rounded-full', shift ? 'bg-in' : 'animate-blink bg-warn')} />
              {shift ? (
                <span>
                  Смена с {clock(shift.openedAt)}
                  <span className="num ml-2 hidden text-foreground sm:inline">{sum(shift.cashExpected)}</span>
                </span>
              ) : (
                'Смена закрыта'
              )}
            </button>
            <div className="hidden text-right leading-tight sm:block">
              <div className="max-w-40 truncate text-[13px] font-semibold">{me.name}</div>
              <div className="text-[12px] text-muted">{me.role === 'admin' ? 'администратор' : 'кассир'}</div>
            </div>
            <button type="button" onClick={onLogout} title="Выйти" aria-label="Выйти" className="grid size-10 place-items-center rounded-[10px] text-muted hover:bg-surface-2 hover:text-foreground">
              <svg viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 3H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3M13 14l4-4-4-4M17 10H8" />
              </svg>
            </button>
          </div>
        </div>
        {offline && <div className="bg-out-soft px-4 py-1.5 text-center text-[13px] font-semibold text-out">Нет связи с сервером зала — данные на экране могут быть устаревшими</div>}
      </header>

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4 lg:px-6 lg:py-5">
        {!data ? (
          <div className="py-20 text-center text-sm text-muted">Загрузка зала…</div>
        ) : page === 'hall' ? (
          <HallPage go={setPage} />
        ) : page === 'shift' ? (
          <ShiftPage />
        ) : page === 'history' ? (
          <HistoryPage />
        ) : (
          <SettingsPage />
        )}
      </main>
    </div>
  );
}
