import { useEffect, useState } from 'react';
import { get, post } from '../../shared/api';
import { clock, countdown, duration, sum, zoneName } from '../../shared/format';
import { remainingOf, useHall, useRights, useTick } from '../../shared/hall';
import { MANY_DROPS, type PcView, type SessionView, type StopPreview } from '../../shared/types';
import { Button, Chip, cn, Confirm, Field, Input, Line, Note, Panel, useAction, useToast } from '../../shared/ui';
import { STATUS_LABEL } from './hall.text';
import { PurchaseForm } from './PurchaseForm';
import { StopForm } from './StopForm';

/** Панель компьютера: всё, что кассир делает с одним ПК */

type View = 'main' | 'extend' | 'stop' | 'move' | 'message' | 'screen' | 'adjust';

export function PcPanel({ pc, onClose, goShift }: { pc: PcView; onClose: () => void; goShift: () => void }) {
  const { data, mismatch } = useHall();
  const [view, setView] = useState<View>('main');
  const session = pc.session;
  const title: Record<View, string> = { main: pc.name, extend: `${pc.name} · продление`, stop: `${pc.name} · завершение`, move: `${pc.name} · пересадка`, message: `${pc.name} · сообщение`, screen: `${pc.name} · экран`, adjust: `${pc.name} · время и штрафы` };

  return (
    <Panel title={title[view]} subtitle={`${zoneName(pc.zone)} · ${STATUS_LABEL[pc.status]}`} onClose={onClose}>
      <div className="space-y-4">
        {mismatch.has(pc.id) && view === 'main' && <Note tone="warn">Компьютер показывает не то, что в кассе: {pc.reported?.locked ? 'экран заблокирован, хотя время идёт' : 'экран открыт, хотя времени нет'}. Проверьте его.</Note>}

        {view === 'main' && session && <SessionCard pc={pc} session={session} go={setView} />}
        {view === 'main' && !session && <IdleCard pc={pc} hasShift={!!data?.shift} goShift={goShift} go={setView} onClose={onClose} />}
        {view === 'extend' && session && (
          <>
            <BackLink onClick={() => setView('main')} />
            <PurchaseForm pc={pc} session={session} onDone={() => setView('main')} />
          </>
        )}
        {view === 'stop' && session && <StopForm pc={pc} session={session} onDone={onClose} onCancel={() => setView('main')} />}
        {view === 'move' && session && <MoveForm pc={pc} session={session} onDone={onClose} onCancel={() => setView('main')} />}
        {view === 'adjust' && session && <AdjustForm session={session} onDone={() => setView('main')} />}
        {view === 'message' && <MessageForm pc={pc} onDone={() => setView('main')} />}
        {view === 'screen' && <ScreenShot pc={pc} onDone={() => setView('main')} />}
      </div>
    </Panel>
  );
}

/** Бесплатное время или штраф в минутах: по праву, причина обязательна и уходит в журнал */
function AdjustForm({ session, onDone }: { session: SessionView; onDone: () => void }) {
  const { refresh } = useHall();
  const rights = useRights();
  const toast = useToast();
  const { busy, run } = useAction();
  const [mode, setMode] = useState<'free' | 'fine'>(rights.free ? 'free' : 'fine');
  const [minutes, setMinutes] = useState('10');
  const [reason, setReason] = useState('');
  const n = Math.max(0, Math.min(240, Number(minutes.replace(/\D/g, '')) || 0));
  const ok = n > 0 && reason.trim().length > 0;

  const submit = () =>
    run(async () => {
      await post(`/sessions/${session.id}/adjust`, { minutes: mode === 'free' ? n : -n, reason });
      toast.ok(mode === 'free' ? `Подарено ${n} мин` : `Штраф ${n} мин`);
      await refresh();
      onDone();
    });

  return (
    <>
      <BackLink onClick={onDone} />
      <Note>
        {mode === 'free' ? 'Гость получает минуты без оплаты — например, за сбой или задержку. ' : 'Минуты убираются из оплаченного времени, деньги не возвращаются. '}
        Кто, сколько и почему — записывается в журнал.
      </Note>
      {rights.free && rights.fine && (
        <div className="grid grid-cols-2 gap-2">
          <Chip active={mode === 'free'} onClick={() => setMode('free')}>Подарить время</Chip>
          <Chip active={mode === 'fine'} onClick={() => setMode('fine')}>Штраф</Chip>
        </div>
      )}
      <Field label="Минут">
        <Input inputMode="numeric" className="num" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, '').slice(0, 3))} />
      </Field>
      <div className="grid grid-cols-4 gap-2">
        {[5, 10, 15, 30].map((m) => (
          <Chip key={m} active={n === m} onClick={() => setMinutes(String(m))}>
            {m}
          </Chip>
        ))}
      </div>
      <Field label="Причина" hint="Обязательно: сбой интернета, нарушил правила…">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
      </Field>
      <Button variant={mode === 'fine' ? 'danger' : 'success'} size="lg" className="w-full" disabled={!ok} busy={busy} onClick={() => void submit()}>
        {mode === 'free' ? `Подарить ${n} мин` : `Оштрафовать на ${n} мин`}
      </Button>
    </>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="-mt-1 flex items-center gap-1 text-[13px] font-semibold text-muted hover:text-foreground">
      <svg viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="m10 4-4 4 4 4" />
      </svg>
      Назад к компьютеру
    </button>
  );
}

/* ---------- Идёт сессия ---------- */

function SessionCard({ pc, session, go }: { pc: PcView; session: SessionView; go: (v: View) => void }) {
  useTick();
  const { data, refresh, serverNow } = useHall();
  const screenshots = !!data?.screenshots;
  const rights = useRights();
  const toast = useToast();
  const { busy, run } = useAction();
  const paused = session.status === 'paused';
  const left = remainingOf(session, serverNow());
  const low = left !== null && left <= 5 * 60_000;

  // Без лимита платят в конце — кассир видит, сколько уже набежало
  const unlimited = session.mode === 'unlimited';
  const [owed, setOwed] = useState<number | null>(null);
  useEffect(() => {
    if (!unlimited) return;
    const load = () => get<StopPreview>(`/sessions/${session.id}/stop`).then((p) => setOwed(p.toPay)).catch(() => {});
    void load();
    const t = setInterval(() => void load(), 5000);
    return () => clearInterval(t);
  }, [unlimited, session.id]);

  const toggle = () =>
    run(async () => {
      await post(`/sessions/${session.id}/${paused ? 'resume' : 'pause'}`);
      toast.ok(paused ? `${pc.name}: время снова идёт` : `${pc.name}: пауза, экран заблокирован`);
      await refresh();
    });

  return (
    <>
      <div className={cn('rounded-[14px] border px-4 py-4 text-center', paused ? 'border-pause/40 bg-pause-soft' : low ? 'border-warn/40 bg-warn-soft' : 'border-accent/30 bg-accent-soft')}>
        <div className="text-[13px] font-semibold text-muted">{paused ? 'Пауза — время стоит' : left === null ? 'Без лимита — играет' : 'Осталось'}</div>
        <div className={cn('num mt-1 text-5xl leading-none font-bold', paused && 'text-pause', !paused && low && 'text-warn')}>{left === null ? duration(session.playedMinutes) : countdown(left)}</div>
        {session.guestName && <div className="mt-2 truncate text-sm font-semibold">{session.guestName}</div>}
      </div>

      {!pc.online && <Note tone="warn">Компьютер не на связи. Время в кассе идёт; когда он подключится, получит своё состояние сам.</Note>}
      <LinkNotes pc={pc} />

      <div className="rounded-[12px] border border-border bg-surface-2 px-4 py-2">
        <Line label="Начало" value={clock(session.startedAt)} />
        {session.endsAt !== null && !paused && <Line label="Конец" value={clock(session.endsAt)} />}
        {session.plannedMinutes !== null && <Line label="Куплено" value={duration(session.plannedMinutes)} />}
        <Line label="Сыграно" value={duration(session.playedMinutes)} />
        {!unlimited && <Line label="Оплачено" value={sum(session.paid)} tone="in" />}
        {unlimited && owed !== null && <Line label="Набежало к оплате" value={sum(owed)} tone="warn" strong />}
        {session.cash > 0 && session.card > 0 && <Line label="из них картой" value={sum(session.card)} tone="muted" />}
        {session.balance > 0 && <Line label="из них с баланса" value={sum(session.balance)} tone="muted" />}
      </div>

      <SoundRow pc={pc} />

      <div className="grid grid-cols-2 gap-2">
        {session.mode !== 'unlimited' && (
          <Button variant="primary" size="lg" className="col-span-2" onClick={() => go('extend')}>
            Продлить
          </Button>
        )}
        <Button busy={busy} onClick={() => void toggle()}>
          {paused ? 'Продолжить' : 'Пауза'}
        </Button>
        <Button onClick={() => go('move')}>Пересадить</Button>
        <Button onClick={() => go('message')} disabled={!pc.online}>
          Сообщение
        </Button>
        {(rights.free || rights.fine) && session.endsAt !== null && (
          <Button onClick={() => go('adjust')} className="col-span-2">
            {rights.free && rights.fine ? 'Подарить время / штраф' : rights.free ? 'Подарить время' : 'Штраф'}
          </Button>
        )}
        {screenshots && (
          <Button onClick={() => go('screen')} disabled={!pc.online}>
            Экран
          </Button>
        )}
        <Button variant="danger" onClick={() => go('stop')} className={screenshots ? 'col-span-2' : undefined}>
          Завершить
        </Button>
      </div>
    </>
  );
}

/** Связь компьютера: по Wi-Fi или часто обрывается — подсказка, что проверить */
function LinkNotes({ pc }: { pc: PcView }) {
  return (
    <>
      {pc.online && pc.net === 'wifi' && <Note>Подключён по Wi-Fi — связь может обрываться. Надёжнее сетевой кабель.</Note>}
      {pc.drops >= MANY_DROPS && <Note tone="warn">Сегодня связь с компьютером обрывалась {pc.drops} раз — проверьте сетевой кабель и роутер. Когда именно — История → «Связь».</Note>}
    </>
  );
}

/* ---------- Сессии нет ---------- */

function IdleCard({ pc, hasShift, goShift, go, onClose }: { pc: PcView; hasShift: boolean; goShift: () => void; go: (v: View) => void; onClose: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [power, setPower] = useState<'reboot' | 'shutdown' | null>(null);
  const [sell, setSell] = useState<'booking' | 'other' | null>(null);
  const { serverNow } = useHall();

  const cancelBooking = (id: number) =>
    run(async () => {
      await post(`/bookings/${id}/cancel`);
      toast.ok('Бронь снята');
      await refresh();
    });

  const setService = (on: boolean) =>
    run(async () => {
      await post(`/pcs/${pc.id}/service`, { on });
      toast.ok(on ? `${pc.name}: на обслуживании` : `${pc.name}: снова в работе`);
      await refresh();
    });

  const wake = () =>
    run(async () => {
      await post(`/pcs/${pc.id}/wake`);
      toast.ok(`${pc.name}: сигнал на включение отправлен — загрузка занимает минуту-две`);
    });

  // Выключенный компьютер, который можно включить по сети: продажа времени сама разбудит его и дождётся подключения
  const canWake = pc.status === 'offline' && pc.paired && !!pc.mac && !pc.wifiRefused;

  const sendPower = (action: 'reboot' | 'shutdown') =>
    run(async () => {
      const { delivered } = await post<{ delivered: boolean }>(`/pcs/${pc.id}/power`, { action });
      setPower(null);
      if (!delivered) throw new Error(`${pc.name} не ответил на команду`);
      toast.ok(action === 'reboot' ? `${pc.name}: перезагружается` : `${pc.name}: выключается`);
    });

  return (
    <>
      <LinkNotes pc={pc} />
      {pc.status === 'service' ? (
        <>
          <Note tone="warn">Компьютер на обслуживании: гостям его не продают, пока вы не вернёте его в работу.</Note>
          <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={() => void setService(false)}>
            Вернуть в работу
          </Button>
        </>
      ) : canWake ? (
        <>
          <Note>Компьютер выключен. Включить его можно по сети: кнопка ниже, а продажа времени сама разбудит его и подождёт подключения до полутора минут.</Note>
          <Button size="lg" className="w-full" busy={busy} onClick={() => void wake()}>
            Включить по сети
          </Button>
          {hasShift ? <PurchaseForm pc={pc} onDone={onClose} /> : <Note tone="warn">Смена закрыта: чтобы продавать время, откройте смену.</Note>}
        </>
      ) : pc.status === 'offline' ? (
        <Note tone={pc.paired ? 'warn' : 'muted'}>
          {pc.wifiRefused
            ? 'Компьютер подключается по Wi-Fi, а касса принимает компьютеры только по кабелю. Подключите сетевой кабель — компьютер подключится сам. Разрешить Wi-Fi может администратор: Настройки → Клуб → «Сеть зала».'
            : pc.paired
              ? 'Компьютер не на связи: он выключен или программа Tillo на нём не запущена. Время продать нельзя, пока он не подключится.'
              : 'Программа Tillo на этом компьютере ещё не подключена к кассе. Код подключения выдаёт администратор: Настройки → Компьютеры.'}
        </Note>
      ) : !hasShift ? (
        <>
          <Note tone="warn">Смена закрыта. Чтобы продавать время, откройте смену — деньги запишутся в неё.</Note>
          <Button
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => {
              onClose();
              goShift();
            }}
          >
            Открыть смену
          </Button>
        </>
      ) : pc.reservation && sell === null ? (
        <>
          <Note tone="warn">
            Забронирован с {clock(pc.reservation.from)} до {clock(pc.reservation.to)} на «{pc.reservation.guestName}»{pc.reservation.phone ? `, ${pc.reservation.phone}` : ''}. Чужих гостей касса сюда не пустит.
          </Note>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="primary" size="lg" className="col-span-2" onClick={() => setSell('booking')}>
              Гость пришёл — посадить
            </Button>
            <Button onClick={() => setSell('other')}>Посадить другого</Button>
            <Button variant="danger" busy={busy} onClick={() => void cancelBooking(pc.reservation!.id)}>
              Снять бронь
            </Button>
          </div>
        </>
      ) : (
        <>
          {!pc.reservation && pc.nextBooking && (
            <Note>
              Дальше бронь: «{pc.nextBooking.guestName}» с {clock(pc.nextBooking.from)}. Продайте время так, чтобы оно закончилось до этого часа
              {Math.max(0, Math.floor((pc.nextBooking.from - serverNow()) / 60_000)) > 0 ? ` — осталось ${duration(Math.floor((pc.nextBooking.from - serverNow()) / 60_000))}` : ''}.
            </Note>
          )}
          {sell === 'other' && <Note tone="warn">Вы сажаете другого гостя, хотя компьютер забронирован: бронь останется, но гостю по брони придётся ждать.</Note>}
          <PurchaseForm pc={pc} onDone={onClose} booking={sell === 'booking' ? pc.reservation ?? undefined : undefined} override={sell === 'other'} />
        </>
      )}

      {pc.status !== 'service' && (
        <div className="border-t border-border pt-4">
          <div className="mb-2 text-[13px] font-medium text-muted">Компьютер</div>
          <div className="grid grid-cols-2 gap-2">
            <Button size="sm" busy={busy} onClick={() => void setService(true)}>
              На обслуживание
            </Button>
            <Button size="sm" disabled={!pc.online} onClick={() => go('message')}>
              Сообщение
            </Button>
            <Button size="sm" disabled={!pc.online} onClick={() => setPower('reboot')}>
              Перезагрузить
            </Button>
            <Button size="sm" disabled={!pc.online} onClick={() => setPower('shutdown')}>
              Выключить
            </Button>
            {data?.screenshots && (
              <Button size="sm" className="col-span-2" disabled={!pc.online} onClick={() => go('screen')}>
                Экран
              </Button>
            )}
          </div>
        </div>
      )}

      {power && (
        <Confirm
          title={power === 'reboot' ? `Перезагрузить ${pc.name}?` : `Выключить ${pc.name}?`}
          text="Несохранённое на этом компьютере пропадёт."
          confirmLabel={power === 'reboot' ? 'Перезагрузить' : 'Выключить'}
          danger
          busy={busy}
          onConfirm={() => void sendPower(power)}
          onCancel={() => setPower(null)}
        />
      )}
    </>
  );
}

/* ---------- Пересадка ---------- */

function MoveForm({ pc, session, onDone, onCancel }: { pc: PcView; session: SessionView; onDone: () => void; onCancel: () => void }) {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [to, setTo] = useState<number | null>(null);
  const free = (data?.pcs ?? []).filter((p) => p.zone === pc.zone && p.status === 'free');

  const submit = () =>
    run(async () => {
      const moved = await post<SessionView>(`/sessions/${session.id}/move`, { toPcId: to });
      toast.ok(`Гость пересажен: ${pc.name} → ${moved.pcName}`);
      await refresh();
      onDone();
    });

  return (
    <>
      <Note>Оставшееся время и оплата переезжают вместе с гостем. Пересадка — в пределах зоны «{zoneName(pc.zone)}»; в другую зону — завершите сессию и начните новую.</Note>
      {free.length === 0 ? (
        <Note tone="warn">В этой зоне сейчас нет свободных компьютеров на связи.</Note>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {free.map((p) => (
            <Chip key={p.id} active={to === p.id} onClick={() => setTo(p.id)}>
              {p.name}
            </Chip>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onCancel}>
          Назад
        </Button>
        <Button className="flex-[2]" variant="primary" disabled={to === null} busy={busy} onClick={() => void submit()}>
          Пересадить
        </Button>
      </div>
    </>
  );
}

/* ---------- Сообщение на экран ---------- */

const READY_TEXTS = ['Осталось 5 минут', 'Подойдите к администратору', 'Потише, пожалуйста'];

function MessageForm({ pc, onDone }: { pc: PcView; onDone: () => void }) {
  const toast = useToast();
  const { busy, run } = useAction();
  const [text, setText] = useState('');

  const send = () =>
    run(async () => {
      const { delivered } = await post<{ delivered: boolean }>(`/pcs/${pc.id}/message`, { text });
      if (!delivered) throw new Error(`${pc.name} не ответил — сообщение не показано`);
      toast.ok(`${pc.name}: сообщение на экране`);
      onDone();
    });

  return (
    <>
      <Field label="Текст на экране гостя">
        <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={300} placeholder="Что показать" autoFocus />
      </Field>
      <div className="flex flex-wrap gap-2">
        {READY_TEXTS.map((t) => (
          <Chip key={t} active={text === t} onClick={() => setText(t)}>
            {t}
          </Chip>
        ))}
      </div>
      <div className="flex gap-2">
        <Button className="flex-1" onClick={onDone}>
          Назад
        </Button>
        <Button className="flex-[2]" variant="primary" disabled={!text.trim()} busy={busy} onClick={() => void send()}>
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
function SoundRow({ pc }: { pc: PcView }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const sound = pc.reported?.sound;
  const now = sound === undefined ? null : sound === null ? 'нет звукового устройства' : sound.muted ? 'выключен' : `${sound.volume}%`;

  const mute = (muted: boolean) =>
    run(async () => {
      await post(`/pcs/${pc.id}/sound`, { muted });
      toast.ok(muted ? `${pc.name}: звук выключен до конца сессии` : `${pc.name}: звук включён`);
      await refresh();
    });
  const level = (value: number) =>
    run(async () => {
      const { delivered } = await post<{ delivered: boolean }>(`/pcs/${pc.id}/volume`, { level: value });
      if (!delivered) throw new Error(`${pc.name} не ответил — громкость не изменилась`);
      toast.ok(`${pc.name}: громкость ${value}%`);
      await refresh();
    });

  return (
    <div className="space-y-2 rounded-[12px] border border-border bg-surface-2 px-4 py-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold text-muted">Звук</span>
        {now && <span className="text-[13px] text-muted">на компьютере: {now}</span>}
      </div>
      <Button size="sm" className="w-full" variant={pc.muted ? 'primary' : undefined} busy={busy} disabled={!pc.online} onClick={() => void mute(!pc.muted)}>
        {pc.muted ? 'Включить звук' : 'Выключить звук до конца сессии'}
      </Button>
      {!pc.muted && (
        <div className="grid grid-cols-4 gap-2">
          {LEVELS.map((v) => (
            <Chip key={v} active={!!sound && !sound.muted && sound.volume === v} onClick={() => (pc.online && !busy ? void level(v) : undefined)}>
              {v}%
            </Chip>
          ))}
        </div>
      )}
      {pc.muted && <div className="text-[12px] text-muted">Выключен до конца сессии: включит гость — компьютер выключит снова.</div>}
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
function ScreenShot({ pc, onDone }: { pc: PcView; onDone: () => void }) {
  const [shot, setShot] = useState<Shot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setShot(await post<Shot>(`/pcs/${pc.id}/screenshot`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
  }, [pc.id]);

  return (
    <>
      <BackLink onClick={onDone} />
      <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[12px] border border-border bg-surface-2">
        {shot ? (
          <img src={`data:${shot.mime};base64,${shot.data}`} alt={`Экран ${pc.name}`} className={cn('size-full object-contain', loading && 'opacity-50')} />
        ) : (
          <span className="text-sm text-muted">{loading ? 'Снимаем экран…' : 'Снимка нет'}</span>
        )}
      </div>
      {error && <Note tone="warn">{error}</Note>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] text-muted">{shot ? `Снимок в ${clock(shot.at)}` : ''}</span>
        <Button busy={loading} disabled={!pc.online} onClick={() => void load()}>
          Обновить
        </Button>
      </div>
      <Note>Игра на весь экран иногда выходит на снимке чёрной — это ограничение Windows, на компьютере всё в порядке.</Note>
    </>
  );
}
