import { createSignal, For, Match, onCleanup, Show, Switch } from 'solid-js';
import { get, post } from '../../shared/api';
import { clock, countdown, duration, sum, zoneName } from '../../shared/format';
import { remainingOf, useHall, useRights, useTick } from '../../shared/hall';
import { MANY_DROPS, type PcView, type SessionView, type StopPreview } from '../../shared/types';
import { Button, Chip, cn, Confirm, Field, Input, Line, Note, Panel, useAction, useToast } from '../../shared/ui';
import { STATUS_LABEL } from './hall.text';
import { HardwareNotes } from './HardwareNotes';
import { PurchaseForm } from './PurchaseForm';
import { StopForm } from './StopForm';

/** Панель компьютера: всё, что кассир делает с одним ПК */

type View = 'main' | 'extend' | 'stop' | 'move' | 'message' | 'screen' | 'adjust';

export function PcPanel(props: { pc: PcView; onClose: () => void; goShift: () => void }) {
  const { data, mismatch } = useHall();
  const [view, setView] = createSignal<View>('main');
  const pc = () => props.pc;
  const title = () => {
    const n = pc().name;
    return { main: n, extend: `${n} · продление`, stop: `${n} · завершение`, move: `${n} · пересадка`, message: `${n} · сообщение`, screen: `${n} · экран`, adjust: `${n} · время и штрафы` }[view()];
  };

  return (
    <Panel title={title()} subtitle={`${zoneName(pc().zone)} · ${STATUS_LABEL[pc().status]}`} onClose={props.onClose}>
      <div class="space-y-4">
        <Show when={mismatch().has(pc().id) && view() === 'main'}>
          <Note tone="warn">Компьютер показывает не то, что в кассе: {pc().reported?.locked ? 'экран заблокирован, хотя время идёт' : 'экран открыт, хотя времени нет'}. Проверьте его.</Note>
        </Show>

        <Switch>
          <Match when={view() === 'main' && pc().session}>
            {(session) => <SessionCard pc={pc()} session={session()} go={setView} />}
          </Match>
          <Match when={view() === 'main' && !pc().session}>
            <IdleCard pc={pc()} hasShift={!!data()?.shift} goShift={props.goShift} go={setView} onClose={props.onClose} />
          </Match>
          <Match when={view() === 'extend' && pc().session}>
            {(session) => (
              <>
                <BackLink onClick={() => setView('main')} />
                <PurchaseForm pc={pc()} session={session()} onDone={() => setView('main')} />
              </>
            )}
          </Match>
          <Match when={view() === 'stop' && pc().session}>{(session) => <StopForm pc={pc()} session={session()} onDone={props.onClose} onCancel={() => setView('main')} />}</Match>
          <Match when={view() === 'move' && pc().session}>{(session) => <MoveForm pc={pc()} session={session()} onDone={props.onClose} onCancel={() => setView('main')} />}</Match>
          <Match when={view() === 'adjust' && pc().session}>{(session) => <AdjustForm session={session()} onDone={() => setView('main')} />}</Match>
          <Match when={view() === 'message'}>
            <MessageForm pc={pc()} onDone={() => setView('main')} />
          </Match>
          <Match when={view() === 'screen'}>
            <ScreenShot pc={pc()} onDone={() => setView('main')} />
          </Match>
        </Switch>
      </div>
    </Panel>
  );
}

/** Бесплатное время или штраф в минутах: по праву, причина обязательна и уходит в журнал */
function AdjustForm(props: { session: SessionView; onDone: () => void }) {
  const { refresh } = useHall();
  const rights = useRights();
  const toast = useToast();
  const { busy, run } = useAction();
  const [mode, setMode] = createSignal<'free' | 'fine'>(rights().free ? 'free' : 'fine');
  const [minutes, setMinutes] = createSignal('10');
  const [reason, setReason] = createSignal('');
  const n = () => Math.max(0, Math.min(240, Number(minutes().replace(/\D/g, '')) || 0));
  const ok = () => n() > 0 && reason().trim().length > 0;
  const sessionId = props.session.id;

  const submit = () =>
    run(async () => {
      await post(`/sessions/${sessionId}/adjust`, { minutes: mode() === 'free' ? n() : -n(), reason: reason() });
      toast.ok(mode() === 'free' ? `Подарено ${n()} мин` : `Штраф ${n()} мин`);
      await refresh();
      props.onDone();
    });

  return (
    <>
      <BackLink onClick={props.onDone} />
      <Note>
        {mode() === 'free' ? 'Гость получает минуты без оплаты — например, за сбой или задержку. ' : 'Минуты убираются из оплаченного времени, деньги не возвращаются. '}
        Кто, сколько и почему — записывается в журнал.
      </Note>
      <Show when={rights().free && rights().fine}>
        <div class="grid grid-cols-2 gap-2">
          <Chip active={mode() === 'free'} onClick={() => setMode('free')}>
            Подарить время
          </Chip>
          <Chip active={mode() === 'fine'} onClick={() => setMode('fine')}>
            Штраф
          </Chip>
        </div>
      </Show>
      <Field label="Минут">
        <Input inputMode="numeric" class="num" value={minutes()} onValue={(v) => setMinutes(v.replace(/\D/g, '').slice(0, 3))} />
      </Field>
      <div class="grid grid-cols-4 gap-2">
        <For each={[5, 10, 15, 30]}>
          {(m) => (
            <Chip active={n() === m} onClick={() => setMinutes(String(m))}>
              {m}
            </Chip>
          )}
        </For>
      </div>
      <Field label="Причина" hint="Обязательно: сбой интернета, нарушил правила…">
        <Input value={reason()} onValue={setReason} maxLength={200} />
      </Field>
      <Button variant={mode() === 'fine' ? 'danger' : 'success'} size="lg" class="w-full" disabled={!ok()} busy={busy()} onClick={() => void submit()}>
        {mode() === 'free' ? `Подарить ${n()} мин` : `Оштрафовать на ${n()} мин`}
      </Button>
    </>
  );
}

function BackLink(props: { onClick: () => void }) {
  return (
    <button type="button" onClick={() => props.onClick()} class="-mt-1 flex items-center gap-1 text-[13px] font-semibold text-muted hover:text-foreground">
      <svg viewBox="0 0 16 16" class="size-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="m10 4-4 4 4 4" />
      </svg>
      Назад к компьютеру
    </button>
  );
}

/* ---------- Идёт сессия ---------- */

function SessionCard(props: { pc: PcView; session: SessionView; go: (v: View) => void }) {
  const tick = useTick();
  const { data, refresh, serverNow } = useHall();
  const screenshots = () => !!data()?.screenshots;
  const rights = useRights();
  const toast = useToast();
  const { busy, run } = useAction();
  const s = () => props.session;
  const paused = () => s().status === 'paused';
  const left = () => {
    tick();
    return remainingOf(s(), serverNow());
  };
  const low = () => {
    const l = left();
    return l !== null && l <= 5 * 60_000;
  };

  // Без лимита платят в конце — кассир видит, сколько уже набежало
  const unlimited = () => s().mode === 'unlimited';
  const [owed, setOwed] = createSignal<number | null>(null);
  if (unlimited()) {
    const load = () =>
      get<StopPreview>(`/sessions/${s().id}/stop`)
        .then((p) => setOwed(p.toPay))
        .catch(() => {});
    void load();
    const t = setInterval(() => void load(), 5000);
    onCleanup(() => clearInterval(t));
  }

  const toggle = () =>
    run(async () => {
      const was = paused();
      await post(`/sessions/${s().id}/${was ? 'resume' : 'pause'}`);
      toast.ok(was ? `${props.pc.name}: время снова идёт` : `${props.pc.name}: пауза, экран заблокирован`);
      await refresh();
    });

  return (
    <>
      <div class={cn('rounded-[14px] border px-4 py-4 text-center', paused() ? 'border-pause/40 bg-pause-soft' : low() ? 'border-warn/40 bg-warn-soft' : 'border-accent/30 bg-accent-soft')}>
        <div class="text-[13px] font-semibold text-muted">{paused() ? 'Пауза — время стоит' : left() === null ? 'Без лимита — играет' : 'Осталось'}</div>
        <div class={cn('num mt-1 text-5xl leading-none font-bold', paused() && 'text-pause', !paused() && low() && 'text-warn')}>{left() === null ? duration(s().playedMinutes) : countdown(left()!)}</div>
        <Show when={s().guestName}>
          <div class="mt-2 truncate text-sm font-semibold">{s().guestName}</div>
        </Show>
      </div>

      <Show when={!props.pc.online}>
        <Note tone="warn">Компьютер не на связи. Время в кассе идёт; когда он подключится, получит своё состояние сам.</Note>
      </Show>
      <LinkNotes pc={props.pc} />
      <HardwareNotes pc={props.pc} />

      <div class="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        <Line label="Начало" value={clock(s().startedAt)} />
        <Show when={s().endsAt !== null && !paused()}>
          <Line label="Конец" value={clock(s().endsAt!)} />
        </Show>
        <Show when={s().plannedMinutes !== null}>
          <Line label="Куплено" value={duration(s().plannedMinutes!)} />
        </Show>
        <Line label="Сыграно" value={duration(s().playedMinutes)} />
        <Show when={!unlimited()}>
          <Line label="Оплачено" value={sum(s().paid)} tone="in" />
        </Show>
        <Show when={unlimited() && owed() !== null}>
          <Line label="Набежало к оплате" value={sum(owed()!)} tone="warn" strong />
        </Show>
        <Show when={s().cash > 0 && s().card > 0}>
          <Line label="из них картой" value={sum(s().card)} tone="muted" />
        </Show>
        <Show when={s().balance > 0}>
          <Line label="из них с баланса" value={sum(s().balance)} tone="muted" />
        </Show>
      </div>

      <SoundRow pc={props.pc} />

      <div class="grid grid-cols-2 gap-2">
        <Show when={s().mode !== 'unlimited'}>
          <Button variant="primary" size="lg" class="col-span-2" onClick={() => props.go('extend')}>
            Продлить
          </Button>
        </Show>
        <Button busy={busy()} onClick={() => void toggle()}>
          {paused() ? 'Продолжить' : 'Пауза'}
        </Button>
        <Button onClick={() => props.go('move')}>Пересадить</Button>
        <Button onClick={() => props.go('message')} disabled={!props.pc.online}>
          Сообщение
        </Button>
        <Show when={(rights().free || rights().fine) && s().endsAt !== null}>
          <Button onClick={() => props.go('adjust')} class="col-span-2">
            {rights().free && rights().fine ? 'Подарить время / штраф' : rights().free ? 'Подарить время' : 'Штраф'}
          </Button>
        </Show>
        <Show when={screenshots()}>
          <Button onClick={() => props.go('screen')} disabled={!props.pc.online}>
            Экран
          </Button>
        </Show>
        <Button variant="danger" onClick={() => props.go('stop')} class={screenshots() ? 'col-span-2' : undefined}>
          Завершить
        </Button>
      </div>
    </>
  );
}

/** Связь компьютера: по Wi-Fi или часто обрывается — подсказка, что проверить */
function LinkNotes(props: { pc: PcView }) {
  return (
    <>
      <Show when={props.pc.online && props.pc.net === 'wifi'}>
        <Note>Подключён по Wi-Fi — связь может обрываться. Надёжнее сетевой кабель.</Note>
      </Show>
      <Show when={props.pc.drops >= MANY_DROPS}>
        <Note tone="warn">Сегодня связь с компьютером обрывалась {props.pc.drops} раз — проверьте сетевой кабель и роутер. Когда именно — История → «Связь».</Note>
      </Show>
    </>
  );
}

/* ---------- Сессии нет ---------- */

function IdleCard(props: { pc: PcView; hasShift: boolean; goShift: () => void; go: (v: View) => void; onClose: () => void }) {
  const { data, refresh, serverNow } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [power, setPower] = createSignal<'reboot' | 'shutdown' | null>(null);
  const [sell, setSell] = createSignal<'booking' | 'other' | null>(null);
  const pc = () => props.pc;

  const cancelBooking = (id: number) =>
    run(async () => {
      await post(`/bookings/${id}/cancel`);
      toast.ok('Бронь снята');
      await refresh();
    });

  const setService = (on: boolean) =>
    run(async () => {
      await post(`/pcs/${pc().id}/service`, { on });
      toast.ok(on ? `${pc().name}: на обслуживании` : `${pc().name}: снова в работе`);
      await refresh();
    });

  const wake = () =>
    run(async () => {
      await post(`/pcs/${pc().id}/wake`);
      toast.ok(`${pc().name}: сигнал на включение отправлен — загрузка занимает минуту-две`);
    });

  // Выключенный компьютер, который можно включить по сети: продажа времени сама разбудит его и дождётся подключения
  const canWake = () => pc().status === 'offline' && pc().paired && !!pc().mac && !pc().wifiRefused;

  const sendPower = (action: 'reboot' | 'shutdown') =>
    run(async () => {
      const { delivered } = await post<{ delivered: boolean }>(`/pcs/${pc().id}/power`, { action });
      setPower(null);
      if (!delivered) throw new Error(`${pc().name} не ответил на команду`);
      toast.ok(action === 'reboot' ? `${pc().name}: перезагружается` : `${pc().name}: выключается`);
    });

  const minutesToBooking = () => {
    const nb = pc().nextBooking;
    return nb ? Math.max(0, Math.floor((nb.from - serverNow()) / 60_000)) : 0;
  };

  return (
    <>
      <LinkNotes pc={pc()} />
      <HardwareNotes pc={pc()} />
      <Switch>
        <Match when={pc().status === 'service'}>
          <Note tone="warn">Компьютер на обслуживании: гостям его не продают, пока вы не вернёте его в работу.</Note>
          <Button variant="primary" size="lg" class="w-full" busy={busy()} onClick={() => void setService(false)}>
            Вернуть в работу
          </Button>
        </Match>
        <Match when={canWake()}>
          <Note>Компьютер выключен. Включить его можно по сети: кнопка ниже, а продажа времени сама разбудит его и подождёт подключения до полутора минут.</Note>
          <Button size="lg" class="w-full" busy={busy()} onClick={() => void wake()}>
            Включить по сети
          </Button>
          <Show when={props.hasShift} fallback={<Note tone="warn">Смена закрыта: чтобы продавать время, откройте смену.</Note>}>
            <PurchaseForm pc={pc()} onDone={props.onClose} />
          </Show>
        </Match>
        <Match when={pc().status === 'offline'}>
          <Note tone={pc().paired ? 'warn' : 'muted'}>
            {pc().wifiRefused
              ? 'Компьютер подключается по Wi-Fi, а касса принимает компьютеры только по кабелю. Подключите сетевой кабель — компьютер подключится сам. Разрешить Wi-Fi может администратор: Настройки → Клуб → «Сеть зала».'
              : pc().paired
                ? 'Компьютер не на связи: он выключен или программа Tillo на нём не запущена. Время продать нельзя, пока он не подключится.'
                : 'Программа Tillo на этом компьютере ещё не подключена к кассе. Код подключения выдаёт администратор: Настройки → Компьютеры.'}
          </Note>
        </Match>
        <Match when={!props.hasShift}>
          <Note tone="warn">Смена закрыта. Чтобы продавать время, откройте смену — деньги запишутся в неё.</Note>
          <Button
            variant="primary"
            size="lg"
            class="w-full"
            onClick={() => {
              props.onClose();
              props.goShift();
            }}
          >
            Открыть смену
          </Button>
        </Match>
        <Match when={pc().reservation && sell() === null ? pc().reservation : null}>
          {(r) => (
            <>
              <Note tone="warn">
                Забронирован с {clock(r().from)} до {clock(r().to)} на «{r().guestName}»{r().phone ? `, ${r().phone}` : ''}. Чужих гостей касса сюда не пустит.
              </Note>
              <div class="grid grid-cols-2 gap-2">
                <Button variant="primary" size="lg" class="col-span-2" onClick={() => setSell('booking')}>
                  Гость пришёл — посадить
                </Button>
                <Button onClick={() => setSell('other')}>Посадить другого</Button>
                <Button variant="danger" busy={busy()} onClick={() => void cancelBooking(r().id)}>
                  Снять бронь
                </Button>
              </div>
            </>
          )}
        </Match>
        <Match when={true}>
          <Show when={!pc().reservation && pc().nextBooking}>
            {(nb) => (
              <Note>
                Дальше бронь: «{nb().guestName}» с {clock(nb().from)}. Продайте время так, чтобы оно закончилось до этого часа
                {minutesToBooking() > 0 ? ` — осталось ${duration(minutesToBooking())}` : ''}.
              </Note>
            )}
          </Show>
          <Show when={sell() === 'other'}>
            <Note tone="warn">Вы сажаете другого гостя, хотя компьютер забронирован: бронь останется, но гостю по брони придётся ждать.</Note>
          </Show>
          {/* Выбор «по брони» или «другого» — новая форма (имя гостя подставляется при её создании) */}
          <Show when={sell() ?? 'none'} keyed>
            {(mode) => <PurchaseForm pc={pc()} onDone={props.onClose} booking={mode === 'booking' ? (pc().reservation ?? undefined) : undefined} override={mode === 'other'} />}
          </Show>
        </Match>
      </Switch>

      <Show when={pc().status !== 'service'}>
        <div class="border-t border-border pt-4">
          <div class="mb-2 text-[13px] font-medium text-muted">Компьютер</div>
          <div class="grid grid-cols-2 gap-2">
            <Button size="sm" busy={busy()} onClick={() => void setService(true)}>
              На обслуживание
            </Button>
            <Button size="sm" disabled={!pc().online} onClick={() => props.go('message')}>
              Сообщение
            </Button>
            <Button size="sm" disabled={!pc().online} onClick={() => setPower('reboot')}>
              Перезагрузить
            </Button>
            <Button size="sm" disabled={!pc().online} onClick={() => setPower('shutdown')}>
              Выключить
            </Button>
            <Show when={data()?.screenshots}>
              <Button size="sm" class="col-span-2" disabled={!pc().online} onClick={() => props.go('screen')}>
                Экран
              </Button>
            </Show>
          </div>
        </div>
      </Show>

      <Show when={power()}>
        {(p) => (
          <Confirm
            title={p() === 'reboot' ? `Перезагрузить ${pc().name}?` : `Выключить ${pc().name}?`}
            text="Несохранённое на этом компьютере пропадёт."
            confirmLabel={p() === 'reboot' ? 'Перезагрузить' : 'Выключить'}
            danger
            busy={busy()}
            onConfirm={() => void sendPower(p())}
            onCancel={() => setPower(null)}
          />
        )}
      </Show>
    </>
  );
}

/* ---------- Пересадка ---------- */

function MoveForm(props: { pc: PcView; session: SessionView; onDone: () => void; onCancel: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [to, setTo] = createSignal<number | null>(null);
  const free = () => (data()?.pcs ?? []).filter((p) => p.zone === props.pc.zone && p.status === 'free');
  const sessionId = props.session.id;
  const from = props.pc.name;
  /** Чужая бронь на выбранном компьютере: своя закроется сама, про чужую предупреждаем */
  const reserved = () => {
    const r = free().find((p) => p.id === to())?.reservation;
    return r && !(r.guestId !== null && r.guestId === props.session.guestId) ? r : null;
  };

  const submit = () =>
    run(async () => {
      const moved = await post<SessionView>(`/sessions/${sessionId}/move`, { toPcId: to(), ...(reserved() ? { ignoreBooking: true } : {}) });
      toast.ok(`Гость пересажен: ${from} → ${moved.pcName}`);
      await refresh();
      props.onDone();
    });

  return (
    <>
      <Note>Оставшееся время и оплата переезжают вместе с гостем. Пересадка — в пределах зоны «{zoneName(props.pc.zone)}»; в другую зону — завершите сессию и начните новую.</Note>
      <Show when={free().length > 0} fallback={<Note tone="warn">В этой зоне сейчас нет свободных компьютеров на связи.</Note>}>
        <div class="grid grid-cols-3 gap-2">
          <For each={free()}>
            {(p) => (
              <Chip active={to() === p.id} onClick={() => setTo(p.id)}>
                {p.name}
              </Chip>
            )}
          </For>
        </div>
      </Show>
      <Show when={reserved()}>{(r) => <Note tone="warn">Этот компьютер забронирован с {clock(r().from)} на «{r().guestName}». Бронь останется — гостю, который придёт, понадобится другой компьютер.</Note>}</Show>
      <div class="flex gap-2">
        <Button class="flex-1" onClick={() => props.onCancel()}>
          Назад
        </Button>
        <Button class="flex-[2]" variant="primary" disabled={to() === null} busy={busy()} onClick={() => void submit()}>
          {reserved() ? 'Всё равно пересадить' : 'Пересадить'}
        </Button>
      </div>
    </>
  );
}

/* ---------- Сообщение на экран ---------- */

const READY_TEXTS = ['Осталось 5 минут', 'Подойдите к администратору', 'Потише, пожалуйста'];

function MessageForm(props: { pc: PcView; onDone: () => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [text, setText] = createSignal('');

  const send = () =>
    run(async () => {
      const { delivered } = await post<{ delivered: boolean }>(`/pcs/${props.pc.id}/message`, { text: text() });
      if (!delivered) throw new Error(`${props.pc.name} не ответил — сообщение не показано`);
      toast.ok(`${props.pc.name}: сообщение на экране`);
      props.onDone();
    });

  return (
    <>
      <Field label="Текст на экране гостя">
        <Input value={text()} onValue={setText} maxLength={300} placeholder="Что показать" autofocus />
      </Field>
      <div class="flex flex-wrap gap-2">
        <For each={READY_TEXTS}>
          {(t) => (
            <Chip active={text() === t} onClick={() => setText(t)}>
              {t}
            </Chip>
          )}
        </For>
      </div>
      <div class="flex gap-2">
        <Button class="flex-1" onClick={() => props.onDone()}>
          Назад
        </Button>
        <Button class="flex-[2]" variant="primary" disabled={!text().trim()} busy={busy()} onClick={() => void send()}>
          Показать
        </Button>
      </div>
    </>
  );
}

/* ---------- Звук ---------- */

const LEVELS = [25, 50, 75, 100];

/**
 * Звук на компьютере: выключить до конца сессии (гость включит сам — компьютер выключит снова) и громкость —
 * один раз, дальше гость меняет сам. Видно, что на компьютере сейчас
 */
function SoundRow(props: { pc: PcView }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const sound = () => props.pc.reported?.sound;
  const now = () => {
    const sd = sound();
    return sd === undefined ? null : sd === null ? 'нет звукового устройства' : sd.muted ? 'выключен' : `${sd.volume}%`;
  };

  const mute = (muted: boolean) =>
    run(async () => {
      await post(`/pcs/${props.pc.id}/sound`, { muted });
      toast.ok(muted ? `${props.pc.name}: звук выключен до конца сессии` : `${props.pc.name}: звук включён`);
      await refresh();
    });
  const level = (value: number) =>
    run(async () => {
      const { delivered } = await post<{ delivered: boolean }>(`/pcs/${props.pc.id}/volume`, { level: value });
      if (!delivered) throw new Error(`${props.pc.name} не ответил — громкость не изменилась`);
      toast.ok(`${props.pc.name}: громкость ${value}%`);
      await refresh();
    });

  return (
    <div class="space-y-2 rounded-[12px] border border-border bg-surface-2 px-4 py-3">
      <div class="flex items-baseline justify-between gap-2">
        <span class="text-[13px] font-semibold text-muted">Звук</span>
        <Show when={now()}>
          <span class="text-[13px] text-muted">на компьютере: {now()}</span>
        </Show>
      </div>
      <Button size="sm" class="w-full" variant={props.pc.muted ? 'primary' : undefined} busy={busy()} disabled={!props.pc.online} onClick={() => void mute(!props.pc.muted)}>
        {props.pc.muted ? 'Включить звук' : 'Выключить звук до конца сессии'}
      </Button>
      <Show when={!props.pc.muted} fallback={<div class="text-[12px] text-muted">Выключен до конца сессии: включит гость — компьютер выключит снова.</div>}>
        <div class="grid grid-cols-4 gap-2">
          <For each={LEVELS}>
            {(v) => (
              <Chip active={!!sound() && !sound()!.muted && sound()!.volume === v} onClick={() => (props.pc.online && !busy() ? void level(v) : undefined)}>
                {v}%
              </Chip>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

/* ---------- Снимок экрана ---------- */

interface Shot {
  mime: string;
  data: string;
  width: number | null;
  height: number | null;
  at: number;
}

/** Что сейчас на экране компьютера: снимок по запросу, «Обновить» — новый. Кто смотрел, остаётся в журнале кассы */
function ScreenShot(props: { pc: PcView; onDone: () => void }) {
  const [shot, setShot] = createSignal<Shot | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setShot(await post<Shot>(`/pcs/${props.pc.id}/screenshot`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  void load();

  return (
    <>
      <BackLink onClick={props.onDone} />
      <div class="relative flex aspect-video items-center justify-center overflow-hidden rounded-[12px] border border-border bg-surface-2">
        <Show when={shot()} fallback={<span class="text-sm text-muted">{loading() ? 'Снимаем экран…' : 'Снимка нет'}</span>}>
          {(sh) => <img src={`data:${sh().mime};base64,${sh().data}`} alt={`Экран ${props.pc.name}`} class={cn('size-full object-contain', loading() && 'opacity-50')} />}
        </Show>
      </div>
      <Show when={error()}>
        <Note tone="warn">{error()}</Note>
      </Show>
      <div class="flex items-center justify-between gap-2">
        <span class="text-[13px] text-muted">{shot() ? `Снимок в ${clock(shot()!.at)}` : ''}</span>
        <Button busy={loading()} disabled={!props.pc.online} onClick={() => void load()}>
          Обновить
        </Button>
      </div>
      <Note>Игра на весь экран иногда выходит на снимке чёрной — это ограничение Windows, на компьютере всё в порядке.</Note>
    </>
  );
}
