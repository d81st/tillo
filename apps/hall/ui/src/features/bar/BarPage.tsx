import { useCallback, useEffect, useMemo, useState } from 'react';
import { get, post } from '../../shared/api';
import { dayClock, num, sum } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { BarProduct, BarSale, GuestCard, GuestView } from '../../shared/types';
import { Button, Card, Chip, Empty, Field, Note, Select, cn, useAction, useToast } from '../../shared/ui';
import { GuestPicker } from '../guests/GuestPicker';
import { PAY_DEFAULT, PaymentPicker, paymentOf, type PayState } from '../hall/PaymentPicker';

/**
 * Бар: снеки и напитки за деньги или с баланса гостя. Товары, цены и остатки приходят с сайта Tillo;
 * продажа сразу попадает в кассу смены, а на сайт уходит при обмене — там списывается склад.
 * Покупку можно записать на компьютер: в чеке будут ПК и гость, а баланс берётся у гостя этой сессии.
 */

type Cart = Map<number, number>;

export function BarPage() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [products, setProducts] = useState<BarProduct[] | null>(null);
  const [sales, setSales] = useState<BarSale[]>([]);
  const [category, setCategory] = useState('');
  const [cart, setCart] = useState<Cart>(new Map());
  const [pcId, setPcId] = useState<number | null>(null);
  const [guestName, setGuestName] = useState('');
  const [guest, setGuest] = useState<GuestView | null>(null);
  const [pay, setPay] = useState<PayState>(PAY_DEFAULT);
  const [money, setMoney] = useState(0);

  const load = useCallback(async () => {
    const r = await get<{ products: BarProduct[]; sales: BarSale[] }>('/bar');
    setProducts(r.products);
    setSales(r.sales);
  }, []);
  useEffect(() => {
    void load().catch(() => setProducts([]));
    // Каталог мог обновиться с сайта — раз в полминуты
    const t = setInterval(() => void load().catch(() => {}), 30_000);
    return () => clearInterval(t);
  }, [load]);

  const busyPcs = (data?.pcs ?? []).filter((p) => p.session && (p.session.status === 'active' || p.session.status === 'paused'));
  const session = busyPcs.find((p) => p.id === pcId)?.session ?? null;
  const guestId = guest?.id ?? session?.guestId ?? null;

  // С баланса — только деньги: бонус тратится на время
  useEffect(() => {
    if (!guestId) return setMoney(0);
    let live = true;
    get<GuestCard>(`/guests/${guestId}`)
      .then((c) => live && setMoney(Math.max(0, c.guest.balance - c.guest.bonus)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [guestId, sales.length]);

  const list = products ?? [];
  const categories = useMemo(() => [...new Set(list.map((p) => p.category).filter(Boolean))], [list]);
  // Закончившиеся — в конце: кассир ищет то, что можно продать
  const shown = (category ? list.filter((p) => p.category === category) : list).slice().sort((a, b) => Number(a.trackStock && a.stock <= 0) - Number(b.trackStock && b.stock <= 0));
  const byId = new Map(list.map((p) => [p.id, p]));
  const lines = [...cart.entries()].map(([id, qty]) => ({ p: byId.get(id), qty })).filter((l): l is { p: BarProduct; qty: number } => !!l.p);
  const total = lines.reduce((s, l) => s + l.p.price * l.qty, 0);
  const payment = paymentOf(pay, total, money);
  const left = (p: BarProduct) => (p.trackStock ? p.stock - (cart.get(p.id) ?? 0) : Infinity);

  const add = (p: BarProduct, d: number) =>
    setCart((cur) => {
      const next = new Map(cur);
      const q = Math.max(0, Math.min((cur.get(p.id) ?? 0) + d, p.trackStock ? p.stock : 99, 99));
      if (q) next.set(p.id, q);
      else next.delete(p.id);
      return next;
    });

  const sell = () =>
    run(async () => {
      if (!payment) return;
      const sale = await post<BarSale>('/bar/sales', {
        items: lines.map((l) => ({ productId: l.p.id, qty: l.qty })),
        payment,
        ...(session ? { sessionId: session.id } : {}),
        ...(guest ? { guestId: guest.id } : {}),
      });
      toast.ok(`Продано на ${sum(sale.total)}`);
      setCart(new Map());
      setPay(PAY_DEFAULT);
      setGuest(null);
      setGuestName('');
      setPcId(null);
      await Promise.all([load(), refresh()]);
    });

  if (products === null) return <div className="py-16 text-center text-sm text-muted">Загрузка…</div>;

  if (!list.length) {
    return (
      <Card>
        <Empty
          title="Товаров бара пока нет"
          text={
            data?.cloud?.linked
              ? 'Товары, цены и остатки заводятся на сайте Tillo в разделе «Склад» и приходят в кассу сами при обмене с сайтом.'
              : 'Товары приходят с сайта Tillo. Подключите кассу к сайту: Настройки → «Сайт Tillo».'
          }
        />
      </Card>
    );
  }

  return (
    <div className={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]', lines.length > 0 && 'pb-20 lg:pb-0')}>
      <div className="min-w-0 space-y-3">
        {categories.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            <Chip active={!category} onClick={() => setCategory('')}>
              Все
            </Chip>
            {categories.map((c) => (
              <Chip key={c} active={category === c} onClick={() => setCategory(c)}>
                {c}
              </Chip>
            ))}
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
          {shown.map((p) => {
            const out = left(p) <= 0;
            const inCart = cart.get(p.id) ?? 0;
            return (
              <button
                key={p.id}
                type="button"
                disabled={out}
                onClick={() => add(p, 1)}
                className={cn(
                  'relative flex min-h-[88px] flex-col justify-between rounded-[12px] border p-3 text-left transition',
                  out ? 'cursor-not-allowed border-border opacity-45' : 'border-border bg-surface hover:border-accent/50 hover:bg-surface-2',
                  inCart > 0 && 'border-accent/60 bg-accent-soft',
                )}
              >
                <span className="line-clamp-2 text-sm leading-snug font-bold">{p.name}</span>
                <span className="mt-2 flex items-end justify-between gap-2">
                  <span className="num text-[15px] font-extrabold">{num(p.price)}</span>
                  {p.trackStock && <span className={cn('text-[12px]', p.stock <= 0 ? 'text-out' : p.stock <= 3 ? 'text-warn' : 'text-muted')}>{p.stock <= 0 ? 'нет' : `ост. ${p.stock}`}</span>}
                </span>
                {inCart > 0 && <span className="num absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-accent text-[12px] font-extrabold text-white">{inCart}</span>}
              </button>
            );
          })}
        </div>

        {sales.length > 0 && (
          <Card title="Последние продажи">
            <ul className="divide-y divide-border">
              {sales.slice(0, 15).map((s) => (
                <li key={s.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13px]">
                  <span className="num text-muted">{dayClock(s.at)}</span>
                  <span className="min-w-0 flex-1 truncate">
                    {s.items.map((i) => (i.qty > 1 ? `${i.name} × ${i.qty}` : i.name)).join(', ')}
                    {(s.pcName || s.guestName) && <span className="text-muted"> · {[s.pcName, s.guestName].filter(Boolean).join(', ')}</span>}
                  </span>
                  <span className="num font-bold">{sum(s.total)}</span>
                  {s.syncError && <span className="w-full text-out">Сайт не принял: {s.syncError}</span>}
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <div id="bar-check" className="scroll-mt-20 lg:sticky lg:top-[76px] lg:self-start">
        <Card title="Чек">
          <div className="space-y-4 p-4">
            {!lines.length ? (
              <div className="py-6 text-center text-sm text-muted">Нажмите на товар, чтобы добавить его в чек</div>
            ) : (
              <ul className="space-y-2">
                {lines.map(({ p, qty }) => (
                  <li key={p.id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{p.name}</span>
                      <span className="num text-[12px] text-muted">{num(p.price)} × {qty}</span>
                    </span>
                    <button type="button" aria-label={`Меньше: ${p.name}`} onClick={() => add(p, -1)} className="grid size-9 place-items-center rounded-[8px] border border-border text-lg font-bold hover:bg-surface-2">
                      −
                    </button>
                    <span className="num w-6 text-center text-sm font-bold">{qty}</span>
                    <button type="button" aria-label={`Больше: ${p.name}`} disabled={left(p) <= 0} onClick={() => add(p, 1)} className="grid size-9 place-items-center rounded-[8px] border border-border text-lg font-bold hover:bg-surface-2 disabled:opacity-40">
                      +
                    </button>
                    <span className="num w-20 text-right text-sm font-bold">{num(p.price * qty)}</span>
                  </li>
                ))}
              </ul>
            )}

            {lines.length > 0 && (
              <>
                <div className="flex items-baseline justify-between border-t border-border pt-3">
                  <span className="text-sm font-semibold text-muted">Итого</span>
                  <span className="num text-xl font-extrabold">{sum(total)}</span>
                </div>
                <Field label="На компьютер" hint={busyPcs.length ? 'Необязательно: в чеке будут ПК и гость, баланс — у гостя этой сессии' : undefined}>
                  <Select
                    value={pcId ?? ''}
                    onChange={(e) => {
                      setPcId(e.target.value ? Number(e.target.value) : null);
                      setGuest(null);
                      setGuestName('');
                    }}
                  >
                    <option value="">— без компьютера —</option>
                    {busyPcs.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                        {p.session?.guestName ? ` · ${p.session.guestName}` : ''}
                      </option>
                    ))}
                  </Select>
                </Field>
                {!session?.guestId && <GuestPicker name={guestName} onName={setGuestName} guest={guest} onGuest={setGuest} />}
                <PaymentPicker value={pay} onChange={setPay} amount={total} balance={money} />
                {guestId && money === 0 && <Note>На балансе гостя нет денег — бонус тратится только на время.</Note>}
                <Button variant="primary" size="lg" className="w-full" busy={busy} disabled={!payment || !data?.shift} onClick={() => void sell()}>
                  {data?.shift ? `Продать · ${sum(total)}` : 'Сначала откройте смену'}
                </Button>
                <button type="button" onClick={() => setCart(new Map())} className="w-full text-center text-[13px] font-semibold text-muted hover:text-foreground">
                  Очистить чек
                </button>
              </>
            )}
          </div>
        </Card>
      </div>

      {/* Телефон: чек — под списком товаров; плашка внизу ведёт к нему */}
      {lines.length > 0 && (
        <button
          type="button"
          onClick={() => document.getElementById('bar-check')?.scrollIntoView({ behavior: 'smooth' })}
          className="fixed inset-x-4 bottom-4 z-20 flex h-13 items-center justify-between rounded-[12px] bg-accent px-4 text-base font-bold text-white shadow-lg lg:hidden"
        >
          <span>Чек · {lines.reduce((n, l) => n + l.qty, 0)} шт</span>
          <span className="num">{sum(total)}</span>
        </button>
      )}
    </div>
  );
}
