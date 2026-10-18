import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { api } from '../shared/api';
import { useDebounced } from '../shared/hooks';
import { formatPhone, formatTime, formatUZS } from '../shared/format';
import { Icon, type IconName } from '../shared/icons';
import { spinner } from '../shared/ui';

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
 * Окно — Radix Dialog, список — командная палитра shadcn (cmdk): стрелки, Enter, Home/End, Esc.
 */
export default function GlobalSearch({ pages, onClose }: { pages: Array<{ to: string; label: string; icon: string }>; onClose: () => void }) {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const [data, setData] = useState<SearchResp | null>(null);
  const [loading, setLoading] = useState(false);
  const dq = useDebounced(q.trim(), 200);

  useEffect(() => {
    document.body.classList.add('sheet-open');
    return () => document.body.classList.remove('sheet-open');
  }, []);

  useEffect(() => {
    if (dq.length < 2 && !/^#?\d+$/.test(dq)) {
      setData(null);
      return;
    }
    let alive = true;
    setLoading(true);
    api<SearchResp>(`/api/search?q=${encodeURIComponent(dq)}`)
      .then((d) => alive && setData(d))
      .catch(() => alive && setData(null))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [dq]);

  const hits = useMemo<Hit[]>(() => {
    const out: Hit[] = [];
    const lq = dq.toLowerCase();
    if (lq) {
      for (const p of pages.filter((p) => p.label.toLowerCase().includes(lq)).slice(0, 4)) {
        out.push({ key: `p${p.to}`, group: 'Разделы', icon: p.icon as IconName, title: p.label, go: p.to });
      }
    }
    if (data) {
      for (const s of data.sessions) {
        out.push({
          key: `se${s.id}`,
          group: 'Сессия',
          icon: 'history',
          title: `#${s.id} · ${s.stationName}`,
          sub: [s.status === 'active' ? 'идёт сейчас' : s.status === 'cancelled' ? 'отменена' : formatUZS(s.total), `с ${formatTime(s.startedAt)}`, s.customerName].filter(Boolean).join(' · '),
          go: s.status === 'active' ? `/stations` : `/history?q=${encodeURIComponent(`#${s.id}`)}`,
        });
      }
      for (const c of data.customers) {
        out.push({
          key: `c${c.id}`,
          group: 'Клиенты',
          icon: 'user',
          title: c.name,
          sub: [c.phone ? formatPhone(c.phone) : 'без телефона', c.debt > 0 ? `долг ${formatUZS(c.debt)}` : ''].filter(Boolean).join(' · '),
          go: `/customers?open=${c.id}`,
        });
      }
      for (const s of data.stations) {
        out.push({ key: `s${s.id}`, group: 'Столы', icon: 'grid', title: s.name, sub: [s.zone, s.busy ? 'занят' : 'свободен'].filter(Boolean).join(' · '), go: `/stations?open=${s.id}` });
      }
      for (const p of data.products) {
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
  }, [data, dq, pages]);

  const open = (h: Hit) => {
    onClose();
    navigate(h.go);
  };
  const groups = [...new Set(hits.map((h) => h.group))];

  return (
    <DialogPrimitive.Root open onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="gs-backdrop">
          <DialogPrimitive.Content className="gs" aria-describedby={undefined}>
            <DialogPrimitive.Title className="sr-only">Поиск</DialogPrimitive.Title>
            {/* Результаты приходят с сервера уже отобранными — своя фильтрация cmdk выключена */}
            <Command shouldFilter={false} loop label="Поиск по клубу">
              <div className="gs-input">
                <Icon name="search" size={20} />
                <CommandInput value={q} onValueChange={setQ} maxLength={60} placeholder="Клиент, телефон, стол, #сессия, товар…" aria-label="Что найти" autoFocus />
                {loading && <span className={spinner} aria-hidden />}
                <kbd className="gs-esc">Esc</kbd>
              </div>
              <CommandList className="gs-list">
                {hits.length === 0 ? (
                  <div className="gs-empty">
                    {dq.length < 2 ? 'Начните вводить: имя или телефон клиента, название стола, номер сессии через #, товар.' : loading ? 'Ищем…' : 'Ничего не нашли.'}
                  </div>
                ) : (
                  groups.map((g) => (
                    <CommandGroup key={g} heading={g}>
                      {hits
                        .filter((h) => h.group === g)
                        .map((h) => (
                          <CommandItem key={h.key} value={h.key} onSelect={() => open(h)} className="gs-hit">
                            <Icon name={h.icon} size={20} />
                            <span className="gs-hit-text">
                              <b>{h.title}</b>
                              {h.sub && <span>{h.sub}</span>}
                            </span>
                            <Icon name="arrowRight" size={16} />
                          </CommandItem>
                        ))}
                    </CommandGroup>
                  ))
                )}
              </CommandList>
            </Command>
            <div className="gs-foot">
              <span><kbd>↑</kbd><kbd>↓</kbd> выбрать</span>
              <span><kbd>Enter</kbd> открыть</span>
              <span><kbd>Ctrl</kbd>+<kbd>K</kbd> поиск из любого раздела</span>
            </div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Overlay>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
