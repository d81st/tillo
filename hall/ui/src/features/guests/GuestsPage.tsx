import { useCallback, useEffect, useState } from 'react';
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

export function GuestsPage({ goShift }: { goShift: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [list, setList] = useState<GuestView[] | null>(null);
  const [total, setTotal] = useState<number | null>(0);
  const [openId, setOpenId] = useState<number | 'new' | null>(null);

  const load = useCallback(
    () =>
      get<{ guests: GuestView[]; total: number | null }>(`/guests?q=${encodeURIComponent(q.trim())}`).then((r) => {
        setList(r.guests);
        setTotal(r.total);
      }),
    [q],
  );

  // Балансы меняются и без кассира (гость сел сам, время вышло) — список обновляется сам
  useEffect(() => {
    const first = setTimeout(() => void load().catch(toast.error), q ? 200 : 0);
    const timer = setInterval(() => void load().catch(() => {}), 5000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load, q, toast]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="max-w-sm flex-1 basis-56" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Найти: имя, логин или телефон" aria-label="Поиск гостя" autoComplete="off" />
        <Button variant="primary" onClick={() => setOpenId('new')}>
          Новый гость
        </Button>
        {total !== null && (
          <div className="ml-auto text-right leading-tight">
            <div className="text-[12px] text-muted">На балансах гостей</div>
            <div className="num text-base font-bold">{sum(total)}</div>
          </div>
        )}
      </div>

      <Card>
        {!list ? (
          <div className="p-6 text-sm text-muted">Загрузка…</div>
        ) : list.length === 0 ? (
          q ? (
            <Empty title="Никого не нашлось" text="Проверьте написание или заведите нового гостя." />
          ) : (
            <Empty title="Гостей с балансом пока нет" text="Заведите гостю аккаунт: он положит деньги на баланс и будет платить ими за время — у кассира или сам, по логину и ПИН на компьютере." />
          )
        ) : (
          <ul className="divide-y divide-border">
            {list.map((g) => (
              <li key={g.id}>
                <button type="button" onClick={() => setOpenId(g.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-surface-2">
                  <span className="min-w-0">
                    <span className={cn('block truncate text-sm font-bold', !g.active && 'text-faint line-through')}>{g.name}</span>
                    <span className="block truncate text-[12px] text-muted">
                      {[g.login ? `логин ${g.login}` : 'без логина', g.phone].filter(Boolean).join(' · ')}
                      {!g.active && ' · аккаунт закрыт'}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={cn('num block text-sm font-bold', g.balance > 0 ? 'text-in' : 'text-muted')}>{sum(g.balance)}</span>
                    {g.pcName && <span className="block text-[12px] font-semibold text-accent">играет · {g.pcName}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {openId === 'new' && (
        <NewGuestPanel
          onClose={() => setOpenId(null)}
          onDone={(g) => {
            setOpenId(g.id);
            void load();
          }}
        />
      )}
      {typeof openId === 'number' && <GuestPanel key={openId} id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} goShift={goShift} />}
    </div>
  );
}

/* ---------- Поля аккаунта ---------- */

function AccountFields({ name, setName, phone, setPhone, login, setLogin, pin, setPin, pinHint }: { name: string; setName: (v: string) => void; phone: string; setPhone: (v: string) => void; login: string; setLogin: (v: string) => void; pin: string; setPin: (v: string) => void; pinHint: string }) {
  return (
    <>
      <Field label="Имя">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Как зовут гостя" />
      </Field>
      <Field label="Телефон" hint="Необязательно. По нему сайт свяжет гостя с клиентом">
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} inputMode="tel" placeholder="+998 90 123 45 67" />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Логин">
          <Input value={login} onChange={(e) => setLogin(e.target.value.toLowerCase())} maxLength={20} autoCapitalize="none" autoComplete="off" placeholder="aziz07" />
        </Field>
        <Field label="ПИН">
          <Input value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} inputMode="numeric" autoComplete="off" className="num" placeholder="4–8 цифр" />
        </Field>
      </div>
      <div className="-mt-2 text-[13px] text-faint">{pinHint}</div>
    </>
  );
}

/** Кто привёл гостя: логин или телефон; бонусы за друга придут на его первое пополнение (если клуб включил программу) */
function ReferrerField({ value, onChange, current, paid }: { value: string; onChange: (v: string) => void; current?: string | null; paid?: boolean }) {
  if (paid) return <div className="text-[13px] text-muted">Пригласил: {current ?? '—'} — бонусы за друга уже выплачены.</div>;
  return (
    <Field label="Кто пригласил" hint={current ? `Сейчас: ${current}. Впишите другого, чтобы заменить` : 'Необязательно: логин или телефон того, кто привёл друга'}>
      <Input value={value} onChange={(e) => onChange(e.target.value)} maxLength={30} autoComplete="off" placeholder="логин или телефон" />
    </Field>
  );
}

const loginOk = (login: string) => login === '' || /^[a-z0-9_.-]{3,20}$/.test(login);
const pinOk = (pin: string) => pin === '' || /^\d{4,8}$/.test(pin);

function NewGuestPanel({ onClose, onDone }: { onClose: () => void; onDone: (g: GuestView) => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [login, setLogin] = useState('');
  const [pin, setPin] = useState('');
  const [referrer, setReferrer] = useState('');
  const ok = !!name.trim() && loginOk(login) && pinOk(pin) && (pin === '' || login !== '');

  const save = () =>
    run(async () => {
      const g = await post<GuestView>('/guests', { name, phone, login: login || null, pin, ...(referrer.trim() ? { referrer } : {}) });
      toast.ok(`Гость «${g.name}» заведён`);
      onDone(g);
    });

  return (
    <Panel
      title="Новый гость"
      subtitle="Аккаунт с балансом"
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={!ok} busy={busy} onClick={() => void save()}>
          Завести гостя
        </Button>
      }
    >
      <div className="space-y-4">
        <AccountFields name={name} setName={setName} phone={phone} setPhone={setPhone} login={login} setLogin={setLogin} pin={pin} setPin={setPin} pinHint="Логин и ПИН нужны, чтобы гость сам садился за компьютер. Можно задать позже — тогда время с баланса продаёт кассир." />
        <ReferrerField value={referrer} onChange={setReferrer} />
      </div>
    </Panel>
  );
}

/* ---------- Карточка гостя ---------- */

type View = 'main' | 'topup' | 'online' | 'payout' | 'edit';

function GuestPanel({ id, onClose, onChanged, goShift }: { id: number; onClose: () => void; onChanged: () => void; goShift: () => void }) {
  const { data } = useHall();
  const toast = useToast();
  const [card, setCard] = useState<GuestCard | null>(null);
  const [view, setView] = useState<View>('main');
  const hasShift = !!data?.shift;
  const rights = useRights();
  const [busyLend, setBusyLend] = useState(false);
  const lend = async () => {
    setBusyLend(true);
    try {
      await post(`/guests/${id}/credit`, {});
      toast.ok('Дано в долг: сумма на балансе, долг записан');
      await load();
      onChanged();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusyLend(false);
    }
  };
  // Онлайн-пополнение — когда касса подключена к сайту и у клуба включена онлайн-оплата
  const onlineOn = !!data?.cloud?.linked && !!data.cloud.online?.on;

  const load = useCallback(() => get<GuestCard>(`/guests/${id}`).then(setCard), [id]);
  useEffect(() => {
    void load().catch(toast.error);
    const t = setInterval(() => void load().catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [load, toast]);

  const done = () => {
    setView('main');
    void load();
    onChanged();
  };

  if (!card) {
    return (
      <Panel title="Гость" onClose={onClose}>
        <div className="text-sm text-muted">Загрузка…</div>
      </Panel>
    );
  }
  const g = card.guest;
  const title = { main: g.name, topup: `${g.name} · пополнение`, online: `${g.name} · онлайн-пополнение`, payout: `${g.name} · выдача остатка`, edit: `${g.name} · аккаунт` }[view];

  return (
    <Panel title={title} subtitle={[g.login ? `логин ${g.login}` : 'без логина', g.phone].filter(Boolean).join(' · ')} onClose={onClose}>
      <div className="space-y-4">
        {view === 'main' && (
          <>
            <div className={cn('rounded-[14px] border px-4 py-4 text-center', g.balance > 0 ? 'border-in/30 bg-in-soft' : 'border-border bg-surface-2')}>
              <div className="text-[13px] font-semibold text-muted">На балансе</div>
              <div className={cn('num mt-1 text-4xl leading-none font-bold', g.balance > 0 && 'text-in')}>{sum(g.balance)}</div>
              {g.bonus > 0 && (
                <div className="mt-2 text-[13px] text-muted">
                  из них бонус <span className="num font-semibold text-warn">{sum(g.bonus)}</span> — только на время
                </div>
              )}
              {card.session && (
                <div className="mt-2 text-[13px] font-semibold text-accent">
                  играет за {card.session.pcName}
                  {card.session.balance > 0 && <span className="font-medium text-muted"> · в игре {sum(card.session.balance)}</span>}
                </div>
              )}
            </div>
            {g.active && g.expired && (
              <Note tone="warn">
                Аккаунт не использовался дольше срока, указанного в правилах клуба, — гость не может войти сам. Деньги на балансе целы.{' '}
                <button
                  type="button"
                  className="font-bold underline"
                  onClick={() =>
                    void post(`/guests/${g.id}/renew`)
                      .then(() => {
                        toast.ok('Аккаунт продлён');
                        void load();
                        onChanged();
                      })
                      .catch(toast.error)
                  }
                >
                  Продлить
                </button>
              </Note>
            )}
            {card.referral && (card.referral.referrer || card.referral.invited > 0) && (
              <Note>
                {card.referral.referrer && <>Пригласил: {card.referral.referrer.name}. </>}
                {card.referral.invited > 0 && <>Привёл друзей: {card.referral.invited}, из них пополнили баланс — {card.referral.paidFriends}; бонусов получено {sum(card.referral.earned)}.</>}
              </Note>
            )}
            {g.debt > 0 && (
              <Note tone="warn">
                Долг клубу: {sum(g.debt)} (лимит {sum(g.creditLimit)}{g.creditSource === 'site' ? `, по уровню «${g.creditLevel}»` : ''}). Он погасится сам из денег на балансе после игры и при пополнении — бонус долг не гасит.
              </Note>
            )}
            {g.active && g.creditLimit > 0 && g.debt === 0 && <Note>Постоплата открыта: до {sum(g.creditLimit)} в долг{g.creditSource === 'site' ? ` — по уровню доверия «${g.creditLevel}» (сайт)` : ' — назначил администратор'}. Гость садится в долг сам — за вход берётся время на 4 часа, неиспользованное возвращается и гасит долг.</Note>}
            {card.discount && card.discount.percent > 0 && (
              <Note tone="in">
                Скидка гостя {card.discount.percent}%: потрачено {sum(card.discount.spent)}
                {card.discount.next ? `, до скидки ${card.discount.next.percent}% — ещё ${sum(card.discount.next.from - card.discount.spent)}` : ' — выше ступеней нет'}.
              </Note>
            )}
            {card.discount && card.discount.percent === 0 && card.discount.next && (
              <Note>
                Потрачено {sum(card.discount.spent)}; до скидки {card.discount.next.percent}% — ещё {sum(card.discount.next.from - card.discount.spent)}.
              </Note>
            )}
            {!g.active && <Note tone="warn">Аккаунт закрыт: пополнять и продавать время с баланса нельзя. Остаток можно выдать.</Note>}
            {g.active && !g.hasPin && <Note>ПИН не задан — гость не может сесть сам. Время с баланса ему продаёт кассир.</Note>}
            {!hasShift && (
              <Note tone="warn">
                Смена закрыта: пополнение и выдача идут через кассу.{' '}
                <button type="button" className="font-bold underline" onClick={goShift}>
                  Открыть смену
                </button>
              </Note>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="success" size="lg" className="col-span-2" disabled={!hasShift || !g.active} onClick={() => setView('topup')}>
                Пополнить баланс
              </Button>
              {onlineOn && (
                <Button variant="primary" className="col-span-2" disabled={!g.active} onClick={() => setView('online')}>
                  Онлайн: Click, Payme — QR для гостя
                </Button>
              )}
              {rights.credit && g.active && g.creditLimit - g.debt > 0 && (
                <Button className="col-span-2" disabled={busyLend} onClick={() => void lend()}>
                  Дать в долг — до {sum(g.creditLimit - g.debt)}
                </Button>
              )}
              {rights.payout && (
                <Button disabled={!hasShift || g.balance - g.bonus <= 0} onClick={() => setView('payout')}>
                  Выдать остаток
                </Button>
              )}
              <Button onClick={() => setView('edit')}>Аккаунт и ПИН</Button>
            </div>
            <div>
              <div className="mb-1 text-[13px] font-medium text-muted">Движение по балансу</div>
              {card.ops.length === 0 ? (
                <div className="rounded-[10px] border border-border px-3 py-4 text-center text-[13px] text-muted">Пока ничего не было</div>
              ) : (
                <ul className="divide-y divide-border rounded-[10px] border border-border">
                  {card.ops.map((o) => (
                    <li key={o.id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold">
                          {o.note === 'Погашение долга' ? 'Погашение долга' : o.note === 'В долг (постоплата)' ? 'В долг (постоплата)' : OP_LABEL[o.kind]}
                          {o.kind === 'topup' && o.bonus > 0 && <span className="ml-1.5 text-[12px] font-medium text-warn">в т. ч. бонус {num(o.bonus)}</span>}
                        </span>
                        <span className="block truncate text-[12px] text-muted">{[dayClock(o.at), o.note, o.operator].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className={cn('num block text-sm font-bold', o.amount > 0 ? 'text-in' : 'text-foreground')}>{signed(o.amount)}</span>
                        <span className="num block text-[12px] text-muted">{sum(o.balanceAfter)}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
        {view === 'topup' && <TopupForm guest={g} onDone={done} onCancel={() => setView('main')} />}
        {/* Оплачено — карточка обновляется, но экран «зачислено» остаётся, пока кассир не нажмёт «Готово» */}
        {view === 'online' && (
          <OnlineTopupForm
            guest={g}
            onDone={() => {
              void load();
              onChanged();
            }}
            onCancel={done}
          />
        )}
        {view === 'payout' && <PayoutForm guest={g} onDone={done} onCancel={() => setView('main')} />}
        {view === 'edit' && <EditForm guest={g} referral={card.referral} onDone={done} onCancel={() => setView('main')} />}
      </div>
    </Panel>
  );
}

const QUICK = [10_000, 20_000, 50_000, 100_000];

function TopupForm({ guest, onDone, onCancel }: { guest: GuestView; onDone: () => void; onCancel: () => void }) {
  const { refresh, data } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const [rules, setRules] = useState<GuestRules | null>(null);
  const [askLarge, setAskLarge] = useState(false);
  useEffect(() => {
    void get<GuestRules>('/guest-rules').then(setRules).catch(() => setRules(null));
  }, []);
  const value = toInt(amount);
  const tooLittle = !!rules && rules.minTopup > 0 && value > 0 && value < rules.minTopup;
  const tiers = data?.bonusTiers ?? [];
  const bonus = bonusOf(tiers, value);
  // Сколько не хватает до следующей ступени бонуса — подсказка кассиру, что сказать гостю
  const next = tiers.find((t) => t.from > value);

  const submit = (confirmed = false) =>
    run(async () => {
      try {
        await post(`/guests/${guest.id}/topup`, { payment: { [method]: value }, confirmed });
      } catch (e) {
        // Крупная сумма: касса просит подтвердить — защита от лишнего нуля
        if (e instanceof ApiError && e.code === 'CONFIRM_LARGE') {
          setAskLarge(true);
          return;
        }
        throw e;
      }
      setAskLarge(false);
      toast.ok(bonus > 0 ? `${guest.name}: пополнено на ${sum(value)} и бонус ${sum(bonus)}` : `${guest.name}: баланс пополнен на ${sum(value)}`);
      await refresh();
      onDone();
    });

  return (
    <>
      <Field label="Гость даёт">
        <MoneyInput value={amount} onChange={setAmount} placeholder="0" autoFocus />
      </Field>
      <div className="grid grid-cols-4 gap-2">
        {QUICK.map((a) => (
          <Chip key={a} active={value === a} onClick={() => setAmount(moneyInput(String(a)))}>
            {a / 1000}к
          </Chip>
        ))}
      </div>
      <Segmented
        value={method}
        onChange={setMethod}
        options={[
          { value: 'cash' as const, label: 'Наличные' },
          { value: 'card' as const, label: 'Карта' },
        ]}
      />
      <div className="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        <Line label="Сейчас на балансе" value={sum(guest.balance)} tone="muted" />
        {bonus > 0 && <Line label="Бонус за пополнение" value={`+${sum(bonus)}`} tone="warn" />}
        <Line label="Станет" value={sum(guest.balance + value + bonus)} strong />
      </div>
      {next && value > 0 && (
        <Note>
          Если пополнить от {sum(next.from)}, гость получит бонус {next.percent}% — подаренное время.
        </Note>
      )}
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onCancel}>
          Назад
        </Button>
        <Button className="flex-[2]" variant="success" disabled={value <= 0 || tooLittle} busy={busy} onClick={() => void submit()}>
          Пополнить
        </Button>
      </div>
      {tooLittle && rules && <div className="text-[13px] text-out">Минимальная сумма пополнения — {sum(rules.minTopup)}.</div>}
      {askLarge && (
        <Confirm
          title={`Принять ${sum(value)}?`}
          text="Это крупная сумма. Проверьте, что в сумме нет лишнего нуля и гость действительно дал столько."
          confirmLabel="Да, пополнить"
          busy={busy}
          onConfirm={() => void submit(true)}
          onCancel={() => setAskLarge(false)}
        />
      )}
    </>
  );
}

function PayoutForm({ guest, onDone, onCancel }: { guest: GuestView; onDone: () => void; onCancel: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  // Бонус — подаренное время: деньгами выдаётся только то, что гость положил сам
  const cashable = guest.balance - guest.bonus;
  const [amount, setAmount] = useState(moneyInput(String(cashable)));
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const value = toInt(amount);
  const ok = value > 0 && value <= cashable;

  const submit = () =>
    run(async () => {
      await post(`/guests/${guest.id}/payout`, { amount: value, method });
      toast.ok(`${guest.name}: выдано ${sum(value)}`);
      await refresh();
      onDone();
    });

  return (
    <>
      <Note>
        Гость забирает деньги с баланса. Сумма уйдёт из кассы смены и запишется как возврат.
        {guest.bonus > 0 && ` Бонус ${sum(guest.bonus)} деньгами не выдаётся — он останется на балансе.`}
      </Note>
      <Field label="Сколько выдать" error={value > cashable ? `Выдать можно до ${sum(cashable)}` : null}>
        <MoneyInput value={amount} onChange={setAmount} placeholder="0" />
      </Field>
      <Segmented
        value={method}
        onChange={setMethod}
        options={[
          { value: 'cash' as const, label: 'Наличными' },
          { value: 'card' as const, label: 'На карту' },
        ]}
      />
      <div className="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        <Line label="Останется на балансе" value={sum(Math.max(0, guest.balance - value))} strong />
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onCancel}>
          Назад
        </Button>
        <Button className="flex-[2]" variant="danger" disabled={!ok} busy={busy} onClick={() => void submit()}>
          Выдать
        </Button>
      </div>
    </>
  );
}

function EditForm({ guest, referral, onDone, onCancel }: { guest: GuestView; referral?: GuestCard['referral']; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [name, setName] = useState(guest.name);
  const [phone, setPhone] = useState(guest.phone);
  const [login, setLogin] = useState(guest.login ?? '');
  const [pin, setPin] = useState('');
  const [active, setActive] = useState(guest.active);
  const [referrer, setReferrer] = useState('');
  const { me } = useHall();
  const [limit, setLimit] = useState(guest.creditSource === 'manual' ? moneyInput(String(guest.creditLimit)) : '');
  const ok = !!name.trim() && loginOk(login) && pinOk(pin) && (pin === '' || login !== '');

  const save = (extra: Record<string, unknown> = {}) =>
    run(async () => {
      await put(`/guests/${guest.id}`, { name, phone, login: login || null, active, ...(pin ? { pin } : {}), ...(referrer.trim() ? { referrer } : {}), ...(me.role === 'admin' ? { creditLimit: toInt(limit) } : {}), ...extra });
      toast.ok('Сохранено');
      onDone();
    });

  return (
    <>
      <AccountFields
        name={name}
        setName={setName}
        phone={phone}
        setPhone={setPhone}
        login={login}
        setLogin={setLogin}
        pin={pin}
        setPin={setPin}
        pinHint={guest.hasPin ? 'ПИН задан. Впишите новый, чтобы сменить; пусто — оставить прежний.' : 'ПИН не задан: гость не может сесть сам. Впишите ПИН, чтобы разрешить.'}
      />
      {me.role === 'admin' && (
        <Field label="Лимит долга (постоплата)" hint={guest.creditSource === 'site' ? `Сейчас действует лимит уровня «${guest.creditLevel}» с сайта (${sum(guest.creditLimit)}). Впишите свой, чтобы заменить; пусто — вернуться к лимиту уровня` : 'Сколько клуб готов дать этому гостю в долг. Пусто — не даёт; лимит по уровню доверия приходит с сайта сам'}>
          <MoneyInput value={limit} onChange={setLimit} placeholder="0" />
        </Field>
      )}
      <ReferrerField value={referrer} onChange={setReferrer} current={referral?.referrer?.name} paid={!!referral?.referrer && referral.paid} />
      <label className="flex cursor-pointer items-center gap-3 rounded-[10px] border border-border bg-surface-2 px-3 py-2.5">
        <input type="checkbox" className="size-5 accent-[var(--accent)]" checked={active} onChange={(e) => setActive(e.target.checked)} />
        <span className="text-sm font-semibold">Аккаунт открыт</span>
      </label>
      {guest.hasPin && (
        <Button size="sm" variant="ghost" busy={busy} onClick={() => void save({ pin: null })}>
          Убрать ПИН — гость больше не садится сам
        </Button>
      )}
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onCancel}>
          Назад
        </Button>
        <Button className="flex-[2]" variant="primary" disabled={!ok} busy={busy} onClick={() => void save()}>
          Сохранить
        </Button>
      </div>
    </>
  );
}
