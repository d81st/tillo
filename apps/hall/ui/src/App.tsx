import { useCallback, useEffect, useState } from 'react';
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

/** Экран кассы: первая настройка → вход → зал, смена, история, настройки */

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
  const [phase, setPhase] = useState<Phase>({ at: 'loading' });

  const boot = useCallback(async () => {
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
      {phase.at === 'login' && <LoginPage club={phase.club} demo={phase.demo} onDone={(me) => setPhase({ at: 'app', me })} />}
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
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('pcs');
  // Раздел открывается с начала страницы. Скобки обязательны: в новых браузерах scrollTo возвращает значение,
  // а эффект не должен возвращать ничего, кроме функции очистки
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [page]);
  const pages = PAGES.filter((p) => !p.admin || me.role === 'admin');
  const shift = data?.shift ?? null;
  const cloud = data?.cloud ?? null;
  const skew = cloud?.linked && cloud.clockSkewMs !== null && Math.abs(cloud.clockSkewMs) >= SKEW_WARN_MS ? cloud.clockSkewMs : null;
  // Значок связи с сайтом: кассиру — только когда что-то не так, администратору — ещё и «не подключено»
  const cloudChip = !cloud
    ? null
    : cloud.revoked
      ? { tone: 'out', text: 'Сайт отключил кассу' }
      : !cloud.linked
        ? me.role === 'admin'
          ? { tone: 'muted', text: 'Сайт не подключён' }
          : null
        : cloud.rejected > 0
          ? { tone: 'out', text: `Сайт не принял: ${cloud.rejected}` }
          : cloud.lastError
            ? { tone: 'warn', text: cloud.pending > 0 ? `Сайт: нет связи, в очереди ${cloud.pending}` : 'Сайт: нет связи' }
            : { tone: 'in', text: 'Сайт на связи' };
  const openCloud = () => {
    if (me.role !== 'admin') return;
    setSettingsTab('cloud');
    setPage('settings');
  };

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
                onClick={() => {
                  setSettingsTab('pcs');
                  setPage(p.id);
                }}
                aria-current={page === p.id ? 'page' : undefined}
                className={cn('h-10 flex-1 rounded-[10px] px-4 text-sm font-bold whitespace-nowrap transition md:flex-none', page === p.id ? 'bg-surface-3 text-foreground' : 'text-muted hover:bg-surface-2 hover:text-foreground')}
              >
                {p.label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {data?.demo && (
              <span title="Компьютеры, гости и деньги придуманы; ничего не сохраняется" className="flex h-10 items-center rounded-[10px] border border-dashed border-warn/40 px-3 text-[13px] font-semibold text-warn">
                Показ
              </span>
            )}
            {cloudChip && (
              <button
                type="button"
                onClick={openCloud}
                title={cloudChip.text}
                aria-label={cloudChip.text}
                className={cn(
                  'flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold transition',
                  me.role !== 'admin' && 'cursor-default',
                  cloudChip.tone === 'in' && 'border-border text-muted',
                  cloudChip.tone === 'muted' && 'border-dashed border-border text-faint',
                  cloudChip.tone === 'warn' && 'border-warn/30 bg-warn-soft text-warn',
                  cloudChip.tone === 'out' && 'border-out/30 bg-out-soft text-out',
                )}
              >
                <svg viewBox="0 0 20 20" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6 15.5a3.5 3.5 0 0 1-.6-6.95 4.75 4.75 0 0 1 9.2-.9A3.9 3.9 0 0 1 14.5 15.5H6Z" />
                </svg>
                <span className={cn(cloudChip.tone === 'in' || cloudChip.tone === 'muted' ? 'hidden xl:inline' : 'hidden md:inline')}>{cloudChip.text}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setPage('shift')}
              className={cn('flex h-10 items-center gap-2 rounded-[10px] border px-3 text-[13px] font-semibold transition', shift ? 'border-in/30 bg-in-soft text-in hover:brightness-110' : 'border-warn/30 bg-warn-soft text-warn hover:brightness-110')}
            >
              <span className={cn('size-2 rounded-full', shift ? 'bg-in' : 'animate-blink bg-warn')} />
              {shift ? (
                <span>
                  Смена с {clock(shift.openedAt)}
                  {!shift.moneyHidden && <span className="num ml-2 hidden text-foreground sm:inline">{sum(shift.cashExpected)}</span>}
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
        {data?.license && (data.license.state === 'warn' || data.license.state === 'expired') && (
          <div className={cn('px-4 py-1.5 text-center text-[13px] font-semibold', data.license.state === 'expired' ? 'bg-out-soft text-out' : 'bg-warn-soft text-warn')} role="alert">
            {data.license.message}
          </div>
        )}
        {offline && <div className="bg-out-soft px-4 py-1.5 text-center text-[13px] font-semibold text-out">Нет связи с сервером зала — данные на экране могут быть устаревшими</div>}
        {skew !== null && <div className="bg-warn-soft px-4 py-1.5 text-center text-[13px] font-semibold text-warn">{skewText(skew)} — сайт может не принять сессии. Поправьте время на компьютере кассы.</div>}
      </header>

      <main className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-4 lg:px-6 lg:py-5">
        {!data ? (
          <div className="py-20 text-center text-sm text-muted">Загрузка зала…</div>
        ) : page === 'hall' ? (
          <HallPage go={setPage} />
        ) : page === 'bookings' ? (
          <BookingsPage />
        ) : page === 'bar' ? (
          <BarPage />
        ) : page === 'shift' ? (
          <ShiftPage />
        ) : page === 'guests' ? (
          <GuestsPage goShift={() => setPage('shift')} />
        ) : page === 'history' ? (
          <HistoryPage />
        ) : (
          <SettingsPage key={settingsTab} initial={settingsTab} />
        )}
      </main>
    </div>
  );
}
