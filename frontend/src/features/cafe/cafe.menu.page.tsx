import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { formatUZS } from '../../shared/format';
import Logo from '../../shared/Logo';
import { BRAND } from '../../shared/brand';

interface MenuView {
  business: string;
  table: string | null;
  servicePct: number;
  categories: Array<{ name: string; items: Array<{ id: number; name: string; price: number; options: Array<{ group: string; kind: 'one' | 'add'; name: string; priceDelta: number }> }> }>;
}

/**
 * QR-меню для гостя: открывается со стола без входа. Категории, поиск, цены и варианты блюд.
 * Светлое и крупное — читается при любом освещении в зале.
 */
export default function PublicMenuPage() {
  const { token } = useParams();
  const [params] = useSearchParams();
  const [menu, setMenu] = useState<MenuView | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string | null>(null);

  useEffect(() => {
    const t = params.get('t');
    fetch(`/api/public/menu/${encodeURIComponent(token ?? '')}${t ? `?t=${encodeURIComponent(t)}` : ''}`)
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error ?? 'Меню не найдено');
        setMenu(data);
        document.title = `Меню — ${data.business}`;
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Меню не найдено'));
  }, [token, params]);

  const shown = useMemo(() => {
    if (!menu) return [];
    const needle = q.trim().toLowerCase();
    return menu.categories
      .filter((c) => !cat || c.name === cat)
      .map((c) => ({ ...c, items: needle ? c.items.filter((i) => i.name.toLowerCase().includes(needle)) : c.items }))
      .filter((c) => c.items.length);
  }, [menu, q, cat]);

  if (error) {
    return (
      <div className="grid min-h-dvh place-items-center bg-[#f7f5f0] p-6 text-center text-[#1b1a17]">
        <div className="flex flex-col items-center gap-3">
          <Logo size={48} />
          <b className="text-[18px]">{error}</b>
          <span className="text-[14px] text-[#6b665c]">Попросите официанта — он подскажет новый код.</span>
        </div>
      </div>
    );
  }
  if (!menu) {
    return <div className="grid min-h-dvh place-items-center bg-[#f7f5f0] text-[#6b665c]">Загружаем меню…</div>;
  }
  return (
    <div className="min-h-dvh bg-[#f7f5f0] text-[#1b1a17]">
      <header className="sticky top-0 z-10 flex flex-col gap-2.5 border-b border-[#e6e1d6] bg-[#f7f5f0]/95 px-4 pt-4 pb-3 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[720px] items-center gap-3">
          <div className="min-w-0 flex-1">
            <h1 className="m-0 truncate font-heading text-[22px] font-bold">{menu.business}</h1>
            <div className="text-[13px] text-[#6b665c]">{menu.table ? `${menu.table} · меню` : 'Меню'}</div>
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-2">
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Найти блюдо"
            aria-label="Найти блюдо"
            className="h-11 w-full rounded-xl border border-[#e6e1d6] bg-white px-3.5 text-[16px] outline-none focus:border-[#b07e22]"
          />
          {menu.categories.length > 1 && (
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-0.5" role="tablist" aria-label="Разделы меню">
              {[null, ...menu.categories.map((c) => c.name)].map((c) => (
                <button
                  key={c ?? '_all'}
                  type="button"
                  role="tab"
                  aria-selected={cat === c}
                  onClick={() => setCat(c)}
                  className={`h-9 shrink-0 rounded-full border px-3.5 text-[14px] font-medium ${cat === c ? 'border-[#1b1a17] bg-[#1b1a17] text-white' : 'border-[#e6e1d6] bg-white'}`}
                >
                  {c === null ? 'Всё' : c || 'Блюда'}
                </button>
              ))}
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-[720px] flex-col gap-5 px-4 py-4">
        {shown.length === 0 && <div className="py-10 text-center text-[#6b665c]">{q ? 'Ничего не нашлось' : 'Меню пока пустое'}</div>}
        {shown.map((c) => (
          <section key={c.name} className="flex flex-col gap-2">
            <h2 className="m-0 text-[13px] font-bold tracking-[0.06em] text-[#8a6418] uppercase">{c.name || 'Блюда'}</h2>
            <ul className="m-0 flex list-none flex-col divide-y divide-[#ece7dc] rounded-2xl bg-white p-0 shadow-[0_1px_0_#e6e1d6]">
              {c.items.map((i) => (
                <li key={i.id} className="flex flex-col gap-1 px-4 py-3">
                  <div className="flex items-baseline gap-3">
                    <span className="min-w-0 flex-1 text-[16px] font-semibold">{i.name}</span>
                    <span className="shrink-0 text-[16px] font-bold tabular-nums">{formatUZS(i.price)}</span>
                  </div>
                  {i.options.length > 0 && (
                    <div className="text-[13px] text-[#6b665c]">
                      {i.options.map((o) => `${o.name}${o.priceDelta ? ` ${o.priceDelta > 0 ? '+' : '−'}${formatUZS(Math.abs(o.priceDelta))}` : ''}`).join(' · ')}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
        {menu.servicePct > 0 && <div className="text-center text-[13px] text-[#6b665c]">К счёту за столом добавляется обслуживание {menu.servicePct}%.</div>}
        <footer className="flex items-center justify-center gap-1.5 py-4 text-[12px] text-[#8b867b]">
          <Logo size={16} /> Меню работает на {BRAND.name}
        </footer>
      </main>
    </div>
  );
}
