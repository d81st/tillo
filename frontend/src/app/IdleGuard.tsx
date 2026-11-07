import { useEffect, useState } from 'react';
import { setLogoutReason } from '../shared/api';
import { useAuth } from '../shared/auth';
import { Button } from '../shared/ui/index';

/**
 * Общий планшет кассы: без касаний и клавиш сессия закрывается, а не живёт оставшиеся 30 дней refresh.
 * Включает владелец в «Настройки → Бизнес» (15/30/60 минут); по умолчанию выключено —
 * оператор игрового клуба часами смотрит на таймеры, не касаясь экрана. Владельца не касается.
 */
const WARN_MS = 60 * 1000;

export default function IdleGuard() {
  const { user, logout } = useAuth();
  const [left, setLeft] = useState<number | null>(null);

  const minutes = user?.idleLogoutMin ?? 0;

  useEffect(() => {
    if (!user || !minutes) {
      setLeft(null);
      return;
    }
    const IDLE_MS = minutes * 60 * 1000;
    let warnTimer = 0;
    let tickTimer = 0;
    let killAt = 0;
    let closed = false;

    const expire = () => {
      if (closed) return;
      closed = true;
      window.clearTimeout(warnTimer);
      window.clearInterval(tickTimer);
      setLogoutReason(`Сессия закрыта: ${minutes} минут без действий.`);
      void logout();
    };

    const arm = () => {
      if (closed) return;
      window.clearTimeout(warnTimer);
      window.clearInterval(tickTimer);
      setLeft(null);
      killAt = Date.now() + IDLE_MS;
      warnTimer = window.setTimeout(() => {
        const tick = () => {
          const secs = Math.max(0, Math.ceil((killAt - Date.now()) / 1000));
          setLeft(secs);
          if (secs <= 0) expire();
        };
        tick();
        tickTimer = window.setInterval(tick, 250);
      }, IDLE_MS - WARN_MS);
    };

    const onActivity = () => arm();
    arm();
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity);
    // scroll не всплывает: слушаем на захвате, чтобы прокрутка списка тоже считалась действием
    window.addEventListener('scroll', onActivity, { passive: true, capture: true });
    return () => {
      closed = true;
      window.clearTimeout(warnTimer);
      window.clearInterval(tickTimer);
      window.removeEventListener('pointerdown', onActivity);
      window.removeEventListener('keydown', onActivity);
      window.removeEventListener('scroll', onActivity, { capture: true });
    };
  }, [user, minutes, logout]);

  if (left === null) return null;

  return (
    <div
      className="fixed inset-x-3 bottom-[calc(var(--tabbar-h)+12px+var(--safe-b))] z-50 mx-auto flex max-w-[520px] items-center gap-3 rounded-lg border border-border bg-card px-3.5 py-3 lg:bottom-4"
      role="status"
    >
      <p className="min-w-0 flex-1 text-[14px]">
        Сессия закроется через <b className="tabular-nums">{left}</b> с. Планшет без действий выходит из аккаунта.
      </p>
      <Button tone="primary" size="sm" onClick={() => setLeft(null)}>
        Я здесь
      </Button>
    </div>
  );
}
