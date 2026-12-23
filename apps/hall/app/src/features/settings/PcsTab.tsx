import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { ApiError, del, post, put } from '../../shared/api';
import { clock, toInt, zoneName } from '../../shared/format';
import { useHall, useTick, zonesOf } from '../../shared/hall';
import type { PcImportResult, PcView } from '../../shared/types';
import { HardwareCard } from './HardwareCard';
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
  const pcs = () => data()?.pcs ?? [];
  const zones = () => zonesOf(pcs()).filter(Boolean);
  const [adding, setAdding] = createSignal(false);
  const [importing, setImporting] = createSignal(false);
  const [editing, setEditing] = createSignal<PcView | null>(null);
  const [removing, setRemoving] = createSignal<PcView | null>(null);
  const [code, setCode] = createSignal<PairCode | null>(null);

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
      <Card
        title={`Компьютеры · ${pcs().length}`}
        action={
          <div class="flex gap-1.5">
            <Button size="sm" onClick={() => setImporting(true)}>
              Загрузить список
            </Button>
            <Button variant="primary" size="sm" onClick={() => setAdding(true)}>
              Добавить
            </Button>
          </div>
        }
      >
        <Show when={pcs().length > 0} fallback={<Empty title="Компьютеров пока нет" text="Добавьте компьютеры зала — по одному или сразу несколько. Потом на каждом вводится код подключения из кассы." />}>
          <ul class="divide-y divide-border">
            <For each={pcs()}>
              {(pc) => (
                <li class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                  <div class="min-w-0 flex-1 basis-40">
                    <div class="truncate text-sm font-bold">{pc.name}</div>
                    <div class="text-[12px] text-muted">
                      {zoneName(pc.zone)}
                      {pc.mac ? ` · ${pc.mac}` : ''}
                      {' · '}
                      <span class={cn(pc.online ? 'text-in' : pc.paired ? 'text-warn' : 'text-faint')}>{pc.online ? 'на связи' : pc.paired ? 'подключён, сейчас не на связи' : 'программа не подключена'}</span>
                    </div>
                  </div>
                  <div class="flex gap-1.5">
                    <Button size="sm" busy={busy()} onClick={() => void newCode(pc)}>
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
              )}
            </For>
          </ul>
        </Show>
      </Card>

      <HardwareCard />

      <Show when={importing()}>
        <ImportPanel onClose={() => setImporting(false)} />
      </Show>
      <Show when={adding()}>
        <AddPanel zones={zones()} onClose={() => setAdding(false)} onCode={setCode} />
      </Show>
      <Show when={editing()} keyed>
        {(pc) => <EditPanel pc={pc} zones={zones()} onClose={() => setEditing(null)} />}
      </Show>
      <Show when={code()} keyed>
        {(c) => <CodePanel code={c} onClose={() => setCode(null)} />}
      </Show>
      <Show when={removing()} keyed>
        {(pc) => (
          <Confirm
            title={`Убрать ${pc.name}?`}
            text="Компьютер исчезнет с карты зала, программа на нём отключится от кассы. История его сессий останется."
            confirmLabel="Убрать"
            danger
            busy={busy()}
            onConfirm={() => void remove(pc)}
            onCancel={() => setRemoving(null)}
          />
        )}
      </Show>
    </>
  );
}

function ZoneField(props: { value: string; onChange: (v: string) => void; zones: string[] }) {
  return (
    <Field label="Зона" hint="Например, «Общий» или «VIP». У зоны может быть своя цена часа">
      <Input value={props.value} onValue={props.onChange} maxLength={30} list="hall-zones" placeholder="Без зоны" />
      <datalist id="hall-zones">
        <For each={props.zones}>{(z) => <option value={z} />}</For>
      </datalist>
    </Field>
  );
}

function AddPanel(props: { zones: string[]; onClose: () => void; onCode: (c: PairCode) => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [many, setMany] = createSignal<'one' | 'many'>('one');
  const [name, setName] = createSignal('');
  const [prefix, setPrefix] = createSignal('ПК');
  const [from, setFrom] = createSignal('1');
  const [to, setTo] = createSignal('10');
  const [zone, setZone] = createSignal(props.zones[0] ?? '');
  const count = () => Math.max(0, toInt(to()) - toInt(from()) + 1);
  const okMany = () => !!prefix().trim() && toInt(from()) >= 1 && count() >= 1 && count() <= 100;

  const add = () =>
    run(async () => {
      if (many() === 'one') {
        const out = await post<{ code: string; expiresAt: number }>('/pcs', { name: name(), zone: zone() });
        await refresh();
        props.onClose();
        props.onCode({ pc: name().trim(), ...out });
        return;
      }
      let added = 0;
      try {
        for (let i = toInt(from()); i <= toInt(to()); i++) {
          await post('/pcs', { name: `${prefix().trim()} ${i}`, zone: zone() });
          added++;
        }
      } finally {
        await refresh();
        if (added) toast.ok(`Добавлено компьютеров: ${added}`);
      }
      props.onClose();
    });

  return (
    <Panel
      title="Новый компьютер"
      onClose={props.onClose}
      footer={
        <Button variant="primary" size="lg" class="w-full" disabled={many() === 'one' ? !name().trim() : !okMany()} busy={busy()} onClick={() => void add()}>
          {many() === 'one' ? 'Добавить и показать код' : `Добавить ${count() || ''}`}
        </Button>
      }
    >
      <div class="space-y-4">
        <Segmented
          value={many()}
          onChange={setMany}
          options={[
            { value: 'one' as const, label: 'Один' },
            { value: 'many' as const, label: 'Несколько сразу' },
          ]}
        />
        <Show
          when={many() === 'one'}
          fallback={
            <>
              <Field label="Название без номера">
                <Input value={prefix()} onValue={setPrefix} maxLength={30} />
              </Field>
              <div class="grid grid-cols-2 gap-2">
                <Field label="Номера с">
                  <Input inputMode="numeric" class="num" value={from()} onValue={(v) => setFrom(v.replace(/\D/g, '').slice(0, 3))} />
                </Field>
                <Field label="по">
                  <Input inputMode="numeric" class="num" value={to()} onValue={(v) => setTo(v.replace(/\D/g, '').slice(0, 3))} />
                </Field>
              </div>
              <Note>{okMany() ? `Появятся: ${prefix().trim()} ${toInt(from())} … ${prefix().trim()} ${toInt(to())}. Код подключения для каждого берётся здесь же, когда будете ставить программу.` : 'За один раз — от 1 до 100 компьютеров.'}</Note>
            </>
          }
        >
          <Field label="Название" hint="Как на табличке у компьютера">
            <Input value={name()} onValue={setName} maxLength={40} placeholder="ПК 1" autofocus />
          </Field>
        </Show>
        <ZoneField value={zone()} onChange={setZone} zones={props.zones} />
      </div>
    </Panel>
  );
}

/** Загрузка списка из другой программы (GameClass и др.): вставили таблицу, посмотрели, что произойдёт, загрузили */
function ImportPanel(props: { onClose: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [text, setText] = createSignal('');
  const [preview, setPreview] = createSignal<PcImportResult | null>(null);
  const [error, setError] = createSignal('');

  const check = () =>
    run(async () => {
      setError('');
      try {
        setPreview(await post<PcImportResult>('/pcs/import', { text: text(), dryRun: true }));
      } catch (e) {
        setPreview(null);
        setError(e instanceof ApiError ? e.message : 'Не получилось разобрать список');
      }
    });

  const load = () =>
    run(async () => {
      const out = await post<PcImportResult>('/pcs/import', { text: text() });
      toast.ok(`Добавлено: ${out.added}, обновлено: ${out.updated}`);
      await refresh();
      props.onClose();
    });

  const ready = () => {
    const p = preview();
    return p && p.problems === 0 ? p : null;
  };

  return (
    <Panel
      title="Загрузить список компьютеров"
      subtitle="Из GameClass или таблицы"
      onClose={props.onClose}
      wide
      footer={
        <Show
          when={ready()}
          fallback={
            <Button variant="primary" size="lg" class="w-full" disabled={!text().trim()} busy={busy()} onClick={() => void check()}>
              Посмотреть, что получится
            </Button>
          }
        >
          {(p) => (
            <Button variant="primary" size="lg" class="w-full" busy={busy()} onClick={() => void load()}>
              Загрузить: добавить {p().added}, обновить {p().updated}
            </Button>
          )}
        </Show>
      }
    >
      <div class="space-y-4">
        <Field label="Список" hint="По строке на компьютер: название, зона, MAC — через табуляцию, «;» или «,». Можно вставить столбцы из Excel. Число «7» станет «ПК 7»; IP-адреса пропускаются.">
          <textarea
            value={text()}
            onInput={(e) => {
              setText(e.currentTarget.value);
              setPreview(null);
            }}
            rows={9}
            spellcheck={false}
            placeholder={'7;VIP-1;AA:BB:CC:DD:EE:07\n8;General;AA:BB:CC:DD:EE:08'}
            class="num w-full rounded-[10px] border border-border bg-surface-2 px-3 py-2 text-[14px] outline-none placeholder:text-faint focus:border-accent"
          />
        </Field>
        <Show when={error()}>
          <Note tone="warn">{error()}</Note>
        </Show>
        <Show when={preview()}>
          {(p) => (
            <>
              <div class="overflow-hidden rounded-[10px] border border-border">
                <table class="w-full text-[13px]">
                  <tbody class="divide-y divide-border">
                    <For each={p().lines}>
                      {(l) => (
                        <tr class={l.problem ? 'bg-out-soft' : ''}>
                          <td class="px-3 py-1.5 font-semibold">{l.name || '—'}</td>
                          <td class="px-2 py-1.5 text-muted">{l.zone || 'без зоны'}</td>
                          <td class="num px-2 py-1.5 text-[12px] text-muted">{l.mac}</td>
                          <td class={cn('px-3 py-1.5 text-right', l.problem ? 'text-out' : l.action === 'add' ? 'text-in' : 'text-muted')}>{l.problem || (l.action === 'add' ? 'новый' : 'обновится')}</td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </div>
              <Show
                when={p().problems > 0}
                fallback={<Note>Новые компьютеры появятся без кода подключения: код берётся кнопкой «Код» у каждого, когда вы ставите на него программу. У уже заведённых обновятся зона и MAC.</Note>}
              >
                <Note tone="warn">Исправьте строки с ошибками или уберите их — потом снова нажмите «Посмотреть».</Note>
              </Show>
            </>
          )}
        </Show>
      </div>
    </Panel>
  );
}

function EditPanel(props: { pc: PcView; zones: string[]; onClose: () => void }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [name, setName] = createSignal(props.pc.name);
  const [zone, setZone] = createSignal(props.pc.zone);
  const [mac, setMac] = createSignal(props.pc.mac);

  const save = () =>
    run(async () => {
      await put(`/pcs/${props.pc.id}`, { name: name(), zone: zone(), mac: mac() });
      toast.ok('Сохранено');
      await refresh();
      props.onClose();
    });

  return (
    <Panel
      title={props.pc.name}
      subtitle="Название и зона"
      onClose={props.onClose}
      footer={
        <Button variant="primary" size="lg" class="w-full" disabled={!name().trim()} busy={busy()} onClick={() => void save()}>
          Сохранить
        </Button>
      }
    >
      <div class="space-y-4">
        <Field label="Название">
          <Input value={name()} onValue={setName} maxLength={40} />
        </Field>
        <ZoneField value={zone()} onChange={setZone} zones={props.zones} />
        <Field label="Сетевой адрес (MAC)" hint="Нужен, чтобы включать компьютер по сети. Необязательно: AA:BB:CC:DD:EE:FF">
          <Input value={mac()} onValue={setMac} maxLength={20} placeholder="AA:BB:CC:DD:EE:FF" class="num" />
        </Field>
        <Show when={props.pc.session}>
          <Note tone="warn">На компьютере идёт сессия: зону можно сменить, когда она закончится.</Note>
        </Show>
      </div>
    </Panel>
  );
}

function CodePanel(props: { code: PairCode; onClose: () => void }) {
  const tick = useTick(1000);
  const address = useCashierAddress();
  const { serverNow, data } = useHall();
  const left = () => {
    tick();
    return Math.max(0, Math.ceil((props.code.expiresAt - serverNow()) / 1000));
  };
  const online = () => data()?.pcs.find((p) => p.name === props.code.pc)?.online ?? false;
  // Новый код могли взять для компьютера, который уже на связи, — тогда «подключён» ничего не значит
  const wasOnline = online();
  const paired = () => online() && !wasOnline;

  // Программа на компьютере подключилась — код больше не нужен
  createEffect(
    on(paired, (p) => {
      if (!p) return;
      const t = setTimeout(() => props.onClose(), 2500);
      onCleanup(() => clearTimeout(t));
    }),
  );

  return (
    <Panel title={`Код для ${props.code.pc}`} subtitle="Подключение программы на компьютере" onClose={props.onClose}>
      <div class="space-y-4">
        <div class={cn('rounded-[14px] border px-4 py-6 text-center', paired() ? 'border-in/40 bg-in-soft' : left() > 0 ? 'border-accent/30 bg-accent-soft' : 'border-border bg-surface-2')}>
          <Show
            when={!paired()}
            fallback={<div class="text-xl font-extrabold text-in">Компьютер подключён</div>}
          >
            <div class={cn('num text-5xl leading-none font-bold tracking-[0.12em]', left() === 0 && 'text-faint line-through')}>
              {props.code.code.slice(0, 3)} {props.code.code.slice(3)}
            </div>
            <div class="mt-3 text-[13px] text-muted">{left() > 0 ? `Действует до ${clock(props.code.expiresAt)} — ещё ${Math.floor(left() / 60)}:${String(left() % 60).padStart(2, '0')}` : 'Код устарел — возьмите новый'}</div>
          </Show>
        </div>
        <Note>
          На компьютере «{props.code.pc}» запустите программу Tillo, укажите адрес кассы <span class="num font-semibold text-foreground">{address()}</span> и введите этот код. Код одноразовый: после подключения компьютер запоминает свой ключ.
        </Note>
      </div>
    </Panel>
  );
}
