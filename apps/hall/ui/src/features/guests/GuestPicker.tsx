import { useEffect, useState } from 'react';
import { get } from '../../shared/api';
import { sum } from '../../shared/format';
import type { GuestView } from '../../shared/types';
import { Field, Input } from '../../shared/ui';

/**
 * Кто садится за компьютер: гость с аккаунтом (тогда можно платить с баланса) или разовый гость —
 * просто имя, чтобы найти его на карте зала. Кассир печатает имя, логин или телефон; подходящие аккаунты
 * появляются под полем.
 */
export function GuestPicker({ name, onName, guest, onGuest }: { name: string; onName: (v: string) => void; guest: GuestView | null; onGuest: (g: GuestView | null) => void }) {
  const [found, setFound] = useState<GuestView[]>([]);
  const q = name.trim();

  useEffect(() => {
    if (guest || q.length < 2) return setFound([]);
    let live = true;
    const t = setTimeout(() => {
      get<{ guests: GuestView[] }>(`/guests?q=${encodeURIComponent(q)}`)
        .then((r) => live && setFound(r.guests.filter((g) => g.active).slice(0, 5)))
        .catch(() => {});
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, guest]);

  if (guest) {
    return (
      <div>
        <div className="mb-1.5 text-[13px] font-medium text-muted">Гость</div>
        <div className="flex items-center justify-between gap-3 rounded-[10px] border border-accent/40 bg-accent-soft px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-sm font-bold">{guest.name}</div>
            <div className="text-[12px] text-muted">
              аккаунт{guest.login ? ` · ${guest.login}` : ''} · на балансе <span className="num text-foreground">{sum(guest.balance)}</span>
              {guest.bonus > 0 && ` (бонус ${sum(guest.bonus)})`}
            </div>
          </div>
          <button type="button" onClick={() => onGuest(null)} className="shrink-0 rounded-[8px] px-2 py-1 text-[13px] font-semibold text-muted hover:bg-surface-3 hover:text-foreground">
            Убрать
          </button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <Field label="Гость" hint={found.length ? undefined : 'Необязательно. Имя, логин или телефон — найдётся гость с балансом'}>
        <Input value={name} onChange={(e) => onName(e.target.value)} placeholder="Имя или ник" maxLength={80} autoComplete="off" />
      </Field>
      {found.length > 0 && (
        <ul className="mt-1.5 overflow-hidden rounded-[10px] border border-border">
          {found.map((g) => (
            <li key={g.id} className="border-b border-border last:border-b-0">
              <button
                type="button"
                disabled={!!g.pcName}
                onClick={() => {
                  onGuest(g);
                  setFound([]);
                }}
                className="flex w-full items-center justify-between gap-3 bg-surface-2 px-3 py-2 text-left hover:bg-surface-3 disabled:opacity-50"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{g.name}</span>
                  <span className="block text-[12px] text-muted">{g.pcName ? `уже играет за ${g.pcName}` : [g.login, g.phone].filter(Boolean).join(' · ') || 'аккаунт'}</span>
                </span>
                <span className="num shrink-0 text-sm font-bold">{sum(g.balance)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
