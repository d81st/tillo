import { useState } from 'react';
import { todayISO } from '../../../../shared/format';
import { usePolling } from '../../../../shared/hooks';
import { Button, Chips, Field, NumberStepper, Sheet, SheetActions, formRow, useAction, useConfirm, useFormError } from '../../../../shared/ui';
import DatePicker from '../../../../shared/DatePicker';
import TimePicker from '../../../../shared/TimePicker';
import { Input } from '@/components/ui/input';
import { stationsApi, type Station } from '../../stations';
import { localParts, roundName, teamMap } from '../tournaments.model';
import type { Match, TournamentDetail } from '../tournaments.types';
import * as tournamentsApi from '../tournaments.api';

/** Матч: счёт, кто прошёл (при ничьей), MVP; когда и на каких точках играют */
export default function MatchSheet({ t, match, onClose, onDone }: { t: TournamentDetail; match: Match; onClose: () => void; onDone: (t: TournamentDetail) => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const byId = teamMap(t.teams);
  const a = byId.get(match.team1Id ?? 0);
  const b = byId.get(match.team2Id ?? 0);
  const [s1, setS1] = useState(String(match.score1 ?? 0));
  const [s2, setS2] = useState(String(match.score2 ?? 0));
  const [winner, setWinner] = useState<number | null>(match.winnerId);
  const [mvp, setMvp] = useState(match.mvp);
  const [note, setNote] = useState(match.note);
  const sch = match.scheduledAt ? localParts(match.scheduledAt) : null;
  const [date, setDate] = useState(sch?.date ?? todayISO());
  const [time, setTime] = useState(sch?.time ?? '');
  const [stationIds, setStationIds] = useState<number[]>(match.stationIds);
  const [minutes, setMinutes] = useState(match.durationMin || 60);
  const stations = usePolling(() => stationsApi.listStations<Station[]>(), 0);
  const tie = Number(s1) === Number(s2);
  const form = useFormError([['winnerId', tie && winner !== match.team1Id && winner !== match.team2Id && 'Ничья — выберите, кто проходит дальше']]);
  const running = t.status === 'running';
  const title = `${roundName(match.round, t.rounds)}: ${a?.name ?? '—'} — ${b?.name ?? '—'}`;

  async function save() {
    if (!form.valid()) return;
    const r = await run(
      () => tournamentsApi.saveResult(t.id, match.id, { score1: Number(s1), score2: Number(s2), winnerId: tie ? (winner ?? undefined) : undefined, mvp: mvp.trim(), note: note.trim() }),
      { success: match.round === t.rounds ? 'Финал сыгран — турнир завершён' : 'Результат записан', onError: form.handle },
    );
    if (r) onDone(r);
  }
  async function saveSchedule() {
    const r = await run(() => tournamentsApi.schedule(t.id, match.id, { scheduledAt: time ? new Date(`${date}T${time}:00`).toISOString() : null, stationIds, minutes }), {
      success: time && stationIds.length ? 'Точки заняты бронью на время матча' : 'Расписание матча сохранено',
      onError: form.handle,
    });
    if (r) onDone(r);
  }
  async function reset() {
    const ok = await confirm({ title: 'Сбросить результат матча?', message: 'Счёт сотрётся, победитель уйдёт из следующего матча.', confirmText: 'Сбросить', danger: true });
    if (!ok.ok) return;
    const r = await run(() => tournamentsApi.resetResult(t.id, match.id), { success: 'Результат сброшен' });
    if (r) onDone(r);
  }

  return (
    <Sheet title={title} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={match.winnerId ? 'Исправить результат' : 'Записать результат'} tone="success" onPrimary={save} loading={pending} />}>
      <div className={formRow}>
        <Field label={a?.name ?? 'Сторона 1'}>
          <NumberStepper value={s1} onChange={setS1} min={0} max={999} label={`Счёт: ${a?.name ?? 'сторона 1'}`} />
        </Field>
        <Field label={b?.name ?? 'Сторона 2'}>
          <NumberStepper value={s2} onChange={setS2} min={0} max={999} label={`Счёт: ${b?.name ?? 'сторона 2'}`} />
        </Field>
      </div>
      {tie && (
        <Field label="Ничья — кто проходит дальше?" error={form.of('winnerId')} hint="Например, решила серия пенальти или дополнительная карта">
          <Chips value={winner} onChange={setWinner} options={[a, b].filter((x) => !!x).map((x) => ({ value: x!.id, label: x!.name }))} />
        </Field>
      )}
      <Field label="MVP матча" error={form.of('mvp')}>
        <Input type="text" value={mvp} maxLength={60} placeholder="Ник лучшего игрока" onChange={(e) => setMvp(e.target.value)} />
      </Field>
      <Field label="Заметка" error={form.of('note')}>
        <Input type="text" value={note} maxLength={300} placeholder="Серия пенальти 4:3, карта Mirage…" onChange={(e) => setNote(e.target.value)} />
      </Field>
      {match.winnerId !== null && (
        <Button tone="ghost" size="sm" icon="undo" onClick={reset} disabled={pending}>
          Сбросить результат
        </Button>
      )}

      {running && (
        <section className="mt-2 flex flex-col gap-2.5 border-t border-border pt-3">
          <b className="text-[15px]">Когда и где играют</b>
          <div className={formRow}>
            <Field label="Дата">
              <DatePicker value={date} onChange={setDate} ariaLabel="Дата матча" />
            </Field>
            <Field label="Время">
              <TimePicker value={time} onChange={setTime} ariaLabel="Время матча" />
            </Field>
          </div>
          <Field label="Сколько минут заняты точки" hint="На это время точки появятся в бронях, и другого гостя туда не посадят">
            <NumberStepper value={String(minutes)} onChange={(v) => setMinutes(Number(v) || 60)} min={15} max={720} step={15} label="Длительность матча, минут" />
          </Field>
          {(stations.data ?? []).length > 0 && (
            <Field label="Точки" error={form.of('stationIds')}>
              <div className="flex flex-wrap gap-1.5">
                {(stations.data ?? []).map((s) => {
                  const on = stationIds.includes(s.id);
                  return (
                    <button
                      key={s.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setStationIds((xs) => (on ? xs.filter((x) => x !== s.id) : [...xs, s.id]))}
                      className={on ? 'min-h-[40px] rounded-full border border-primary bg-primary px-3 text-[14px] text-primary-foreground' : 'min-h-[40px] rounded-full border border-border px-3 text-[14px]'}
                    >
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
          <Button tone="secondary" size="sm" icon="calendar" onClick={saveSchedule} disabled={pending} className="self-start">
            Сохранить время и точки
          </Button>
        </section>
      )}
    </Sheet>
  );
}
