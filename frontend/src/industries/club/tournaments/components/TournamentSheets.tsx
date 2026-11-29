import { useState } from 'react';
import { useAuth } from '../../../../shared/auth';
import { formatUZS, todayISO } from '../../../../shared/format';
import { Chips, Field, MoneyInput, NumberStepper, Segmented, Sheet, SheetActions, Switch, formRow, useAction, useFormError } from '../../../../shared/ui';
import { intRange, money, required, time as timeRule } from '../../../../shared/validate';
import DatePicker from '../../../../shared/DatePicker';
import TimePicker from '../../../../shared/TimePicker';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { CustomerPicker, emptyCustomer, type CustomerValue } from '../../../../core/customers';
import { PaymentPicker, buildSettlement, choiceError, initialChoice, type PaymentChoice } from '../../../../core/payments';
import { PLACE_MEDAL, localParts } from '../tournaments.model';
import type { Team, TournamentDetail } from '../tournaments.types';
import * as tournamentsApi from '../tournaments.api';

type Done = (t: TournamentDetail) => void;

/** Новый турнир или изменение: игра, формат, взнос, призы, дата. Формат и взнос — только до старта сетки */
export function TournamentSheet({ t, onClose, onDone }: { t: TournamentDetail | null; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const start = t ? localParts(t.startsAt) : { date: todayISO(), time: '19:00' };
  const [name, setName] = useState(t?.name ?? '');
  const [game, setGame] = useState(t?.game ?? '');
  const [teamSize, setTeamSize] = useState(t?.teamSize ?? 1);
  const [limited, setLimited] = useState(t ? t.maxTeams !== null : true);
  const [maxTeams, setMaxTeams] = useState(String(t?.maxTeams ?? 16));
  const [fee, setFee] = useState<number | null>(t?.entryFee ?? 0);
  const [fund, setFund] = useState<number | null>(t?.prizeFund ?? 0);
  const [prizes, setPrizes] = useState(t?.prizes ?? '');
  const [rules, setRules] = useState(t?.rules ?? '');
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const locked = !!t && t.status !== 'registration';
  const form = useFormError([
    ['name', required(name, 'Укажите название')],
    ['maxTeams', limited && intRange(maxTeams, 2, 128, 'Участников — от 2 до 128')],
    ['entryFee', money(fee, 'Укажите взнос (0 — бесплатно)', 0)],
    ['prizeFund', money(fund, 'Укажите призовой фонд (0 — без денег)', 0)],
    ['startsAt', timeRule(time, 'Укажите время начала')],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const body = {
      name: name.trim(),
      game: game.trim(),
      teamSize,
      maxTeams: limited ? Number(maxTeams) : null,
      entryFee: fee ?? 0,
      prizeFund: fund ?? 0,
      prizes: prizes.trim(),
      rules: rules.trim(),
      startsAt: new Date(`${date}T${time}:00`).toISOString(),
    };
    const r = await run(() => tournamentsApi.save(t?.id ?? null, body), { success: t ? 'Турнир сохранён' : 'Турнир создан — записывайте участников', onError: form.handle });
    if (r) onDone(r);
  }
  return (
    <Sheet title={t ? t.name : 'Новый турнир'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={t ? 'Сохранить' : 'Создать'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={80} placeholder="Кубок клуба по FIFA" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Игра">
        <Input type="text" value={game} maxLength={40} placeholder="FIFA 25, Dota 2, CS2, Tekken 8…" onChange={(e) => setGame(e.target.value)} />
      </Field>
      <Field label="Формат" hint={locked ? 'Сетка построена — формат не меняется' : undefined}>
        {locked ? (
          <div className="text-[15px]">{teamSize === 1 ? '1×1 — каждый сам за себя' : `Команды ${teamSize}×${teamSize}`}</div>
        ) : (
          <Chips
            value={teamSize}
            onChange={setTeamSize}
            options={[
              { value: 1, label: '1×1' },
              { value: 2, label: '2×2' },
              { value: 3, label: '3×3' },
              { value: 5, label: '5×5' },
            ]}
          />
        )}
      </Field>
      {!locked && <Switch checked={limited} onChange={setLimited} label="Ограничить число участников" description="Когда места кончатся, запись закроется сама" />}
      {!locked && limited && (
        <Field label={teamSize === 1 ? 'Игроков, не больше' : 'Команд, не больше'} error={form.of('maxTeams')}>
          <NumberStepper value={maxTeams} onChange={setMaxTeams} min={2} max={128} step={2} label="Участников, не больше" />
        </Field>
      )}
      <div className={formRow}>
        <Field label="Дата">
          <DatePicker value={date} onChange={setDate} ariaLabel="Дата турнира" />
        </Field>
        <Field label="Начало *" error={form.of('startsAt')}>
          <TimePicker value={time} onChange={setTime} ariaLabel="Время начала" />
        </Field>
      </div>
      <div className={formRow}>
        <Field label={teamSize === 1 ? 'Взнос с игрока' : 'Взнос с команды'} error={form.of('entryFee')} hint={locked ? 'Не меняется после старта' : '0 — бесплатно'}>
          {locked ? <div className="text-[15px] tabular-nums">{formatUZS(fee ?? 0)}</div> : <MoneyInput value={fee} onChange={setFee} />}
        </Field>
        <Field label="Призовой фонд" error={form.of('prizeFund')}>
          <MoneyInput value={fund} onChange={setFund} />
        </Field>
      </div>
      <Field label="Призы">
        <Input type="text" value={prizes} maxLength={300} placeholder="1 место — 500 000, 2 место — 200 000, 3 место — 3 часа игры" onChange={(e) => setPrizes(e.target.value)} />
      </Field>
      <Field label="Правила">
        <Textarea value={rules} maxLength={1000} rows={3} placeholder="Матчи до двух побед, финал — до трёх. Опоздание больше 10 минут — техническое поражение." onChange={(e) => setRules(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/** Принять взнос: деньги сразу, без долга */
function FeePicker({ amount, value, onChange }: { amount: number; value: PaymentChoice; onChange: (c: PaymentChoice) => void }) {
  return <PaymentPicker total={amount} value={value} onChange={onChange} canDebt={false} />;
}

/** Записать участника или изменить: название, капитан, игроки; взнос — сразу, если кассир его принимает */
export function TeamSheet({ t, team, onClose, onDone }: { t: TournamentDetail; team: Team | null; onClose: () => void; onDone: Done }) {
  const { can } = useAuth();
  const { run, pending } = useAction();
  const [name, setName] = useState(team?.name ?? '');
  const [captain, setCaptain] = useState<CustomerValue>(team?.customerId ? { customerId: team.customerId, customerName: team.customerName ?? '', phone: team.customerPhone ?? '' } : emptyCustomer);
  const slots = Math.max(t.teamSize, team?.players.length ?? 0);
  const [players, setPlayers] = useState<string[]>(() => Array.from({ length: t.teamSize > 1 ? slots : 0 }, (_, i) => team?.players[i] ?? ''));
  const canTake = can('session.close') && t.entryFee > 0 && !team;
  const [payNow, setPayNow] = useState(canTake);
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const solo = t.teamSize === 1;
  const form = useFormError([['name', required(name, solo ? 'Укажите имя или ник игрока' : 'Укажите название команды')]]);
  const payErr = canTake && payNow ? choiceError(choice, t.entryFee, false) : null;
  async function submit() {
    if (!form.valid() || payErr) return;
    const hasCaptain = !!captain.customerId || !!captain.customerName.trim() || !!captain.phone.replace(/\D/g, '').slice(3);
    const fee = canTake && payNow ? buildSettlement(choice, t.entryFee) : undefined;
    const body = {
      name: name.trim(),
      customer: hasCaptain ? { customerId: captain.customerId, customerName: captain.customerName.trim(), phone: captain.phone } : undefined,
      players: players.map((p) => p.trim()).filter(Boolean),
      fee,
    };
    const r = await run(() => tournamentsApi.saveTeam(t.id, team?.id ?? null, body), {
      success: team ? 'Участник сохранён' : fee ? `${name.trim()}: записан, взнос ${formatUZS(t.entryFee)} принят` : `${name.trim()}: записан`,
      onError: form.handle,
    });
    if (r) onDone(r);
  }
  return (
    <Sheet
      title={team ? team.name : solo ? 'Записать игрока' : 'Записать команду'}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText={team ? 'Сохранить' : canTake && payNow ? `Записать · ${formatUZS(t.entryFee)}` : 'Записать'} tone={canTake && payNow ? 'success' : undefined} onPrimary={submit} loading={pending} disabled={!!payErr} />}
    >
      <Field label={solo ? 'Игрок (имя или ник) *' : 'Название команды *'} error={form.of('name')}>
        <Input type="text" value={name} maxLength={60} placeholder={solo ? 'Sardor_PRO' : 'Team Spirit Tashkent'} onChange={(e) => setName(e.target.value)} />
      </Field>
      <CustomerPicker value={captain} onChange={setCaptain} label={solo ? 'Клиент (для истории и связи)' : 'Капитан (клиент)'} error={form.of('customerName', 'customerId', 'phone')} />
      {!solo && (
        <Field label={`Игроки — ${t.teamSize} и до 2 запасных`} error={form.of('players')}>
          <div className="flex flex-col gap-1.5">
            {players.map((p, i) => (
              <Input
                key={i}
                type="text"
                value={p}
                maxLength={40}
                placeholder={i < t.teamSize ? `Игрок ${i + 1}` : 'Запасной'}
                aria-label={i < t.teamSize ? `Игрок ${i + 1}` : `Запасной ${i - t.teamSize + 1}`}
                onChange={(e) => setPlayers((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))}
              />
            ))}
            {players.length < t.teamSize + 2 && (
              <button type="button" className="self-start text-[14px] font-medium text-primary" onClick={() => setPlayers((xs) => [...xs, ''])}>
                + запасной игрок
              </button>
            )}
          </div>
        </Field>
      )}
      {canTake && (
        <>
          <Switch checked={payNow} onChange={setPayNow} label={`Взнос ${formatUZS(t.entryFee)} — принять сейчас`} description="Можно и позже: без взноса сетку не построить" />
          {payNow && <FeePicker amount={t.entryFee} value={choice} onChange={setChoice} />}
          {payErr && <div className="text-[13px] text-destructive">{payErr}</div>}
        </>
      )}
      {!team && t.entryFee > 0 && !can('session.close') && <div className="text-[13px] text-muted-foreground">Взнос {formatUZS(t.entryFee)} примет кассир смены.</div>}
      {(form.of('payments', 'debt')) && <div className="text-[13px] text-destructive">{form.of('payments', 'debt')}</div>}
    </Sheet>
  );
}

/** Принять взнос у уже записанного участника */
export function FeeSheet({ t, team, onClose, onDone }: { t: TournamentDetail; team: Team; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const due = Math.max(0, t.entryFee - team.feePaid);
  const [choice, setChoice] = useState<PaymentChoice>(initialChoice());
  const form = useFormError();
  const payErr = choiceError(choice, due, false);
  async function submit() {
    if (payErr) return;
    const r = await run(() => tournamentsApi.payFee(t.id, team.id, buildSettlement(choice, due)), { success: `${team.name}: взнос ${formatUZS(due)} принят`, onError: form.handle });
    if (r) onDone(r);
  }
  return (
    <Sheet title={`Взнос — ${team.name}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={`Принять ${formatUZS(due)}`} tone="success" onPrimary={submit} loading={pending} disabled={!!payErr} />}>
      <FeePicker amount={due} value={choice} onChange={setChoice} />
      {(payErr || form.of('payments', 'debt')) && <div className="text-[13px] text-destructive">{payErr ?? form.of('payments', 'debt')}</div>}
    </Sheet>
  );
}

/** Закрыть запись и построить сетку: жеребьёвка или порядок записи */
export function StartSheet({ t, onClose, onDone }: { t: TournamentDetail; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const [shuffle, setShuffle] = useState(true);
  const active = t.teams.filter((x) => x.status === 'active');
  let size = 2;
  while (size < active.length) size *= 2;
  const byes = size - active.length;
  async function submit() {
    const r = await run(() => tournamentsApi.start(t.id, { shuffle }), { success: 'Сетка построена — турнир начался' });
    if (r) onDone(r);
  }
  return (
    <Sheet title="Начать турнир" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Построить сетку" tone="success" onPrimary={submit} loading={pending} />}>
      <div className="text-[15px]">
        {active.length} {t.teamSize === 1 ? 'игроков' : 'команд'} → сетка на {size}, игра на вылет.
        {byes > 0 && ` ${byes} ${byes === 1 ? 'участник проходит' : 'участника проходят'} первый раунд без соперника.`}
      </div>
      <Switch checked={shuffle} onChange={setShuffle} label="Жеребьёвка" description={shuffle ? 'Пары — случайно' : 'Пары — по порядку записи: первые записавшиеся получают проход'} />
      <div className="text-[13px] text-muted-foreground">После старта запись закрывается, формат и взнос больше не меняются.</div>
    </Sheet>
  );
}

/** Приз деньгами: расход «Призы» (наличные — из кассы смены) */
export function PrizeSheet({ t, onClose, onDone }: { t: TournamentDetail; onClose: () => void; onDone: Done }) {
  const { run, pending } = useAction();
  const ranked = t.teams.filter((x) => x.status === 'active').sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
  const [teamId, setTeamId] = useState<number | null>(ranked[0]?.place ? ranked[0].id : null);
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState<'cash' | 'card'>('cash');
  const [note, setNote] = useState('');
  const form = useFormError([
    ['teamId', !teamId && 'Выберите, кому приз'],
    ['amount', money(amount, 'Укажите сумму приза')],
  ]);
  async function submit() {
    if (!form.valid() || !teamId) return;
    const team = ranked.find((x) => x.id === teamId);
    const r = await run(() => tournamentsApi.payPrize(t.id, { teamId, amount, method, note: note.trim() }), { success: `Приз ${formatUZS(amount ?? 0)} — ${team?.name ?? ''}`, onError: form.handle });
    if (r) onDone(r);
  }
  return (
    <Sheet title="Выдать приз" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={amount ? `Выдать ${formatUZS(amount)}` : 'Выдать'} onPrimary={submit} loading={pending} />}>
      <Field label="Кому *" error={form.of('teamId')}>
        <Chips value={teamId} onChange={setTeamId} options={ranked.map((x) => ({ value: x.id, label: `${x.place ? `${PLACE_MEDAL[x.place] ?? `${x.place}.`} ` : ''}${x.name}` }))} />
      </Field>
      <Field label="Сумма *" error={form.of('amount')}>
        <MoneyInput value={amount} onChange={setAmount} />
      </Field>
      <Field label="Как выдаём">
        <Segmented block value={method} onChange={setMethod} options={[{ value: 'cash', label: 'Наличными из кассы' }, { value: 'card', label: 'Переводом' }]} />
      </Field>
      <Field label="Заметка">
        <Input type="text" value={note} maxLength={200} placeholder="1 место" onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="text-[13px] text-muted-foreground">Приз запишется расходом «Призы» — прибыль за день это учтёт.</div>
    </Sheet>
  );
}
