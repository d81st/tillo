import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { get, post } from '../../shared/api';
import { dayClock, num, sum } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { BarProduct, BarSale, GuestCard, GuestView } from '../../shared/types';
import { Button, Card, Chip, cn, Empty, Field, Note, Select, useAction, useToast } from '../../shared/ui';
import { GuestPicker } from '../guests/GuestPicker';
import { PAY_DEFAULT, paymentOf, PaymentPicker, type PayState } from '../hall/PaymentPicker';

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
  const [products, setProducts] = createSignal<BarProduct[] | null>(null);
  const [sales, setSales] = createSignal<BarSale[]>([]);
  const [category, setCategory] = createSignal('');
  const [cart, setCart] = createSignal<Cart>(new Map());
  const [pcId, setPcId] = createSignal<number | null>(null);
  const [guestName, setGuestName] = createSignal('');
  const [guest, setGuest] = createSignal<GuestView | null>(null);
  const [pay, setPay] = createSignal<PayState>(PAY_DEFAULT);
  const [money, setMoney] = createSignal(0);

  const load = async () => {
    const r = await get<{ products: BarProduct[]; sales: BarSale[] }>('/bar');
    setProducts(r.products);
    setSales(r.sales);
  };
  void load().catch(() => setProducts([]));
  // Каталог мог обновиться с сайта — раз в полминуты
  const timer = setInterval(() => void load().catch(() => {}), 30_000);
  onCleanup(() => clearInterval(timer));

  const busyPcs = () => (data()?.pcs ?? []).filter((p) => p.session && (p.session.status === 'active' || p.session.status === 'paused'));
  const session = () => busyPcs().find((p) => p.id === pcId())?.session ?? null;
  const guestId = () => guest()?.id ?? session()?.guestId ?? null;

  // С баланса — только деньги: бонус тратится на время
  createEffect(
    on([guestId, () => sales().length], ([id]) => {
      if (!id) return setMoney(0);
      let live = true;
      get<GuestCard>(`/guests/${id}`)
        .then((c) => live && setMoney(Math.max(0, c.guest.balance - c.guest.bonus)))
        .catch(() => {});
      onCleanup(() => (live = false));
    }),
  );

  const list = () => products() ?? [];
  const categories = createMemo(() => [...new Set(list().map((p) => p.category).filter(Boolean))]);
  // Закончившиеся — в конце: кассир ищет то, что можно продать
  const shown = createMemo(() =>
    (category() ? list().filter((p) => p.category === category()) : list())
      .slice()
      .sort((a, b) => Number(a.trackStock && a.stock <= 0) - Number(b.trackStock && b.stock <= 0)),
  );
  const lines = createMemo(() => {
    const byId = new Map(list().map((p) => [p.id, p]));
    return [...cart().entries()].map(([id, qty]) => ({ p: byId.get(id), qty })).filter((l): l is { p: BarProduct; qty: number } => !!l.p);
  });
  const total = () => lines().reduce((s, l) => s + l.p.price * l.qty, 0);
  const payment = () => paymentOf(pay(), total(), money());
  const left = (p: BarProduct) => (p.trackStock ? p.stock - (cart().get(p.id) ?? 0) : Infinity);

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
      const pm = payment();
      if (!pm) return;
      const s = session();
      const g = guest();
      const sale = await post<BarSale>('/bar/sales', {
        items: lines().map((l) => ({ productId: l.p.id, qty: l.qty })),
        payment: pm,
        ...(s ? { sessionId: s.id } : {}),
        ...(g ? { guestId: g.id } : {}),
      });
      toast.ok(`Продано на ${sum(sale.total)}`);
      setCart(new Map());
      setPay(PAY_DEFAULT);
      setGuest(null);
      setGuestName('');
      setPcId(null);
      await Promise.all([load(), refresh()]);
    });

  return (
    <Show when={products() !== null} fallback={<div class="py-16 text-center text-sm text-muted">Загрузка…</div>}>
      <Show
        when={list().length > 0}
        fallback={
          <Card>
            <Empty
              title="Товаров бара пока нет"
              text={
                data()?.cloud?.linked
                  ? 'Товары, цены и остатки заводятся на сайте Tillo в разделе «Склад» и приходят в кассу сами при обмене с сайтом.'
                  : 'Товары приходят с сайта Tillo. Подключите кассу к сайту: Настройки → «Сайт Tillo».'
              }
            />
          </Card>
        }
      >
        <div class={cn('grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]', lines().length > 0 && 'pb-20 lg:pb-0')}>
          <div class="min-w-0 space-y-3">
            <Show when={categories().length > 1}>
              <div class="flex gap-1.5 overflow-x-auto pb-1">
                <Chip active={!category()} onClick={() => setCategory('')}>
                  Все
                </Chip>
                <For each={categories()}>
                  {(c) => (
                    <Chip active={category() === c} onClick={() => setCategory(c)}>
                      {c}
                    </Chip>
                  )}
                </For>
              </div>
            </Show>
            <div class="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
              <For each={shown()}>
                {(p) => {
                  const out = () => left(p) <= 0;
                  const inCart = () => cart().get(p.id) ?? 0;
                  return (
                    <button
                      type="button"
                      disabled={out()}
                      onClick={() => add(p, 1)}
                      class={cn(
                        'relative flex min-h-[88px] flex-col justify-between rounded-[12px] border p-3 text-left transition',
                        out() ? 'cursor-not-allowed border-border opacity-45' : 'border-border bg-surface hover:border-accent/50 hover:bg-surface-2',
                        inCart() > 0 && 'border-accent/60 bg-accent-soft',
                      )}
                    >
                      <span class="line-clamp-2 text-sm leading-snug font-bold">{p.name}</span>
                      <span class="mt-2 flex items-end justify-between gap-2">
                        <span class="num text-[15px] font-extrabold">{num(p.price)}</span>
                        <Show when={p.trackStock}>
                          <span class={cn('text-[12px]', p.stock <= 0 ? 'text-out' : p.stock <= 3 ? 'text-warn' : 'text-muted')}>{p.stock <= 0 ? 'нет' : `ост. ${p.stock}`}</span>
                        </Show>
                      </span>
                      <Show when={inCart() > 0}>
                        <span class="num absolute top-2 right-2 grid size-6 place-items-center rounded-full bg-accent text-[12px] font-extrabold text-white">{inCart()}</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>

            <Show when={sales().length > 0}>
              <Card title="Последние продажи">
                <ul class="divide-y divide-border">
                  <For each={sales().slice(0, 15)}>
                    {(s) => (
                      <li class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13px]">
                        <span class="num text-muted">{dayClock(s.at)}</span>
                        <span class="min-w-0 flex-1 truncate">
                          {s.items.map((i) => (i.qty > 1 ? `${i.name} × ${i.qty}` : i.name)).join(', ')}
                          <Show when={s.pcName || s.guestName}>
                            <span class="text-muted"> · {[s.pcName, s.guestName].filter(Boolean).join(', ')}</span>
                          </Show>
                        </span>
                        <span class="num font-bold">{sum(s.total)}</span>
                        <Show when={s.syncError}>
                          <span class="w-full text-out">Сайт не принял: {s.syncError}</span>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </Card>
            </Show>
          </div>

          <div id="bar-check" class="scroll-mt-20 lg:sticky lg:top-[76px] lg:self-start">
            <Card title="Чек">
              <div class="space-y-4 p-4">
                <Show when={lines().length > 0} fallback={<div class="py-6 text-center text-sm text-muted">Нажмите на товар, чтобы добавить его в чек</div>}>
                  <ul class="space-y-2">
                    <For each={lines()}>
                      {(l) => (
                        <li class="flex items-center gap-2">
                          <span class="min-w-0 flex-1">
                            <span class="block truncate text-sm font-semibold">{l.p.name}</span>
                            <span class="num text-[12px] text-muted">
                              {num(l.p.price)} × {l.qty}
                            </span>
                          </span>
                          <button type="button" aria-label={`Меньше: ${l.p.name}`} onClick={() => add(l.p, -1)} class="grid size-9 place-items-center rounded-[8px] border border-border text-lg font-bold hover:bg-surface-2">
                            −
                          </button>
                          <span class="num w-6 text-center text-sm font-bold">{l.qty}</span>
                          <button type="button" aria-label={`Больше: ${l.p.name}`} disabled={left(l.p) <= 0} onClick={() => add(l.p, 1)} class="grid size-9 place-items-center rounded-[8px] border border-border text-lg font-bold hover:bg-surface-2 disabled:opacity-40">
                            +
                          </button>
                          <span class="num w-20 text-right text-sm font-bold">{num(l.p.price * l.qty)}</span>
                        </li>
                      )}
                    </For>
                  </ul>

                  <div class="flex items-baseline justify-between border-t border-border pt-3">
                    <span class="text-sm font-semibold text-muted">Итого</span>
                    <span class="num text-xl font-extrabold">{sum(total())}</span>
                  </div>
                  <Field label="На компьютер" hint={busyPcs().length ? 'Необязательно: в чеке будут ПК и гость, баланс — у гостя этой сессии' : undefined}>
                    <Select
                      value={pcId() ?? ''}
                      onValue={(v) => {
                        setPcId(v ? Number(v) : null);
                        setGuest(null);
                        setGuestName('');
                      }}
                    >
                      <option value="">— без компьютера —</option>
                      <For each={busyPcs()}>
                        {(p) => (
                          <option value={p.id}>
                            {p.name}
                            {p.session?.guestName ? ` · ${p.session.guestName}` : ''}
                          </option>
                        )}
                      </For>
                    </Select>
                  </Field>
                  <Show when={!session()?.guestId}>
                    <GuestPicker name={guestName()} onName={setGuestName} guest={guest()} onGuest={setGuest} />
                  </Show>
                  <PaymentPicker value={pay()} onChange={setPay} amount={total()} balance={money()} />
                  <Show when={guestId() && money() === 0}>
                    <Note>На балансе гостя нет денег — бонус тратится только на время.</Note>
                  </Show>
                  <Button variant="primary" size="lg" class="w-full" busy={busy()} disabled={!payment() || !data()?.shift} onClick={() => void sell()}>
                    {data()?.shift ? `Продать · ${sum(total())}` : 'Сначала откройте смену'}
                  </Button>
                  <button type="button" onClick={() => setCart(new Map())} class="w-full text-center text-[13px] font-semibold text-muted hover:text-foreground">
                    Очистить чек
                  </button>
                </Show>
              </div>
            </Card>
          </div>

          {/* Телефон: чек — под списком товаров; плашка внизу ведёт к нему */}
          <Show when={lines().length > 0}>
            <button
              type="button"
              onClick={() => document.getElementById('bar-check')?.scrollIntoView({ behavior: 'smooth' })}
              class="fixed inset-x-4 bottom-4 z-20 flex h-13 items-center justify-between rounded-[12px] bg-accent px-4 text-base font-bold text-white shadow-lg lg:hidden"
            >
              <span>Чек · {lines().reduce((n, l) => n + l.qty, 0)} шт</span>
              <span class="num">{sum(total())}</span>
            </button>
          </Show>
        </div>
      </Show>
    </Show>
  );
}
