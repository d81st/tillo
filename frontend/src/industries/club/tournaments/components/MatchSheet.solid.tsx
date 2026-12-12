/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { todayISO } from '../../../../shared/format';
import { createLiveQuery } from '../../../../solid/shared/hooks';
import { Button, Chips, Field, NumberStepper, Sheet, SheetActions, formRow, useAction, useConfirm, useFormError } from '../../../../solid/shared/ui';
import DatePicker from '../../../../solid/shared/DatePicker.solid';
import TimePicker from '../../../../solid/shared/TimePicker.solid';
import { Input } from '../../../../solid/components/ui/parts.solid';
import * as stationsApi from '../../stations/stations.api';
import type { Station } from '../../stations/stations.types';
import { localParts, roundName, teamMap } from '../tournaments.model';
import type { Match, TournamentDetail } from '../tournaments.types';
import * as tournamentsApi from '../tournaments.api';

/** Матч (как MatchSheet.tsx): счёт, кто прошёл (при ничьей), MVP; когда и на каких точках играют */
export default function MatchSheet(props: { t: TournamentDetail; match: Match; onClose: () => void; onDone: (t: TournamentDetail) => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const t = props.t;
  const match = props.match;
  const byId = teamMap(t.teams);
  const a = byId.get(match.team1Id ?? 0);
  const b = byId.get(match.team2Id ?? 0);
  const [s1, setS1] = createSignal(String(match.score1 ?? 0));
  const [s2, setS2] = createSignal(String(match.score2 ?? 0));
  const [winner, setWinner] = createSignal<number | null>(match.winnerId);
  const [mvp, setMvp] = createSignal(match.mvp);
  const [note, setNote] = createSignal(match.note);
  const sch = match.scheduledAt ? localParts(match.scheduledAt) : null;
  const [date, setDate] = createSignal(sch?.date ?? todayISO());
  const [time, setTime] = createSignal(sch?.time ?? '');
  const [stationIds, setStationIds] = createSignal<number[]>([...match.stationIds]);
  const [minutes, setMinutes] = createSignal(match.durationMin || 60);
  const stations = createLiveQuery({ fetch: () => stationsApi.listStations<Station[]>() });
  const tie = () => Number(s1()) === Number(s2());
  const form = useFormError(() => [['winnerId', tie() && winner() !== match.team1Id && winner() !== match.team2Id && 'Ничья — выберите, кто проходит дальше']]);
  const running = t.status === 'running';
  const title = `${roundName(match.round, t.rounds)}: ${a?.name ?? '—'} — ${b?.name ?? '—'}`;

  async function save() {
    if (!form.valid()) return;
    const r = await run(
      () => tournamentsApi.saveResult(t.id, match.id, { score1: Number(s1()), score2: Number(s2()), winnerId: tie() ? (winner() ?? undefined) : undefined, mvp: mvp().trim(), note: note().trim() }),
      { success: match.round === t.rounds ? 'Финал сыгран — турнир завершён' : 'Результат записан', onError: form.handle },
    );
    if (r) props.onDone(r);
  }
  async function saveSchedule() {
    const r = await run(() => tournamentsApi.schedule(t.id, match.id, { scheduledAt: time() ? new Date(`${date()}T${time()}:00`).toISOString() : null, stationIds: stationIds(), minutes: minutes() }), {
      success: time() && stationIds().length ? 'Точки заняты бронью на время матча' : 'Расписание матча сохранено',
      onError: form.handle,
    });
    if (r) props.onDone(r);
  }
  async function reset() {
    const ok = await confirm({ title: 'Сбросить результат матча?', message: 'Счёт сотрётся, победитель уйдёт из следующего матча.', confirmText: 'Сбросить', danger: true });
    if (!ok.ok) return;
    const r = await run(() => tournamentsApi.resetResult(t.id, match.id), { success: 'Результат сброшен' });
    if (r) props.onDone(r);
  }

  return (
    <Sheet
      title={title}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={match.winnerId ? 'Исправить результат' : 'Записать результат'} tone="success" onPrimary={save} loading={pending()} />}
    >
      <div class={formRow}>
        <Field label={a?.name ?? 'Сторона 1'}>
          <NumberStepper value={s1()} onChange={setS1} min={0} max={999} label={`Счёт: ${a?.name ?? 'сторона 1'}`} />
        </Field>
        <Field label={b?.name ?? 'Сторона 2'}>
          <NumberStepper value={s2()} onChange={setS2} min={0} max={999} label={`Счёт: ${b?.name ?? 'сторона 2'}`} />
        </Field>
      </div>
      <Show when={tie()}>
        <Field label="Ничья — кто проходит дальше?" error={form.of('winnerId')} hint="Например, решила серия пенальти или дополнительная карта">
          <Chips value={winner()} onChange={setWinner} options={[a, b].filter((x) => !!x).map((x) => ({ value: x!.id, label: x!.name }))} />
        </Field>
      </Show>
      <Field label="MVP матча" error={form.of('mvp')}>
        <Input type="text" value={mvp()} maxLength={60} placeholder="Ник лучшего игрока" onInput={(e) => setMvp(e.currentTarget.value)} />
      </Field>
      <Field label="Заметка" error={form.of('note')}>
        <Input type="text" value={note()} maxLength={300} placeholder="Серия пенальти 4:3, карта Mirage…" onInput={(e) => setNote(e.currentTarget.value)} />
      </Field>
      <Show when={match.winnerId !== null}>
        <Button tone="ghost" size="sm" icon="undo" onClick={() => void reset()} disabled={pending()}>
          Сбросить результат
        </Button>
      </Show>

      <Show when={running}>
        <section class="mt-2 flex flex-col gap-2.5 border-t border-border pt-3">
          <b class="text-[15px]">Когда и где играют</b>
          <div class={formRow}>
            <Field label="Дата">
              <DatePicker value={date()} onChange={setDate} ariaLabel="Дата матча" />
            </Field>
            <Field label="Время">
              <TimePicker value={time()} onChange={setTime} ariaLabel="Время матча" />
            </Field>
          </div>
          <Field label="Сколько минут заняты точки" hint="На это время точки появятся в бронях, и другого гостя туда не посадят">
            <NumberStepper value={String(minutes())} onChange={(v) => setMinutes(Number(v) || 60)} min={15} max={720} step={15} label="Длительность матча, минут" />
          </Field>
          <Show when={(stations.data() ?? []).length > 0}>
            <Field label="Точки" error={form.of('stationIds')}>
              <div class="flex flex-wrap gap-1.5">
                <For each={stations.data() ?? []}>
                  {(s) => {
                    const on = () => stationIds().includes(s.id);
                    return (
                      <button
                        type="button"
                        aria-pressed={on()}
                        onClick={() => setStationIds((xs) => (on() ? xs.filter((x) => x !== s.id) : [...xs, s.id]))}
                        class={on() ? 'min-h-[40px] rounded-full border border-primary bg-primary px-3 text-[14px] text-primary-foreground' : 'min-h-[40px] rounded-full border border-border px-3 text-[14px]'}
                      >
                        {s.name}
                      </button>
                    );
                  }}
                </For>
              </div>
            </Field>
          </Show>
          <Button tone="secondary" size="sm" icon="calendar" onClick={() => void saveSchedule()} disabled={pending()} class="self-start">
            Сохранить время и точки
          </Button>
        </section>
      </Show>
    </Sheet>
  );
}
