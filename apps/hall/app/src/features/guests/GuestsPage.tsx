import { createEffect, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from 'solid-js';
import { ApiError, get, post, put } from '../../shared/api';
import { bonusOf, dayClock, moneyInput, num, signed, sum, toInt } from '../../shared/format';
import { useHall, useRights } from '../../shared/hall';
import type { GuestCard, GuestOp, GuestRules, GuestView } from '../../shared/types';
import { OnlineTopupForm } from './OnlineTopupForm';
import { Button, Card, Chip, Confirm, cn, Empty, Field, Input, Line, MoneyInput, Note, Panel, Segmented, useAction, useToast } from '../../shared/ui';

/**
 * Гости с балансом: гость кладёт деньги на кассе и платит ими за время — у кассира или сам,
 * садясь за компьютер по логину и ПИН. Несыгранное возвращается на баланс.
 */

const OP_LABEL: Record<GuestOp['kind'], string> = {
  topup: 'Пополнение',
  payout: 'Выдан остаток',
  spend: 'Оплата времени',
  return: 'Возврат несыгранного',
  import: 'Баланс с сайта',
};

export function GuestsPage(props: { goShift: () => void }) {
  const toast = useToast();
  const [q, setQ] = createSignal('');
  const [list, setList] = createSignal<GuestView[] | null>(null);
  const [total, setTotal] = createSignal<number | null>(0);
  const [openId, setOpenId] = createSignal<number | 'new' | null>(null);

  const load = () =>
    get<{ guests: GuestView[]; total: number | null }>(`/guests?q=${encodeURIComponent(q().trim())}`).then((r) => {
      setList(r.guests);
      setTotal(r.total);
    });

  // Балансы меняются и без кассира (гость сел сам, время вышло) — список обновляется сам
  createEffect(
    on(q, (query) => {
      const first = setTimeout(() => void load().catch(toast.error), query ? 200 : 0);
      const timer = setInterval(() => void load().catch(() => {}), 5000);
      onCleanup(() => {
        clearTimeout(first);
        clearInterval(timer);
      });
    }),
  );

  const numericId = () => {
    const id = openId();
    return typeof id === 'number' ? id : undefined;
  };

  return (
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-2">
        <Input class="max-w-sm flex-1 basis-56" value={q()} onValue={setQ} placeholder="Найти: имя, логин или телефон" aria-label="Поиск гостя" autocomplete="off" />
        <Button variant="primary" onClick={() => setOpenId('new')}>
          Новый гость
        </Button>
        <Show when={total() !== null}>
          <div class="ml-auto text-right leading-tight">
            <div class="text-[12px] text-muted">На балансах гостей</div>
            <div class="num text-base font-bold">{sum(total() ?? 0)}</div>
          </div>
        </Show>
      </div>

      <Card>
        <Show when={list()} fallback={<div class="p-6 text-sm text-muted">Загрузка…</div>}>
          {(l) => (
            <Show
              when={l().length > 0}
              fallback={
                <Show when={q()} fallback={<Empty title="Гостей с балансом пока нет" text="Заведите гостю аккаунт: он положит деньги на баланс и будет платить ими за время — у кассира или сам, по логину и ПИН на компьютере." />}>
                  <Empty title="Никого не нашлось" text="Проверьте написание или заведите нового гостя." />
                </Show>
              }
            >
              <ul class="divide-y divide-border">
                <For each={l()}>
                  {(g) => (
                    <li>
                      <button type="button" onClick={() => setOpenId(g.id)} class="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-surface-2">
                        <span class="min-w-0">
                          <span class={cn('block truncate text-sm font-bold', !g.active && 'text-faint line-through')}>{g.name}</span>
                          <span class="block truncate text-[12px] text-muted">
                            {[g.login ? `логин ${g.login}` : 'без логина', g.phone].filter(Boolean).join(' · ')}
                            {!g.active && ' · аккаунт закрыт'}
                          </span>
                        </span>
                        <span class="shrink-0 text-right">
                          <span class={cn('num block text-sm font-bold', g.balance > 0 ? 'text-in' : 'text-muted')}>{sum(g.balance)}</span>
                          <Show when={g.pcName}>
                            <span class="block text-[12px] font-semibold text-accent">играет · {g.pcName}</span>
                          </Show>
                        </span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          )}
        </Show>
      </Card>

      <Show when={openId() === 'new'}>
        <NewGuestPanel
          onClose={() => setOpenId(null)}
          onDone={(g) => {
            setOpenId(g.id);
            void load();
          }}
        />
      </Show>
      <Show when={numericId()} keyed>
        {(id) => <GuestPanel id={id} onClose={() => setOpenId(null)} onChanged={() => void load()} goShift={props.goShift} />}
      </Show>
    </div>
  );
}

/* ---------- Поля аккаунта ---------- */

function AccountFields(props: { name: string; setName: (v: string) => void; phone: string; setPhone: (v: string) => void; login: string; setLogin: (v: string) => void; pin: string; setPin: (v: string) => void; pinHint: string }) {
  return (
    <>
      <Field label="Имя">
        <Input value={props.name} onValue={props.setName} maxLength={80} placeholder="Как зовут гостя" />
      </Field>
      <Field label="Телефон" hint="Необязательно. По нему сайт свяжет гостя с клиентом">
        <Input value={props.phone} onValue={props.setPhone} maxLength={30} inputMode="tel" placeholder="+998 90 123 45 67" />
      </Field>
      <div class="grid grid-cols-2 gap-2">
        <Field label="Логин">
          <Input value={props.login} onValue={(v) => props.setLogin(v.toLowerCase())} maxLength={20} autocapitalize="none" autocomplete="off" placeholder="aziz07" />
        </Field>
        <Field label="ПИН">
          <Input value={props.pin} onValue={(v) => props.setPin(v.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" autocomplete="off" class="num" placeholder="4–8 цифр" />
        </Field>
      </div>
      <div class="-mt-2 text-[13px] text-faint">{props.pinHint}</div>
    </>
  );
}

/** Кто привёл гостя: логин или телефон; бонусы за друга придут на его первое пополнение (если клуб включил программу) */
function ReferrerField(props: { value: string; onChange: (v: string) => void; current?: string | null; paid?: boolean }) {
  return (
    <Show
      when={!props.paid}
      fallback={<div class="text-[13px] text-muted">Пригласил: {props.current ?? '—'} — бонусы за друга уже выплачены.</div>}
    >
      <Field label="Кто пригласил" hint={props.current ? `Сейчас: ${props.current}. Впишите другого, чтобы заменить` : 'Необязательно: логин или телефон того, кто привёл друга'}>
        <Input value={props.value} onValue={props.onChange} maxLength={30} autocomplete="off" placeholder="логин или телефон" />
      </Field>
    </Show>
  );
}

const loginOk = (login: string) => login === '' || /^[a-z0-9_.-]{3,20}$/.test(login);
const pinOk = (pin: string) => pin === '' || /^\d{4,8}$/.test(pin);

function NewGuestPanel(props: { onClose: () => void; onDone: (g: GuestView) => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [name, setName] = createSignal('');
  const [phone, setPhone] = createSignal('');
  const [login, setLogin] = createSignal('');
  const [pin, setPin] = createSignal('');
  const [referrer, setReferrer] = createSignal('');
  const ok = () => !!name().trim() && loginOk(login()) && pinOk(pin()) && (pin() === '' || login() !== '');

  const save = () =>
    run(async () => {
      const g = await post<GuestView>('/guests', { name: name(), phone: phone(), login: login() || null, pin: pin(), ...(referrer().trim() ? { referrer: referrer() } : {}) });
      toast.ok(`Гость «${g.name}» заведён`);
      props.onDone(g);
    });

  return (
    <Panel
      title="Новый гость"
      subtitle="Аккаунт с балансом"
      onClose={props.onClose}
      footer={
        <Button variant="primary" size="lg" class="w-full" disabled={!ok()} busy={busy()} onClick={() => void save()}>
          Завести гостя
        </Button>
      }
    >
      <div class="space-y-4">
        <AccountFields
          name={name()}
          setName={setName}
          phone={phone()}
          setPhone={setPhone}
          login={login()}
          setLogin={setLogin}
          pin={pin()}
          setPin={setPin}
          pinHint="Логин и ПИН нужны, чтобы гость сам садился за компьютер. Можно задать позже — тогда время с баланса продаёт кассир."
        />
        <ReferrerField value={referrer()} onChange={setReferrer} />
      </div>
    </Panel>
  );
}

/* ---------- Карточка гостя ---------- */

type View = 'main' | 'topup' | 'online' | 'payout' | 'edit';

function GuestPanel(props: { id: number; onClose: () => void; onChanged: () => void; goShift: () => void }) {
  const { data } = useHall();
  const toast = useToast();
  const [card, setCard] = createSignal<GuestCard | null>(null);
  const [view, setView] = createSignal<View>('main');
  const hasShift = () => !!data()?.shift;
  const rights = useRights();
  const [busyLend, setBusyLend] = createSignal(false);
  // Онлайн-пополнение — когда касса подключена к сайту и у клуба включена онлайн-оплата
  const onlineOn = () => !!data()?.cloud?.linked && !!data()?.cloud?.online?.on;

  const load = () => get<GuestCard>(`/guests/${props.id}`).then(setCard);
  onMount(() => {
    void load().catch(toast.error);
    const t = setInterval(() => void load().catch(() => {}), 5000);
    onCleanup(() => clearInterval(t));
  });

  const lend = async () => {
    setBusyLend(true);
    try {
      await post(`/guests/${props.id}/credit`, {});
      toast.ok('Дано в долг: сумма на балансе, долг записан');
      await load();
      props.onChanged();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusyLend(false);
    }
  };

  const done = () => {
    setView('main');
    void load();
    props.onChanged();
  };

  return (
    <Show
      when={card()}
      fallback={
        <Panel title="Гость" onClose={props.onClose}>
          <div class="text-sm text-muted">Загрузка…</div>
        </Panel>
      }
    >
      {(c) => {
        const g = () => c().guest;
        const title = () => ({ main: g().name, topup: `${g().name} · пополнение`, online: `${g().name} · онлайн-пополнение`, payout: `${g().name} · выдача остатка`, edit: `${g().name} · аккаунт` })[view()];
        return (
          <Panel title={title()} subtitle={[g().login ? `логин ${g().login}` : 'без логина', g().phone].filter(Boolean).join(' · ')} onClose={props.onClose}>
            <div class="space-y-4">
              <Switch>
                <Match when={view() === 'main'}>
                  <div class={cn('rounded-[14px] border px-4 py-4 text-center', g().balance > 0 ? 'border-in/30 bg-in-soft' : 'border-border bg-surface-2')}>
                    <div class="text-[13px] font-semibold text-muted">На балансе</div>
                    <div class={cn('num mt-1 text-4xl leading-none font-bold', g().balance > 0 && 'text-in')}>{sum(g().balance)}</div>
                    <Show when={g().bonus > 0}>
                      <div class="mt-2 text-[13px] text-muted">
                        из них бонус <span class="num font-semibold text-warn">{sum(g().bonus)}</span> — только на время
                      </div>
                    </Show>
                    <Show when={c().session}>
                      {(s) => (
                        <div class="mt-2 text-[13px] font-semibold text-accent">
                          играет за {s().pcName}
                          <Show when={s().balance > 0}>
                            <span class="font-medium text-muted"> · в игре {sum(s().balance)}</span>
                          </Show>
                        </div>
                      )}
                    </Show>
                  </div>
                  <Show when={g().active && g().expired}>
                    <Note tone="warn">
                      Аккаунт не использовался дольше срока, указанного в правилах клуба, — гость не может войти сам. Деньги на балансе целы.{' '}
                      <button
                        type="button"
                        class="font-bold underline"
                        onClick={() =>
                          void post(`/guests/${g().id}/renew`)
                            .then(() => {
                              toast.ok('Аккаунт продлён');
                              void load();
                              props.onChanged();
                            })
                            .catch(toast.error)
                        }
                      >
                        Продлить
                      </button>
                    </Note>
                  </Show>
                  <Show when={c().referral && (c().referral!.referrer || c().referral!.invited > 0) ? c().referral : undefined}>
                    {(r) => (
                      <Note>
                        <Show when={r().referrer}>Пригласил: {r().referrer!.name}. </Show>
                        <Show when={r().invited > 0}>
                          Привёл друзей: {r().invited}, из них пополнили баланс — {r().paidFriends}; бонусов получено {sum(r().earned)}.
                        </Show>
                      </Note>
                    )}
                  </Show>
                  <Show when={g().debt > 0}>
                    <Note tone="warn">
                      Долг клубу: {sum(g().debt)} (лимит {sum(g().creditLimit)}
                      {g().creditSource === 'site' ? `, по уровню «${g().creditLevel}»` : ''}). Он погасится сам из денег на балансе после игры и при пополнении — бонус долг не гасит.
                    </Note>
                  </Show>
                  <Show when={g().active && g().creditLimit > 0 && g().debt === 0}>
                    <Note>
                      Постоплата открыта: до {sum(g().creditLimit)} в долг{g().creditSource === 'site' ? ` — по уровню доверия «${g().creditLevel}» (сайт)` : ' — назначил администратор'}. Гость садится в долг сам — за вход берётся время на 4 часа, неиспользованное возвращается и гасит долг.
                    </Note>
                  </Show>
                  <Show when={c().discount}>
                    {(d) => (
                      <Show
                        when={d().percent > 0}
                        fallback={
                          <Show when={d().next}>
                            {(n) => (
                              <Note>
                                Потрачено {sum(d().spent)}; до скидки {n().percent}% — ещё {sum(n().from - d().spent)}.
                              </Note>
                            )}
                          </Show>
                        }
                      >
                        <Note tone="in">
                          Скидка гостя {d().percent}%: потрачено {sum(d().spent)}
                          {d().next ? `, до скидки ${d().next!.percent}% — ещё ${sum(d().next!.from - d().spent)}` : ' — выше ступеней нет'}.
                        </Note>
                      </Show>
                    )}
                  </Show>
                  <Show when={!g().active}>
                    <Note tone="warn">Аккаунт закрыт: пополнять и продавать время с баланса нельзя. Остаток можно выдать.</Note>
                  </Show>
                  <Show when={g().active && !g().hasPin}>
                    <Note>ПИН не задан — гость не может сесть сам. Время с баланса ему продаёт кассир.</Note>
                  </Show>
                  <Show when={!hasShift()}>
                    <Note tone="warn">
                      Смена закрыта: пополнение и выдача идут через кассу.{' '}
                      <button type="button" class="font-bold underline" onClick={() => props.goShift()}>
                        Открыть смену
                      </button>
                    </Note>
                  </Show>
                  <div class="grid grid-cols-2 gap-2">
                    <Button variant="success" size="lg" class="col-span-2" disabled={!hasShift() || !g().active} onClick={() => setView('topup')}>
                      Пополнить баланс
                    </Button>
                    <Show when={onlineOn()}>
                      <Button variant="primary" class="col-span-2" disabled={!g().active} onClick={() => setView('online')}>
                        Онлайн: Click, Payme — QR для гостя
                      </Button>
                    </Show>
                    <Show when={rights().credit && g().active && g().creditLimit - g().debt > 0}>
                      <Button class="col-span-2" disabled={busyLend()} onClick={() => void lend()}>
                        Дать в долг — до {sum(g().creditLimit - g().debt)}
                      </Button>
                    </Show>
                    <Show when={rights().payout}>
                      <Button disabled={!hasShift() || g().balance - g().bonus - g().debt <= 0} onClick={() => setView('payout')}>
                        Выдать остаток
                      </Button>
                    </Show>
                    <Button onClick={() => setView('edit')}>Аккаунт и ПИН</Button>
                  </div>
                  <div>
                    <div class="mb-1 text-[13px] font-medium text-muted">Движение по балансу</div>
                    <Show when={c().ops.length > 0} fallback={<div class="rounded-[10px] border border-border px-3 py-4 text-center text-[13px] text-muted">Пока ничего не было</div>}>
                      <ul class="divide-y divide-border rounded-[10px] border border-border">
                        <For each={c().ops}>
                          {(o) => (
                            <li class="flex items-center justify-between gap-3 px-3 py-2">
                              <span class="min-w-0">
                                <span class="block text-sm font-semibold">
                                  {o.note === 'Погашение долга' ? 'Погашение долга' : o.note === 'В долг (постоплата)' ? 'В долг (постоплата)' : OP_LABEL[o.kind]}
                                  <Show when={o.kind === 'topup' && o.bonus > 0}>
                                    <span class="ml-1.5 text-[12px] font-medium text-warn">в т. ч. бонус {num(o.bonus)}</span>
                                  </Show>
                                  <Show when={o.kind === 'payout' && o.bonus < 0}>
                                    <span class="ml-1.5 text-[12px] font-medium text-warn">в т. ч. сгорел бонус {num(-o.bonus)}</span>
                                  </Show>
                                </span>
                                <span class="block truncate text-[12px] text-muted">{[dayClock(o.at), o.note, o.operator].filter(Boolean).join(' · ')}</span>
                              </span>
                              <span class="shrink-0 text-right">
                                <span class={cn('num block text-sm font-bold', o.amount > 0 ? 'text-in' : 'text-foreground')}>{signed(o.amount)}</span>
                                <span class="num block text-[12px] text-muted">{sum(o.balanceAfter)}</span>
                              </span>
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  </div>
                </Match>
                <Match when={view() === 'topup'}>
                  <TopupForm guest={g()} onDone={done} onCancel={() => setView('main')} />
                </Match>
                {/* Оплачено — карточка обновляется, но экран «зачислено» остаётся, пока кассир не нажмёт «Готово» */}
                <Match when={view() === 'online'}>
                  <OnlineTopupForm
                    guest={g()}
                    onDone={() => {
                      void load();
                      props.onChanged();
                    }}
                    onCancel={done}
                  />
                </Match>
                <Match when={view() === 'payout'}>
                  <PayoutForm guest={g()} onDone={done} onCancel={() => setView('main')} />
                </Match>
                <Match when={view() === 'edit'}>
                  <EditForm guest={g()} referral={c().referral} onDone={done} onCancel={() => setView('main')} />
                </Match>
              </Switch>
            </div>
          </Panel>
        );
      }}
    </Show>
  );
}

const QUICK = [10_000, 20_000, 50_000, 100_000];

function TopupForm(props: { guest: GuestView; onDone: () => void; onCancel: () => void }) {
  const { refresh, data } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [amount, setAmount] = createSignal('');
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const [rules, setRules] = createSignal<GuestRules | null>(null);
  const [askLarge, setAskLarge] = createSignal(false);
  onMount(() => void get<GuestRules>('/guest-rules').then(setRules).catch(() => setRules(null)));
  const value = () => toInt(amount());
  const tooLittle = () => {
    const r = rules();
    return !!r && r.minTopup > 0 && value() > 0 && value() < r.minTopup;
  };
  const tiers = () => data()?.bonusTiers ?? [];
  const bonus = () => bonusOf(tiers(), value());
  // Сколько не хватает до следующей ступени бонуса — подсказка кассиру, что сказать гостю
  const next = () => tiers().find((t) => t.from > value());

  const submit = (confirmed = false) =>
    run(async () => {
      const v = value();
      const b = bonus();
      try {
        await post(`/guests/${props.guest.id}/topup`, { payment: { [method()]: v }, confirmed });
      } catch (e) {
        // Крупная сумма: касса просит подтвердить — защита от лишнего нуля
        if (e instanceof ApiError && e.code === 'CONFIRM_LARGE') {
          setAskLarge(true);
          return;
        }
        throw e;
      }
      setAskLarge(false);
      toast.ok(b > 0 ? `${props.guest.name}: пополнено на ${sum(v)} и бонус ${sum(b)}` : `${props.guest.name}: баланс пополнен на ${sum(v)}`);
      await refresh();
      props.onDone();
    });

  return (
    <>
      <Field label="Гость даёт">
        <MoneyInput value={amount()} onChange={setAmount} placeholder="0" autofocus />
      </Field>
      <div class="grid grid-cols-4 gap-2">
        <For each={QUICK}>
          {(a) => (
            <Chip active={value() === a} onClick={() => setAmount(moneyInput(String(a)))}>
              {a / 1000}к
            </Chip>
          )}
        </For>
      </div>
      <Segmented
        value={method()}
        onChange={setMethod}
        options={[
          { value: 'cash' as const, label: 'Наличные' },
          { value: 'card' as const, label: 'Карта' },
        ]}
      />
      <div class="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        <Line label="Сейчас на балансе" value={sum(props.guest.balance)} tone="muted" />
        <Show when={bonus() > 0}>
          <Line label="Бонус за пополнение" value={`+${sum(bonus())}`} tone="warn" />
        </Show>
        <Line label="Станет" value={sum(props.guest.balance + value() + bonus())} strong />
      </div>
      <Show when={value() > 0 && next()}>
        {(n) => (
          <Note>
            Если пополнить от {sum(n().from)}, гость получит бонус {n().percent}% — подаренное время.
          </Note>
        )}
      </Show>
      <div class="flex gap-2">
        <Button class="flex-1" onClick={props.onCancel}>
          Назад
        </Button>
        <Button class="flex-[2]" variant="success" disabled={value() <= 0 || tooLittle()} busy={busy()} onClick={() => void submit()}>
          Пополнить
        </Button>
      </div>
      <Show when={tooLittle() && rules()}>{(r) => <div class="text-[13px] text-out">Минимальная сумма пополнения — {sum(r().minTopup)}.</div>}</Show>
      <Show when={askLarge()}>
        <Confirm
          title={`Принять ${sum(value())}?`}
          text="Это крупная сумма. Проверьте, что в сумме нет лишнего нуля и гость действительно дал столько."
          confirmLabel="Да, пополнить"
          busy={busy()}
          onConfirm={() => void submit(true)}
          onCancel={() => setAskLarge(false)}
        />
      </Show>
    </>
  );
}

function PayoutForm(props: { guest: GuestView; onDone: () => void; onCancel: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  // Бонус — подаренное время: деньгами выдаётся только то, что гость положил сам
  const cashable = () => Math.max(0, props.guest.balance - props.guest.bonus - props.guest.debt);
  // Та же доля, что посчитает касса (burnedBonus): забирает всё — сгорает весь бонус
  const burned = () => (cashable() > 0 ? Math.min(props.guest.bonus, Math.ceil((props.guest.bonus * Math.min(value(), cashable())) / cashable())) : 0);
  const [amount, setAmount] = createSignal(moneyInput(String(cashable())));
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const value = () => toInt(amount());
  const ok = () => value() > 0 && value() <= cashable();

  const submit = () =>
    run(async () => {
      const v = value();
      await post(`/guests/${props.guest.id}/payout`, { amount: v, method: method() });
      toast.ok(`${props.guest.name}: выдано ${sum(v)}`);
      await refresh();
      props.onDone();
    });

  return (
    <>
      <Note>
        Гость забирает деньги с баланса. Сумма уйдёт из кассы смены и запишется как возврат.
        {props.guest.bonus > 0 && ` Бонус деньгами не выдаётся и сгорает в той же доле: забрал всё — сгорел весь.`}
      </Note>
      <Field label="Сколько выдать" error={value() > cashable() ? `Выдать можно до ${sum(cashable())}` : null}>
        <MoneyInput value={amount()} onChange={setAmount} placeholder="0" />
      </Field>
      <Segmented
        value={method()}
        onChange={setMethod}
        options={[
          { value: 'cash' as const, label: 'Наличными' },
          { value: 'card' as const, label: 'На карту' },
        ]}
      />
      <div class="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        <Show when={burned() > 0}>
          <Line label="Сгорит бонуса" value={sum(burned())} tone="muted" />
        </Show>
        <Line label="Останется на балансе" value={sum(Math.max(0, props.guest.balance - value() - burned()))} strong />
      </div>
      <div class="flex gap-2">
        <Button class="flex-1" onClick={props.onCancel}>
          Назад
        </Button>
        <Button class="flex-[2]" variant="danger" disabled={!ok()} busy={busy()} onClick={() => void submit()}>
          Выдать
        </Button>
      </div>
    </>
  );
}

function EditForm(props: { guest: GuestView; referral?: GuestCard['referral']; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const { me } = useHall();
  // Начальные значения формы берутся один раз — карточка обновляется каждые 5 секунд и не должна стирать правку
  const start = props.guest;
  const [name, setName] = createSignal(start.name);
  const [phone, setPhone] = createSignal(start.phone);
  const [login, setLogin] = createSignal(start.login ?? '');
  const [pin, setPin] = createSignal('');
  const [active, setActive] = createSignal(start.active);
  const [referrer, setReferrer] = createSignal('');
  const [limit, setLimit] = createSignal(start.creditSource === 'manual' ? moneyInput(String(start.creditLimit)) : '');
  const ok = () => !!name().trim() && loginOk(login()) && pinOk(pin()) && (pin() === '' || login() !== '');

  const save = (extra: Record<string, unknown> = {}) =>
    run(async () => {
      await put(`/guests/${props.guest.id}`, {
        name: name(),
        phone: phone(),
        login: login() || null,
        active: active(),
        ...(pin() ? { pin: pin() } : {}),
        ...(referrer().trim() ? { referrer: referrer() } : {}),
        ...(me.role === 'admin' ? { creditLimit: toInt(limit()) } : {}),
        ...extra,
      });
      toast.ok('Сохранено');
      props.onDone();
    });

  return (
    <>
      <AccountFields
        name={name()}
        setName={setName}
        phone={phone()}
        setPhone={setPhone}
        login={login()}
        setLogin={setLogin}
        pin={pin()}
        setPin={setPin}
        pinHint={props.guest.hasPin ? 'ПИН задан. Впишите новый, чтобы сменить; пусто — оставить прежний.' : 'ПИН не задан: гость не может сесть сам. Впишите ПИН, чтобы разрешить.'}
      />
      <Show when={me.role === 'admin'}>
        <Field
          label="Лимит долга (постоплата)"
          hint={
            props.guest.creditSource === 'site'
              ? `Сейчас действует лимит уровня «${props.guest.creditLevel}» с сайта (${sum(props.guest.creditLimit)}). Впишите свой, чтобы заменить; пусто — вернуться к лимиту уровня`
              : 'Сколько клуб готов дать этому гостю в долг. Пусто — не даёт; лимит по уровню доверия приходит с сайта сам'
          }
        >
          <MoneyInput value={limit()} onChange={setLimit} placeholder="0" />
        </Field>
      </Show>
      <ReferrerField value={referrer()} onChange={setReferrer} current={props.referral?.referrer?.name} paid={!!props.referral?.referrer && props.referral.paid} />
      <label class="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
        <input type="checkbox" class="size-5 accent-[var(--accent)]" checked={active()} onChange={(e) => setActive(e.currentTarget.checked)} />
        <span class="text-sm font-semibold">Аккаунт открыт</span>
      </label>
      <Show when={props.guest.hasPin}>
        <Button size="sm" variant="ghost" busy={busy()} onClick={() => void save({ pin: null })}>
          Убрать ПИН — гость больше не садится сам
        </Button>
      </Show>
      <div class="flex gap-2">
        <Button class="flex-1" onClick={props.onCancel}>
          Назад
        </Button>
        <Button class="flex-[2]" variant="primary" disabled={!ok()} busy={busy()} onClick={() => void save()}>
          Сохранить
        </Button>
      </div>
    </>
  );
}
