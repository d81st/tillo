import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../shared/api';
import { del, post, put } from '../../shared/api';
import { clock, toInt, zoneName } from '../../shared/format';
import { useHall, useTick, zonesOf } from '../../shared/hall';
import type { PcImportResult, PcView } from '../../shared/types';
import { useCashierAddress } from './useCashierAddress';
import { Button, Card, cn, Confirm, Empty, Field, Input, Note, Panel, Segmented, useAction, useToast } from '../../shared/ui';

/** Компьютеры зала: добавить, назвать, выдать код подключения программе на ПК, убрать */

interface PairCode {
  pc: string;
  code: string;
  expiresAt: number;
}

export function PcsTab() {
  const { data, refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const pcs = data?.pcs ?? [];
  const zones = zonesOf(pcs).filter(Boolean);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<PcView | null>(null);
  const [removing, setRemoving] = useState<PcView | null>(null);
  const [code, setCode] = useState<PairCode | null>(null);
  const { serverNow } = useHall();
  const limit = data?.updateReminderDays ?? 75;
  const daysSince = (at: number | null) => (at === null ? null : Math.floor((serverNow() - at) / 86_400_000));
  const stale = pcs.filter((p) => (daysSince(p.winUpdateAt) ?? 0) > limit);

  const newCode = (pc: PcView) =>
    run(async () => {
      const out = await post<{ code: string; expiresAt: number }>(`/pcs/${pc.id}/code`);
      setCode({ pc: pc.name, ...out });
    });

  const remove = (pc: PcView) =>
    run(async () => {
      await del(`/pcs/${pc.id}`);
      setRemoving(null);
      toast.ok(`${pc.name} убран из зала`);
      await refresh();
    });

  return (
    <>
      {stale.length > 0 && (
        <Note tone="warn">
          Пора обновить Windows: {stale.length === 1 ? `${stale[0].name} не обновлялся` : `${stale.length} компьютеров не обновлялись`} больше {limit} дней ({stale.slice(0, 5).map((p) => `${p.name} — ${daysSince(p.winUpdateAt)} дн.`).join(', ')}
          {stale.length > 5 ? '…' : ''}). Обновления ставятся ночью, когда открыто окно обновления (на ПК: TilloPc.exe --updates window, утром --updates hold); сначала — на одном ПК с играми и античитом.
        </Note>
      )}
      <Card
        title={`Компьютеры · ${pcs.length}`}
        action={
          <div className="flex gap-1.5">
            <Button size="sm" onClick={() => setImporting(true)}>
              Загрузить список
            </Button>
            <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
              Добавить
            </Button>
          </div>
        }
      >
        {pcs.length === 0 ? (
          <Empty title="Компьютеров пока нет" text="Добавьте компьютеры зала — по одному или сразу несколько. Потом на каждом вводится код подключения из кассы." />
        ) : (
          <ul className="divide-y divide-border">
            {pcs.map((pc) => (
              <li key={pc.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <div className="min-w-0 flex-1 basis-40">
                  <div className="truncate text-sm font-bold">{pc.name}</div>
                  <div className="text-[12px] text-muted">
                    {zoneName(pc.zone)}
                    {pc.mac ? ` · ${pc.mac}` : ''}
                    {pc.winVersion ? ` · Windows ${pc.winVersion}${pc.winUpdateAt !== null ? `, обновлён ${daysSince(pc.winUpdateAt)} дн. назад` : ''}` : ''} ·{' '}
                    <span className={cn(pc.online ? 'text-in' : pc.paired ? 'text-warn' : 'text-faint')}>{pc.online ? 'на связи' : pc.paired ? 'подключён, сейчас не на связи' : 'программа не подключена'}</span>
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" busy={busy} onClick={() => void newCode(pc)}>
                    {pc.paired ? 'Новый код' : 'Код'}
                  </Button>
                  <Button size="sm" onClick={() => setEditing(pc)}>
                    Изменить
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(pc)}>
                    Убрать
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {importing && <ImportPanel onClose={() => setImporting(false)} />}
      {adding && <AddPanel zones={zones} onClose={() => setAdding(false)} onCode={setCode} />}
      {editing && <EditPanel pc={editing} zones={zones} onClose={() => setEditing(null)} />}
      {code && <CodePanel code={code} onClose={() => setCode(null)} />}
      {removing && (
        <Confirm
          title={`Убрать ${removing.name}?`}
          text="Компьютер исчезнет с карты зала, программа на нём отключится от кассы. История его сессий останется."
          confirmLabel="Убрать"
          danger
          busy={busy}
          onConfirm={() => void remove(removing)}
          onCancel={() => setRemoving(null)}
        />
      )}
    </>
  );
}

function ZoneField({ value, onChange, zones }: { value: string; onChange: (v: string) => void; zones: string[] }) {
  return (
    <Field label="Зона" hint="Например, «Общий» или «VIP». У зоны может быть своя цена часа">
      <Input value={value} onChange={(e) => onChange(e.target.value)} maxLength={30} list="hall-zones" placeholder="Без зоны" />
      <datalist id="hall-zones">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
    </Field>
  );
}

function AddPanel({ zones, onClose, onCode }: { zones: string[]; onClose: () => void; onCode: (c: PairCode) => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [many, setMany] = useState<'one' | 'many'>('one');
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState('ПК');
  const [from, setFrom] = useState('1');
  const [to, setTo] = useState('10');
  const [zone, setZone] = useState(zones[0] ?? '');
  const count = Math.max(0, toInt(to) - toInt(from) + 1);
  const okMany = prefix.trim() && toInt(from) >= 1 && count >= 1 && count <= 100;

  const add = () =>
    run(async () => {
      if (many === 'one') {
        const out = await post<{ code: string; expiresAt: number }>('/pcs', { name, zone });
        await refresh();
        onClose();
        onCode({ pc: name.trim(), ...out });
        return;
      }
      let added = 0;
      try {
        for (let i = toInt(from); i <= toInt(to); i++) {
          await post('/pcs', { name: `${prefix.trim()} ${i}`, zone });
          added++;
        }
      } finally {
        await refresh();
        if (added) toast.ok(`Добавлено компьютеров: ${added}`);
      }
      onClose();
    });

  return (
    <Panel
      title="Новый компьютер"
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={many === 'one' ? !name.trim() : !okMany} busy={busy} onClick={() => void add()}>
          {many === 'one' ? 'Добавить и показать код' : `Добавить ${count || ''}`}
        </Button>
      }
    >
      <div className="space-y-4">
        <Segmented
          value={many}
          onChange={setMany}
          options={[
            { value: 'one' as const, label: 'Один' },
            { value: 'many' as const, label: 'Несколько сразу' },
          ]}
        />
        {many === 'one' ? (
          <Field label="Название" hint="Как на табличке у компьютера">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="ПК 1" autoFocus />
          </Field>
        ) : (
          <>
            <Field label="Название без номера">
              <Input value={prefix} onChange={(e) => setPrefix(e.target.value)} maxLength={30} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Номера с">
                <Input inputMode="numeric" className="num" value={from} onChange={(e) => setFrom(e.target.value.replace(/\D/g, '').slice(0, 3))} />
              </Field>
              <Field label="по">
                <Input inputMode="numeric" className="num" value={to} onChange={(e) => setTo(e.target.value.replace(/\D/g, '').slice(0, 3))} />
              </Field>
            </div>
            <Note>{okMany ? `Появятся: ${prefix.trim()} ${toInt(from)} … ${prefix.trim()} ${toInt(to)}. Код подключения для каждого берётся здесь же, когда будете ставить программу.` : 'За один раз — от 1 до 100 компьютеров.'}</Note>
          </>
        )}
        <ZoneField value={zone} onChange={setZone} zones={zones} />
      </div>
    </Panel>
  );
}

/** Загрузка списка из другой программы (GameClass и др.): вставили таблицу, посмотрели, что произойдёт, загрузили */
function ImportPanel({ onClose }: { onClose: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<PcImportResult | null>(null);
  const [error, setError] = useState('');

  const check = () =>
    run(async () => {
      setError('');
      try {
        setPreview(await post<PcImportResult>('/pcs/import', { text, dryRun: true }));
      } catch (e) {
        setPreview(null);
        setError(e instanceof ApiError ? e.message : 'Не получилось разобрать список');
      }
    });

  const load = () =>
    run(async () => {
      const out = await post<PcImportResult>('/pcs/import', { text });
      toast.ok(`Добавлено: ${out.added}, обновлено: ${out.updated}`);
      await refresh();
      onClose();
    });

  return (
    <Panel
      title="Загрузить список компьютеров"
      subtitle="Из GameClass или таблицы"
      onClose={onClose}
      wide
      footer={
        preview && preview.problems === 0 ? (
          <Button variant="primary" size="lg" className="w-full" busy={busy} onClick={() => void load()}>
            Загрузить: добавить {preview.added}, обновить {preview.updated}
          </Button>
        ) : (
          <Button variant="primary" size="lg" className="w-full" disabled={!text.trim()} busy={busy} onClick={() => void check()}>
            Посмотреть, что получится
          </Button>
        )
      }
    >
      <div className="space-y-4">
        <Field label="Список" hint="По строке на компьютер: название, зона, MAC — через табуляцию, «;» или «,». Можно вставить столбцы из Excel. Число «7» станет «ПК 7»; IP-адреса пропускаются.">
          <textarea
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPreview(null);
            }}
            rows={9}
            spellCheck={false}
            placeholder={'7;VIP-1;AA:BB:CC:DD:EE:07\n8;General;AA:BB:CC:DD:EE:08'}
            className="num w-full rounded-[10px] border border-border bg-surface-2 px-3 py-2 text-[14px] outline-none placeholder:text-faint focus:border-accent"
          />
        </Field>
        {error && <Note tone="warn">{error}</Note>}
        {preview && (
          <div className="overflow-hidden rounded-[10px] border border-border">
            <table className="w-full text-[13px]">
              <tbody className="divide-y divide-border">
                {preview.lines.map((l) => (
                  <tr key={l.line} className={l.problem ? 'bg-out-soft' : ''}>
                    <td className="px-3 py-1.5 font-semibold">{l.name || '—'}</td>
                    <td className="px-2 py-1.5 text-muted">{l.zone || 'без зоны'}</td>
                    <td className="num px-2 py-1.5 text-[12px] text-muted">{l.mac}</td>
                    <td className={cn('px-3 py-1.5 text-right', l.problem ? 'text-out' : l.action === 'add' ? 'text-in' : 'text-muted')}>
                      {l.problem || (l.action === 'add' ? 'новый' : 'обновится')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {preview && preview.problems > 0 && <Note tone="warn">Исправьте строки с ошибками или уберите их — потом снова нажмите «Посмотреть».</Note>}
        {preview && preview.problems === 0 && <Note>Новые компьютеры появятся без кода подключения: код берётся кнопкой «Код» у каждого, когда вы ставите на него программу. У уже заведённых обновятся зона и MAC.</Note>}
      </div>
    </Panel>
  );
}

function EditPanel({ pc, zones, onClose }: { pc: PcView; zones: string[]; onClose: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [name, setName] = useState(pc.name);
  const [zone, setZone] = useState(pc.zone);
  const [mac, setMac] = useState(pc.mac);

  const save = () =>
    run(async () => {
      await put(`/pcs/${pc.id}`, { name, zone, mac });
      toast.ok('Сохранено');
      await refresh();
      onClose();
    });

  return (
    <Panel
      title={pc.name}
      subtitle="Название и зона"
      onClose={onClose}
      footer={
        <Button variant="primary" size="lg" className="w-full" disabled={!name.trim()} busy={busy} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label="Название">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} />
        </Field>
        <ZoneField value={zone} onChange={setZone} zones={zones} />
        <Field label="Сетевой адрес (MAC)" hint="Нужен, чтобы включать компьютер по сети. Необязательно: AA:BB:CC:DD:EE:FF">
          <Input value={mac} onChange={(e) => setMac(e.target.value)} maxLength={20} placeholder="AA:BB:CC:DD:EE:FF" className="num" />
        </Field>
        {pc.session && <Note tone="warn">На компьютере идёт сессия: зону можно сменить, когда она закончится.</Note>}
      </div>
    </Panel>
  );
}

function CodePanel({ code, onClose }: { code: PairCode; onClose: () => void }) {
  useTick(1000);
  const address = useCashierAddress();
  const { serverNow, data } = useHall();
  const left = Math.max(0, Math.ceil((code.expiresAt - serverNow()) / 1000));
  const online = data?.pcs.find((p) => p.name === code.pc)?.online ?? false;
  // Новый код могли взять для компьютера, который уже на связи, — тогда «подключён» ничего не значит
  const [wasOnline] = useState(online);
  const paired = online && !wasOnline;

  // Программа на компьютере подключилась — код больше не нужен
  // onClose у родителя новый на каждую перерисовку (а она — каждые две секунды), поэтому держим его в ref:
  // иначе отсчёт начинался бы заново и панель не закрылась бы никогда
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!paired) return;
    const t = setTimeout(() => close.current(), 2500);
    return () => clearTimeout(t);
  }, [paired]);

  return (
    <Panel title={`Код для ${code.pc}`} subtitle="Подключение программы на компьютере" onClose={onClose}>
      <div className="space-y-4">
        <div className={cn('rounded-[14px] border px-4 py-6 text-center', paired ? 'border-in/40 bg-in-soft' : left > 0 ? 'border-accent/30 bg-accent-soft' : 'border-border bg-surface-2')}>
          {paired ? (
            <div className="text-xl font-extrabold text-in">Компьютер подключён</div>
          ) : (
            <>
              <div className={cn('num text-5xl leading-none font-bold tracking-[0.12em]', left === 0 && 'text-faint line-through')}>
                {code.code.slice(0, 3)} {code.code.slice(3)}
              </div>
              <div className="mt-3 text-[13px] text-muted">{left > 0 ? `Действует до ${clock(code.expiresAt)} — ещё ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Код устарел — возьмите новый'}</div>
            </>
          )}
        </div>
        <Note>
          На компьютере «{code.pc}» запустите программу Tillo, укажите адрес кассы <span className="num font-semibold text-foreground">{address}</span> и введите этот код. Код одноразовый: после подключения компьютер запоминает свой ключ.
        </Note>
      </div>
    </Panel>
  );
}
