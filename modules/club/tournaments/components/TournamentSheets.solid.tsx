/** @jsxImportSource solid-js */
import { createSignal, Index, Show } from 'solid-js';
import { formatUZS, todayISO } from '@/shared/format';
import { intRange, money, required, time as timeRule } from '@/shared/validate';
import { useAuth } from '@/solid/shared/auth';
import { Chips, Field, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Switch, formRow, useAction, useFormError } from '@/solid/shared/ui';
import DatePicker from '@/solid/shared/DatePicker.solid';
import TimePicker from '@/solid/shared/TimePicker.solid';
import { Input, Textarea } from '@/solid/components/ui/parts.solid';
import CustomerPicker from '@/core/customers/components/CustomerPicker.solid';
import { emptyCustomer, type CustomerValue } from '@/core/customers/customers.value';
import PaymentPicker from '@/core/payments/components/PaymentPicker.solid';
import { buildSettlement, choiceError, initialChoice, type PaymentChoice } from '@/core/payments/payments.choice';
import { PLACE_MEDAL, localParts } from '../tournaments.model';
import type { Team, TournamentDetail } from '../tournaments.types';
import { rpc } from '@/shared/rpc';

type Done = (t: TournamentDetail) => void;

/** Новый турнир или изменение: игра, формат, взнос, призы, дата. Формат и взнос — только до старта сетки */
export function TournamentSheet(props: { t: TournamentDetail | null; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const t = props.t;
  const start = t ? localParts(t.startsAt) : { date: todayISO(), time: '19:00' };
  const [name, setName] = createSignal(t?.name ?? '');
  const [game, setGame] = createSignal(t?.game ?? '');
  const [teamSize, setTeamSize] = createSignal(t?.teamSize ?? 1);
  const [limited, setLimited] = createSignal(t ? t.maxTeams !== null : true);
  const [maxTeams, setMaxTeams] = createSignal(String(t?.maxTeams ?? 16));
  const [fee, setFee] = createSignal<number | null>(t?.entryFee ?? 0);
  const [fund, setFund] = createSignal<number | null>(t?.prizeFund ?? 0);
  const [prizes, setPrizes] = createSignal(t?.prizes ?? '');
  const [rules, setRules] = createSignal(t?.rules ?? '');
  const [date, setDate] = createSignal(start.date);
  const [time, setTime] = createSignal(start.time);
  const locked = !!t && t.status !== 'registration';
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название')],
    ['maxTeams', limited() && intRange(maxTeams(), 2, 128, 'Участников — от 2 до 128')],
    ['entryFee', money(fee(), 'Укажите взнос (0 — бесплатно)', 0)],
    ['prizeFund', money(fund(), 'Укажите призовой фонд (0 — без денег)', 0)],
    ['startsAt', timeRule(time(), 'Укажите время начала')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name().trim(),
      game: game().trim(),
      teamSize: teamSize(),
      maxTeams: limited() ? Number(maxTeams()) : null,
      entryFee: fee() ?? 0,
      prizeFund: fund() ?? 0,
      prizes: prizes().trim(),
      rules: rules().trim(),
      startsAt: new Date(`${date()}T${time()}:00`).toISOString(),
    };
    const r = await run(() => rpc.club.tournaments.save({ ...body, id: t?.id }), { success: t ? 'Турнир сохранён' : 'Турнир создан — записывайте участников', onError: form.handle });
    if (r) props.onDone(r);
  }
  return (
    <Sheet title={t ? t.name : 'Новый турнир'} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={t ? 'Сохранить' : 'Создать'} onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={80} placeholder="Кубок клуба по FIFA" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Игра">
        <Input type="text" value={game()} maxLength={40} placeholder="FIFA 25, Dota 2, CS2, Tekken 8…" onInput={(e) => setGame(e.currentTarget.value)} />
      </Field>
      <Field label="Формат" hint={locked ? 'Сетка построена — формат не меняется' : undefined}>
        <Show
          when={!locked}
          fallback={<div class="text-[15px]">{teamSize() === 1 ? '1×1 — каждый сам за себя' : `Команды ${teamSize()}×${teamSize()}`}</div>}
        >
          <Chips
            value={teamSize()}
            onChange={setTeamSize}
            options={[
              { value: 1, label: '1×1' },
              { value: 2, label: '2×2' },
              { value: 3, label: '3×3' },
              { value: 5, label: '5×5' },
            ]}
          />
        </Show>
      </Field>
      <Show when={!locked}>
        <Switch checked={limited()} onChange={setLimited} label="Ограничить число участников" description="Когда места кончатся, запись закроется сама" />
      </Show>
      <Show when={!locked && limited()}>
        <Field label={teamSize() === 1 ? 'Игроков, не больше' : 'Команд, не больше'} error={form.of('maxTeams')}>
          <NumberStepper value={maxTeams()} onChange={setMaxTeams} min={2} max={128} step={2} label="Участников, не больше" />
        </Field>
      </Show>
      <div class={formRow}>
        <Field label="Дата">
          <DatePicker value={date()} onChange={setDate} ariaLabel="Дата турнира" />
        </Field>
        <Field label="Начало *" error={form.of('startsAt')}>
          <TimePicker value={time()} onChange={setTime} ariaLabel="Время начала" />
        </Field>
      </div>
      <div class={formRow}>
        <Field label={teamSize() === 1 ? 'Взнос с игрока' : 'Взнос с команды'} error={form.of('entryFee')} hint={locked ? 'Не меняется после старта' : '0 — бесплатно'}>
          <Show when={!locked} fallback={<div class="text-[15px] tabular-nums">{formatUZS(fee() ?? 0)}</div>}>
            <MoneyInput value={fee()} onChange={setFee} />
          </Show>
        </Field>
        <Field label="Призовой фонд" error={form.of('prizeFund')}>
          <MoneyInput value={fund()} onChange={setFund} />
        </Field>
      </div>
      <Field label="Призы">
        <Input type="text" value={prizes()} maxLength={300} placeholder="1 место — 500 000, 2 место — 200 000, 3 место — 3 часа игры" onInput={(e) => setPrizes(e.currentTarget.value)} />
      </Field>
      <Field label="Правила">
        <Textarea value={rules()} maxLength={1000} rows={3} placeholder="Матчи до двух побед, финал — до трёх. Опоздание больше 10 минут — техническое поражение." onInput={(e) => setRules(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

/** Записать участника или изменить: название, капитан, игроки; взнос — сразу, если кассир его принимает */
export function TeamSheet(props: { t: TournamentDetail; team: Team | null; onClose: () => void; onDone: Done }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const t = props.t;
  const team = props.team;
  const [name, setName] = createSignal(team?.name ?? '');
  const [captain, setCaptain] = createSignal<CustomerValue>(team?.customerId ? { customerId: team.customerId, customerName: team.customerName ?? '', phone: team.customerPhone ?? '' } : emptyCustomer);
  const slots = Math.max(t.teamSize, team?.players.length ?? 0);
  const [players, setPlayers] = createSignal<string[]>(Array.from({ length: t.teamSize > 1 ? slots : 0 }, (_, i) => team?.players[i] ?? ''));
  const canTake = can('session.close') && t.entryFee > 0 && !team;
  const [payNow, setPayNow] = createSignal(canTake);
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const solo = t.teamSize === 1;
  const form = useFormError(() => [['name', required(name(), solo ? 'Укажите имя или ник игрока' : 'Укажите название команды')]]);
  const payErr = () => (canTake && payNow() ? choiceError(choice(), t.entryFee, false) : null);
  async function submit() {
    if (!form.valid() || payErr()) return;
    const c = captain();
    const hasCaptain = !!c.customerId || !!c.customerName.trim() || !!c.phone.replace(/\D/g, '').slice(3);
    const fee = canTake && payNow() ? buildSettlement(choice(), t.entryFee) : undefined;
    const body = {
      name: name().trim(),
      customer: hasCaptain ? { customerId: c.customerId, customerName: c.customerName.trim(), phone: c.phone } : undefined,
      players: players()
        .map((p) => p.trim())
        .filter(Boolean),
      fee,
    };
    const r = await run(() => rpc.club.tournaments.saveTeam({ ...body, id: t.id, teamId: team?.id }), {
      success: team ? 'Участник сохранён' : fee ? `${name().trim()}: записан, взнос ${formatUZS(t.entryFee)} принят` : `${name().trim()}: записан`,
      onError: form.handle,
    });
    if (r) props.onDone(r);
  }
  return (
    <Sheet
      title={team ? team.name : solo ? 'Записать игрока' : 'Записать команду'}
      onClose={props.onClose}
      locked={pending()}
      footer={
        <SheetActions
          onCancel={props.onClose}
          primaryText={team ? 'Сохранить' : canTake && payNow() ? `Записать · ${formatUZS(t.entryFee)}` : 'Записать'}
          tone={canTake && payNow() ? 'success' : undefined}
          onPrimary={submit}
          loading={pending()}
          disabled={!!payErr()}
        />
      }
    >
      <Field label={solo ? 'Игрок (имя или ник) *' : 'Название команды *'} error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} placeholder={solo ? 'Sardor_PRO' : 'Team Spirit Tashkent'} onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <CustomerPicker value={captain()} onChange={setCaptain} label={solo ? 'Клиент (для истории и связи)' : 'Капитан (клиент)'} error={form.of('customerName', 'customerId', 'phone')} />
      <Show when={!solo}>
        <Field group label={`Игроки — ${t.teamSize} и до 2 запасных`} error={form.of('players')}>
          <div class="flex flex-col gap-1.5">
            <Index each={players()}>
              {(p, i) => (
                <Input
                  type="text"
                  value={p()}
                  maxLength={40}
                  placeholder={i < t.teamSize ? `Игрок ${i + 1}` : 'Запасной'}
                  aria-label={i < t.teamSize ? `Игрок ${i + 1}` : `Запасной ${i - t.teamSize + 1}`}
                  onInput={(e) => {
                    const v = e.currentTarget.value;
                    setPlayers((xs) => xs.map((x, j) => (j === i ? v : x)));
                  }}
                />
              )}
            </Index>
            <Show when={players().length < t.teamSize + 2}>
              <button type="button" class="self-start text-[14px] font-medium text-primary" onClick={() => setPlayers((xs) => [...xs, ''])}>
                + запасной игрок
              </button>
            </Show>
          </div>
        </Field>
      </Show>
      <Show when={canTake}>
        <Switch checked={payNow()} onChange={setPayNow} label={`Взнос ${formatUZS(t.entryFee)} — принять сейчас`} description="Можно и позже: без взноса сетку не построить" />
        <Show when={payNow()}>
          <PaymentPicker total={t.entryFee} value={choice()} onChange={setChoice} canDebt={false} />
        </Show>
        <Show when={payErr()}>
          <div class="text-[13px] text-destructive">{payErr()}</div>
        </Show>
      </Show>
      <Show when={!team && t.entryFee > 0 && !can('session.close')}>
        <div class="text-[13px] text-muted-foreground">Взнос {formatUZS(t.entryFee)} примет кассир смены.</div>
      </Show>
      <Show when={form.of('payments', 'debt')}>
        <div class="text-[13px] text-destructive">{form.of('payments', 'debt')}</div>
      </Show>
    </Sheet>
  );
}

/** Принять взнос у уже записанного участника: деньги сразу, без долга */
export function FeeSheet(props: { t: TournamentDetail; team: Team; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const due = Math.max(0, props.t.entryFee - props.team.feePaid);
  const [choice, setChoice] = createSignal<PaymentChoice>(initialChoice());
  const form = useFormError();
  const payErr = () => choiceError(choice(), due, false);
  async function submit() {
    if (payErr()) return;
    const r = await run(() => rpc.club.tournaments.payFee({ ...buildSettlement(choice(), due), id: props.t.id, teamId: props.team.id }), { success: `${props.team.name}: взнос ${formatUZS(due)} принят`, onError: form.handle });
    if (r) props.onDone(r);
  }
  return (
    <Sheet
      title={`Взнос — ${props.team.name}`}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={`Принять ${formatUZS(due)}`} tone="success" onPrimary={submit} loading={pending()} disabled={!!payErr()} />}
    >
      <PaymentPicker total={due} value={choice()} onChange={setChoice} canDebt={false} />
      <Show when={payErr() || form.of('payments', 'debt')}>
        <div class="text-[13px] text-destructive">{payErr() ?? form.of('payments', 'debt')}</div>
      </Show>
    </Sheet>
  );
}

/** Закрыть запись и построить сетку: жеребьёвка или порядок записи */
export function StartSheet(props: { t: TournamentDetail; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const [shuffle, setShuffle] = createSignal(true);
  const active = props.t.teams.filter((x) => x.status === 'active');
  let size = 2;
  while (size < active.length) size *= 2;
  const byes = size - active.length;
  async function submit() {
    const r = await run(() => rpc.club.tournaments.start({ id: props.t.id, shuffle: shuffle() }), { success: 'Сетка построена — турнир начался' });
    if (r) props.onDone(r);
  }
  return (
    <Sheet title="Начать турнир" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Построить сетку" tone="success" onPrimary={submit} loading={pending()} />}>
      <div class="text-[15px]">
        {active.length} {props.t.teamSize === 1 ? 'игроков' : 'команд'} → сетка на {size}, игра на вылет.
        {byes > 0 && ` ${byes} ${byes === 1 ? 'участник проходит' : 'участника проходят'} первый раунд без соперника.`}
      </div>
      <Switch checked={shuffle()} onChange={setShuffle} label="Жеребьёвка" description={shuffle() ? 'Пары — случайно' : 'Пары — по порядку записи: первые записавшиеся получают проход'} />
      <div class="text-[13px] text-muted-foreground">После старта запись закрывается, формат и взнос больше не меняются.</div>
    </Sheet>
  );
}

/** Приз деньгами: расход «Призы» (наличные — из кассы смены) */
export function PrizeSheet(props: { t: TournamentDetail; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const ranked = props.t.teams.filter((x) => x.status === 'active').sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
  const [teamId, setTeamId] = createSignal<number | null>(ranked[0]?.place ? ranked[0].id : null);
  const [amount, setAmount] = createSignal<number | null>(null);
  const [method, setMethod] = createSignal<'cash' | 'card'>('cash');
  const [note, setNote] = createSignal('');
  const form = useFormError(() => [
    ['teamId', !teamId() && 'Выберите, кому приз'],
    ['amount', money(amount(), 'Укажите сумму приза')],
  ]);
  async function submit() {
    // Команду и сумму проверила форма — здесь только сказать это типам
    const tid = teamId();
    const sum = amount();
    if (!form.valid() || !tid || !sum) return;
    const team = ranked.find((x) => x.id === tid);
    const r = await run(() => rpc.club.tournaments.payPrize({ id: props.t.id, teamId: tid, amount: sum, method: method(), note: note().trim() }), {
      success: `Приз ${formatUZS(amount() ?? 0)} — ${team?.name ?? ''}`,
      onError: form.handle,
    });
    if (r) props.onDone(r);
  }
  return (
    <Sheet title="Выдать приз" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText={amount() ? `Выдать ${formatUZS(amount()!)}` : 'Выдать'} onPrimary={submit} loading={pending()} />}>
      <Field label="Кому *" error={form.of('teamId')}>
        <Chips value={teamId()} onChange={setTeamId} options={ranked.map((x) => ({ value: x.id, label: `${x.place ? `${PLACE_MEDAL[x.place] ?? `${x.place}.`} ` : ''}${x.name}` }))} />
      </Field>
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount()} onChange={setAmount} />
      </Field>
      <Field label="Как выдаём">
        <Segmented
          block
          value={method()}
          onChange={setMethod}
          options={[
            { value: 'cash', label: 'Наличными из кассы' },
            { value: 'card', label: 'Переводом' },
          ]}
        />
      </Field>
      <Field label="Заметка">
        <Input type="text" value={note()} maxLength={200} placeholder="1 место" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
      <div class="text-[13px] text-muted-foreground">Приз запишется расходом «Призы» — прибыль за день это учтёт.</div>
    </Sheet>
  );
}
