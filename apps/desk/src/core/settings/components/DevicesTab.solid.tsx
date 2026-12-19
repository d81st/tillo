/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { api } from '../../../shared/api';
import { formatAgo, formatDateTime } from '../../../shared/format';
import { required } from '../../../shared/validate';
import { createLiveQuery, createNow } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle, Input } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, EmptyState, Field, Menu, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../solid/shared/ui';

interface Device {
  id: number;
  name: string;
  status: 'waiting' | 'active' | 'revoked';
  pairExpires: string | null;
  pairedAt: string | null;
  lastSeenAt: string | null;
  lastUser: string | null;
  userAgent: string;
  createdAt: string;
}
interface DevicesView {
  devicesOnly: boolean;
  devices: Device[];
}
interface Code {
  id: number;
  code: string;
  expiresAt: string;
}

/** Откуда ввести код: адрес этого же сайта со страницей /device */
const pairUrl = () => `${window.location.host}/device`;

function deviceKind(ua: string): string {
  if (/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)) return 'планшет';
  if (/Mobile|iPhone|Android/i.test(ua)) return 'телефон';
  if (/Windows|Macintosh|Linux|CrOS/i.test(ua)) return 'компьютер';
  return '';
}

/** Большой код подключения с отсчётом: вводят на планшете на странице /device */
function CodeSheet(props: { code: Code; name: string; onClose: () => void }) {
  const now = createNow(1000);
  const left = () => Math.max(0, Math.floor((new Date(props.code.expiresAt).getTime() - now()) / 1000));
  return (
    <Sheet title={`Подключить «${props.name}»`} onClose={props.onClose} footer={<SheetActions onCancel={props.onClose} cancelText="Готово" />}>
      <ol class="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[15px]">
        <li>
          На планшете или компьютере кассы откройте <b>{pairUrl()}</b>
        </li>
        <li>Введите код:</li>
      </ol>
      <div class="my-2 text-center font-mono text-[44px] font-bold tracking-[0.25em] tabular-nums" aria-label={`Код ${props.code.code.split('').join(' ')}`}>
        {props.code.code}
      </div>
      <div class="text-center text-[13px] text-muted-foreground">
        {left() > 0 ? `Код действует ещё ${Math.floor(left() / 60)}:${String(left() % 60).padStart(2, '0')}` : 'Код устарел — выдайте новый'}
      </div>
      <div class="text-[13px] text-muted-foreground">После подключения сотрудники входят на этом устройстве, выбирая себя из списка. Устройство можно отключить здесь в любой момент.</div>
    </Sheet>
  );
}

function NameSheet(props: { device: Device | null; onClose: () => void; onDone: (code: Code | null, name: string) => void }) {
  const device = props.device;
  const { run, pending } = useAction();
  const [name, setName] = createSignal(device?.name ?? '');
  const form = useFormError(() => [['name', required(name(), 'Укажите название')]]);
  async function submit() {
    if (!form.valid()) return;
    const n = name().trim();
    if (device) {
      const r = await run(() => api(`/api/devices/${device.id}`, { method: 'PUT', body: { name: n } }), { success: 'Сохранено', onError: form.handle });
      if (r) props.onDone(null, n);
    } else {
      const r = await run(() => api<Code>('/api/devices', { method: 'POST', body: { name: n } }), { onError: form.handle });
      if (r) props.onDone(r, n);
    }
  }
  return (
    <Sheet
      title={device ? 'Название устройства' : 'Подключить устройство'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText={device ? 'Сохранить' : 'Получить код'} onPrimary={submit} loading={pending()} />}
    >
      <Field label="Название *" hint="Как его узнают сотрудники: «Касса у входа», «Планшет бара»" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={40} placeholder="Касса у входа" autofocus onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

/**
 * Устройства кассы (как DevicesTab.tsx): планшеты и компьютеры, подключённые кодом. Можно запретить сотрудникам смены
 * входить с личных телефонов — только с касс клуба.
 * Живые данные (тема devices): планшет ввёл код — окно с кодом закрывается само, устройство становится «подключено»;
 * вход сотрудника на кассе сразу виден в «последний вход». Раньше список опрашивался раз в 15 секунд, а с открытым
 * кодом — каждые 4.
 */
export default function DevicesTab() {
  const q = createLiveQuery({ fetch: () => api<DevicesView>('/api/devices'), topics: ['devices'], pollMs: 15_000 });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = createSignal<Device | 'new' | null>(null);
  const [code, setCode] = createSignal<{ code: Code; name: string } | null>(null);
  const now = createNow(30_000);
  const devices = () => q.data()?.devices ?? [];
  const active = () => devices().filter((d) => d.status === 'active');

  // Планшет ввёл код — окно с кодом больше не нужно
  createEffect(
    on([code, () => devices().map((d) => `${d.id}:${d.status}`).join()], ([c]) => {
      if (c && devices().some((d) => d.id === c.code.id && d.status === 'active')) setCode(null);
    }),
  );

  const reissue = async (d: Device) => {
    if (d.status === 'active') {
      const ok = await confirm({ title: `Подключить «${d.name}» заново?`, message: 'Нужно, если сменили планшет или очистили браузер. Старое подключение перестанет работать после ввода нового кода.', confirmText: 'Получить код' });
      if (!ok.ok) return;
    }
    const r = await run(() => api<Code>(`/api/devices/${d.id}/code`, { method: 'POST', body: {} }));
    if (r) setCode({ code: r, name: d.name });
  };
  const revoke = async (d: Device) => {
    const ok = await confirm({ title: `Отключить «${d.name}»?`, message: 'Сотрудник на нём сразу выйдет, войти на этом устройстве больше нельзя. Подключить снова можно новым кодом.', confirmText: 'Отключить', danger: true });
    if (!ok.ok) return;
    const r = await run(() => api<DevicesView>(`/api/devices/${d.id}/revoke`, { method: 'POST', body: {} }), { success: 'Устройство отключено' });
    if (r) q.setData(r);
  };
  const setPolicy = async (on: boolean) => {
    if (on && active().length === 0) {
      const ok = await confirm({ title: 'Подключённых касс пока нет', message: 'Если включить сейчас, кассиры не смогут войти, пока вы не подключите хотя бы одно устройство. Включить всё равно?', confirmText: 'Включить', danger: true });
      if (!ok.ok) return;
    }
    const r = await run(() => api<DevicesView>('/api/devices/policy', { method: 'PUT', body: { devicesOnly: on } }), { success: on ? 'Сотрудники смены входят только с касс' : 'Вход с любых устройств' });
    if (r) q.setData(r);
  };
  const sub = (d: Device) => {
    if (d.status === 'active') {
      const seen = d.lastSeenAt ? now() - new Date(d.lastSeenAt).getTime() : null;
      return [deviceKind(d.userAgent), d.lastUser ? `последний вход: ${d.lastUser}` : '', seen !== null ? (seen < 120_000 ? 'сейчас на связи' : `был ${formatAgo(seen)} назад`) : ''].filter(Boolean).join(' · ');
    }
    if (d.status === 'waiting') return d.pairExpires && new Date(d.pairExpires).getTime() > now() ? 'ждёт ввода кода' : 'код устарел — выдайте новый';
    return `отключено · подключали ${d.pairedAt ? formatDateTime(d.pairedAt) : '—'}`;
  };

  return (
    <div class="flex flex-col gap-[14px] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:items-start">
      <div class="flex flex-col gap-2.5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="font-heading text-[15px] font-bold">Устройства кассы</div>
            <div class="text-[13px] text-muted-foreground">Планшеты и компьютеры, где работают кассиры</div>
          </div>
          <Button tone="primary" icon="plus" class="max-[600px]:w-full" onClick={() => setAdding('new')}>
            Подключить устройство
          </Button>
        </div>
        <Show when={q.data()} fallback={<Skeleton lines={3} />}>
          <Show
            when={devices().length > 0}
            fallback={<EmptyState icon="station" title="Устройств пока нет" text="Подключите планшет у кассы: здесь получите код, на планшете откроете сайт и введёте его. Сотрудники будут входить, нажимая своё имя." />}
          >
            <div class={cardList}>
              <For each={devices()}>
                {(d) => (
                  <div {...cardItem()} style={{ opacity: d.status === 'revoked' ? 0.55 : 1 }}>
                    <div class={itemMain}>
                      <div class={itemTitle}>{d.name}</div>
                      <div class={itemSub}>{sub(d)}</div>
                    </div>
                    <div class={itemSide}>
                      <Badge tone={d.status === 'active' ? 'success' : d.status === 'waiting' ? 'warning' : 'neutral'}>
                        {d.status === 'active' ? 'подключено' : d.status === 'waiting' ? 'ждёт кода' : 'отключено'}
                      </Badge>
                    </div>
                    <Menu
                      label={d.name}
                      items={[
                        { label: d.status === 'active' ? 'Подключить заново' : 'Получить код', icon: 'refresh', onClick: () => reissue(d) },
                        { label: 'Переименовать', icon: 'edit', onClick: () => setAdding(d) },
                        ...(d.status !== 'revoked' ? [{ label: 'Отключить', icon: 'trash' as const, danger: true, onClick: () => revoke(d) }] : []),
                      ]}
                    />
                  </div>
                )}
              </For>
            </div>
          </Show>
        </Show>
      </div>

      <Card class="flex flex-col gap-2.5">
        <CardTitle>
          <Icon name="lock" size={20} /> Вход только с касс
        </CardTitle>
        <Switch
          checked={!!q.data()?.devicesOnly}
          onChange={setPolicy}
          disabled={!q.data() || pending()}
          label="Сотрудники смены входят только с подключённых устройств"
          description="Кассир, мастер, официант и повар не войдут с личного телефона или домашнего компьютера. Владелец и администраторы — откуда угодно."
        />
        <div class="text-[13px] text-muted-foreground">При включении входы сотрудников смены с других устройств закрываются сразу.</div>
      </Card>

      <Show when={adding()}>
        {(a) => (
          <NameSheet
            device={a() === 'new' ? null : (a() as Device)}
            onClose={() => setAdding(null)}
            onDone={(c, name) => {
              setAdding(null);
              void q.refresh();
              if (c) setCode({ code: c, name });
            }}
          />
        )}
      </Show>
      <Show when={code()}>{(c) => <CodeSheet code={c().code} name={c().name} onClose={() => setCode(null)} />}</Show>
    </div>
  );
}
