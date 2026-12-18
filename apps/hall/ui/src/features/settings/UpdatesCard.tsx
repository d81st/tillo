import { useCallback, useEffect, useState } from 'react';
import { get, put } from '../../shared/api';
import { Button, Card, Confirm, Note, Select, useAction, useToast } from '../../shared/ui';
import type { UpdatesInfo } from '../../shared/types';

const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} МБ`;

const stateText = (u: NonNullable<UpdatesInfo['pcs'][number]['update']>) =>
  u.state === 'staged' ? `Скачано и проверено ${u.version} — ставится при перезапуске` : u.state === 'failed' ? `Не поставилось: ${u.error ?? 'ошибка'}` : `Стоит ${u.version}`;

/**
 * Обновление программы на игровых ПК без выезда. Выпуск — два файла от сборки в папке «updates» рядом с базой кассы; касса принимает
 * только подписанные нашим ключом. Старую версию выбрать — это откат. Автоматических обновлений нет: раздача идёт только по кнопке.
 */
export function UpdatesCard() {
  const toast = useToast();
  const { busy, run } = useAction();
  const [info, setInfo] = useState<UpdatesInfo | null>(null);
  const [version, setVersion] = useState('');
  const [auto, setAuto] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const load = useCallback(() => get<UpdatesInfo>('/updates').then(setInfo).catch(toast.error), [toast]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 10_000);
    return () => clearInterval(t);
  }, [load]);

  if (!info) return null;
  const ready = info.releases.filter((r) => r.ok);
  const chosen = ready.find((r) => r.version === version);
  const rolling = info.rollout?.version ?? null;

  const start = () =>
    run(async () => {
      await put('/updates/rollout', { version, auto });
      setConfirm(false);
      toast.ok(auto ? `Раздача ${version}: свободные компьютеры обновятся сами` : `Раздача ${version} началась: компьютеры скачают её и поставят при перезапуске`);
      await load();
    });
  const stop = () =>
    run(async () => {
      await put('/updates/rollout', { version: null, auto: false });
      toast.ok('Раздача остановлена');
      await load();
    });

  return (
    <Card title="Обновление программы на ПК" className="max-w-xl">
      <div className="space-y-3 p-4">
        {!info.enabled ? (
          <Note tone="warn">В эту кассу не зашит ключ проверки выпусков — обновлять компьютеры отсюда нельзя. Ключ вносится при сборке кассы (см. docs/NEXT_STAGE.md, «Ключи»).</Note>
        ) : (
          <>
            <Note>
              Положите выпуск (файлы <span className="num">TilloPc-версия.exe</span> и <span className="num">.release.json</span> от сборки) в папку <span className="num">{info.dir}</span>. Касса проверяет подпись и целостность; неподписанное и подменённое не раздаётся. Сами компьютеры ничего не обновляют — только по вашей кнопке.
            </Note>
            {info.releases.length === 0 ? (
              <div className="text-sm text-muted">Выпусков в папке пока нет.</div>
            ) : (
              <ul className="divide-y divide-border rounded-[12px] border border-border">
                {info.releases.map((r) => (
                  <li key={r.version + r.sha256} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                    <div className="min-w-0">
                      <div className="font-bold">
                        {r.version} {rolling === r.version && <span className="ml-1 text-[12px] font-semibold text-in">раздаётся</span>}
                      </div>
                      {r.notes && <div className="text-[12px] text-muted">{r.notes}</div>}
                      {!r.ok && <div className="text-[12px] text-out">{r.problem}</div>}
                    </div>
                    <div className="num shrink-0 text-[12px] text-muted">{r.ok ? mb(r.size) : 'нельзя'}</div>
                  </li>
                ))}
              </ul>
            )}
            {ready.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <Select className="max-w-48" value={version} onChange={(e) => setVersion(e.target.value)} aria-label="Версия">
                    <option value="">Выберите версию</option>
                    {ready.map((r) => (
                      <option key={r.version} value={r.version}>
                        {r.version}
                      </option>
                    ))}
                  </Select>
                  <Button variant="primary" disabled={!chosen} onClick={() => setConfirm(true)}>
                    Раздать
                  </Button>
                  {rolling && (
                    <Button variant="ghost" busy={busy} onClick={() => void stop()}>
                      Остановить раздачу
                    </Button>
                  )}
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
                  Ставить сразу, когда компьютер свободен (иначе — при следующем включении)
                </label>
                <div className="text-[12px] text-faint">Выбрать версию старше установленной — откат на прежнюю.</div>
              </div>
            )}
            {info.pcs.length > 0 && (
              <div className="rounded-[12px] border border-border px-3 py-1 text-sm">
                {info.pcs.map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-3 py-1">
                    <span className="font-semibold">{p.name}</span>
                    <span className="num text-[12px] text-muted">
                      {p.online ? '' : 'не на связи · '}
                      {p.version || '—'}
                      {p.update ? ` · ${stateText(p.update)}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
      {confirm && chosen && (
        <Confirm
          title={`Раздать версию ${chosen.version}?`}
          text={auto ? 'Свободные компьютеры скачают её и сразу перезапустятся. Занятые — когда освободятся.' : 'Компьютеры скачают её; ставится при следующем включении или перезапуске программы.'}
          confirmLabel="Раздать"
          busy={busy}
          onConfirm={() => void start()}
          onCancel={() => setConfirm(false)}
        />
      )}
    </Card>
  );
}
