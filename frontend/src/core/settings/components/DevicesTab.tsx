import { useEffect, useState } from 'react';
import { api } from '../../../shared/api';
import { formatAgo, formatDateTime } from '../../../shared/format';
import { useNow, usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, EmptyState, Field, Menu, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { required } from '../../../shared/validate';
import { Card, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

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
function CodeSheet({ code, name, onClose }: { code: Code; name: string; onClose: () => void }) {
  const now = useNow(1000);
  const left = Math.max(0, Math.floor((new Date(code.expiresAt).getTime() - now) / 1000));
  return (
    <Sheet title={`Подключить «${name}»`} onClose={onClose} footer={<SheetActions onCancel={onClose} cancelText="Готово" />}>
      <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[15px]">
        <li>
          На планшете или компьютере кассы откройте <b>{pairUrl()}</b>
        </li>
        <li>Введите код:</li>
      </ol>
      <div className="my-2 text-center font-mono text-[44px] font-bold tracking-[0.25em] tabular-nums" aria-label={`Код ${code.code.split('').join(' ')}`}>
        {code.code}
      </div>
      <div className="text-center text-[13px] text-muted-foreground">
        {left > 0 ? `Код действует ещё ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Код устарел — выдайте новый'}
      </div>
      <div className="text-[13px] text-muted-foreground">После подключения сотрудники входят на этом устройстве, выбирая себя из списка. Устройство можно отключить здесь в любой момент.</div>
    </Sheet>
  );
}

function NameSheet({ device, onClose, onDone }: { device: Device | null; onClose: () => void; onDone: (code: Code | null, name: string) => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(device?.name ?? '');
  const form = useFormError([['name', required(name, 'Укажите название')]]);
  async function submit() {
    if (!form.valid()) return;
    if (device) {
      const r = await run(() => api(`/api/devices/${device.id}`, { method: 'PUT', body: { name: name.trim() } }), { success: 'Сохранено', onError: form.handle });
      if (r) onDone(null, name.trim());
    } else {
      const r = await run(() => api<Code>('/api/devices', { method: 'POST', body: { name: name.trim() } }), { onError: form.handle });
      if (r) onDone(r, name.trim());
    }
  }
  return (
    <Sheet title={device ? 'Название устройства' : 'Подключить устройство'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={device ? 'Сохранить' : 'Получить код'} onPrimary={submit} loading={pending} />}>
      <Field label="Название *" hint="Как его узнают сотрудники: «Касса у входа», «Планшет бара»" error={form.of('name')}>
        <Input type="text" value={name} maxLength={40} placeholder="Касса у входа" autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
    </Sheet>
  );
}

/**
 * Устройства кассы: планшеты и компьютеры, подключённые кодом. Можно запретить сотрудникам смены
 * входить с личных телефонов — только с касс клуба.
 */
export default function DevicesTab() {
  const q = usePolling(() => api<DevicesView>('/api/devices'), 15_000);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [adding, setAdding] = useState<Device | 'new' | null>(null);
  const [code, setCode] = useState<{ code: Code; name: string } | null>(null);
  const now = useNow(30_000);
  const data = q.data;
  const refresh = q.refresh;
  const devices = data?.devices ?? [];
  const active = devices.filter((d) => d.status === 'active');

  // Пока открыт код — следим, подключилось ли устройство
  useEffect(() => {
    if (!code) return;
    const t = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(t);
  }, [code, refresh]);
  useEffect(() => {
    if (code && devices.some((d) => d.id === code.code.id && d.status === 'active')) setCode(null);
  }, [code, devices]);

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
    if (on && active.length === 0) {
      const ok = await confirm({ title: 'Подключённых касс пока нет', message: 'Если включить сейчас, кассиры не смогут войти, пока вы не подключите хотя бы одно устройство. Включить всё равно?', confirmText: 'Включить', danger: true });
      if (!ok.ok) return;
    }
    const r = await run(() => api<DevicesView>('/api/devices/policy', { method: 'PUT', body: { devicesOnly: on } }), { success: on ? 'Сотрудники смены входят только с касс' : 'Вход с любых устройств' });
    if (r) q.setData(r);
  };

  return (
    <div className="flex flex-col gap-[14px] lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] lg:items-start">
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="font-heading text-[15px] font-bold">Устройства кассы</div>
            <div className="text-[13px] text-muted-foreground">Планшеты и компьютеры, где работают кассиры</div>
          </div>
          <Button tone="primary" icon="plus" className="max-[600px]:w-full" onClick={() => setAdding('new')}>
            Подключить устройство
          </Button>
        </div>
        {!data ? (
          <Skeleton lines={3} />
        ) : devices.length === 0 ? (
          <EmptyState icon="station" title="Устройств пока нет" text="Подключите планшет у кассы: здесь получите код, на планшете откроете сайт и введёте его. Сотрудники будут входить, нажимая своё имя." />
        ) : (
          <div className={cardList}>
            {devices.map((d) => {
              const seen = d.lastSeenAt ? now - new Date(d.lastSeenAt).getTime() : null;
              return (
                <div key={d.id} {...cardItem()} style={{ opacity: d.status === 'revoked' ? 0.55 : 1 }}>
                  <div className={itemMain}>
                    <div className={itemTitle}>{d.name}</div>
                    <div className={itemSub}>
                      {d.status === 'active'
                        ? [deviceKind(d.userAgent), d.lastUser ? `последний вход: ${d.lastUser}` : '', seen !== null ? (seen < 120_000 ? 'сейчас на связи' : `был ${formatAgo(seen)} назад`) : ''].filter(Boolean).join(' · ')
                        : d.status === 'waiting'
                          ? d.pairExpires && new Date(d.pairExpires).getTime() > now
                            ? 'ждёт ввода кода'
                            : 'код устарел — выдайте новый'
                          : `отключено · подключали ${d.pairedAt ? formatDateTime(d.pairedAt) : '—'}`}
                    </div>
                  </div>
                  <div className={itemSide}>
                    <Badge tone={d.status === 'active' ? 'success' : d.status === 'waiting' ? 'warning' : 'neutral'}>{d.status === 'active' ? 'подключено' : d.status === 'waiting' ? 'ждёт кода' : 'отключено'}</Badge>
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
              );
            })}
          </div>
        )}
      </div>

      <Card className="flex flex-col gap-2.5">
        <CardTitle>
          <Icon name="lock" size={20} /> Вход только с касс
        </CardTitle>
        <Switch
          checked={!!data?.devicesOnly}
          onChange={setPolicy}
          disabled={!data || pending}
          label="Сотрудники смены входят только с подключённых устройств"
          description="Кассир, мастер, официант и повар не войдут с личного телефона или домашнего компьютера. Владелец и администраторы — откуда угодно."
        />
        <div className="text-[13px] text-muted-foreground">При включении входы сотрудников смены с других устройств закрываются сразу.</div>
      </Card>

      {adding && (
        <NameSheet
          device={adding === 'new' ? null : adding}
          onClose={() => setAdding(null)}
          onDone={(c, name) => {
            setAdding(null);
            void q.refresh();
            if (c) setCode({ code: c, name });
          }}
        />
      )}
      {code && <CodeSheet code={code.code} name={code.name} onClose={() => setCode(null)} />}
    </div>
  );
}
