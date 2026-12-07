import { useEffect, useState } from 'react';
import { formatAgo, formatDateTime, formatUZS, plural } from '../../../shared/format';
import { useNow, usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, Field, Menu, Sheet, SheetActions, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { required } from '../../../shared/validate';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { AppCode, ClubApp, PcHall, PcStatus } from '../pchall.types';
import * as pchallApi from '../pchall.api';
import CreditSheet from './CreditSheet';
import PricesSheet from './PricesSheet';

const STATUS: Record<PcStatus, { label: string; dot: string }> = {
  free: { label: 'свободен', dot: 'bg-money-in' },
  busy: { label: 'занят', dot: 'bg-primary' },
  service: { label: 'обслуживание', dot: 'bg-money-debt' },
  offline: { label: 'не на связи', dot: 'bg-faint' },
};

/** Большой код: вводят в кассе зала Tillo на компьютере администратора */
function CodeSheet({ code, name, onClose }: { code: AppCode; name: string; onClose: () => void }) {
  const now = useNow(1000);
  const left = Math.max(0, Math.floor((new Date(code.expiresAt).getTime() - now) / 1000));
  return (
    <Sheet title={`Подключить «${name}»`} onClose={onClose} footer={<SheetActions onCancel={onClose} cancelText="Готово" />}>
      <ol className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[15px]">
        <li>На компьютере администратора зала откройте кассу Tillo: «Настройки» → «Сайт Tillo»</li>
        <li>Введите там код:</li>
      </ol>
      <div className="my-2 text-center font-mono text-[44px] font-bold tracking-[0.25em] tabular-nums" aria-label={`Код ${code.code.split('').join(' ')}`}>
        {code.code}
      </div>
      <div className="text-center text-[13px] text-muted-foreground">
        {left > 0 ? `Код действует ещё ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : 'Код устарел — выдайте новый'}
      </div>
      <div className="text-[13px] text-muted-foreground">
        Дальше касса сама присылает сюда компьютеры зала, их статусы и завершённые сессии. Без интернета зал продолжает работать, а касса догружает всё, когда связь вернётся.
      </div>
    </Sheet>
  );
}

function NameSheet({ onClose, onDone }: { onClose: () => void; onDone: (code: AppCode, name: string) => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState('ПК-зал');
  const form = useFormError([['name', required(name, 'Укажите название')]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => pchallApi.createApp<AppCode>({ name: name.trim() }), { onError: form.handle });
    if (r) onDone(r, name.trim());
  }
  return (
    <Sheet title="Подключить приложение ПК-зала" onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Получить код" onPrimary={submit} loading={pending} />}>
      <Field label="Название *" hint="Если залов несколько: «Зал 1», «VIP-зал»" error={form.of('name')}>
        <Input type="text" value={name} maxLength={40} autoFocus onChange={(e) => setName(e.target.value)} />
      </Field>
    </Sheet>
  );
}

function appLine(a: ClubApp, now: number): string {
  if (a.status === 'revoked') return 'отключено';
  if (a.status === 'waiting') return a.pairExpires && new Date(a.pairExpires).getTime() > now ? 'ждёт ввода кода' : 'код устарел — выдайте новый';
  if (a.online) return `на связи${a.version ? ` · версия ${a.version}` : ''}`;
  return a.lastSeenAt ? `не на связи · был ${formatAgo(now - new Date(a.lastSeenAt).getTime())}` : 'не на связи';
}

/**
 * ПК-зал в настройках: компьютерами клуба управляет приложение Tillo — касса зала у администратора и программа на самих ПК.
 * Здесь — подключение приложения кодом, живые статусы компьютеров и выручка зала за сегодня.
 */
export default function PcHallCard({ manage }: { manage: boolean }) {
  const q = usePolling(() => pchallApi.pcHall<PcHall>(), 30_000);
  const { run } = useAction();
  const confirm = useConfirm();
  const now = useNow(30_000);
  const [adding, setAdding] = useState(false);
  const [pricing, setPricing] = useState(false);
  const [crediting, setCrediting] = useState(false);
  const [code, setCode] = useState<{ code: AppCode; name: string } | null>(null);
  const refresh = q.refresh;
  const apps = (q.data?.apps ?? []).filter((a) => a.status !== 'revoked');
  const pcs = q.data?.pcs ?? [];
  const online = apps.some((a) => a.online);
  const count = (s: PcStatus) => pcs.filter((p) => p.status === s).length;

  // Пока открыт код — следим, подключилось ли приложение
  useEffect(() => {
    if (!code) return;
    const t = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(t);
  }, [code, refresh]);
  useEffect(() => {
    if (code && apps.some((a) => a.id === code.code.id && a.status === 'active')) setCode(null);
  }, [code, apps]);

  const reissue = async (a: ClubApp) => {
    if (a.status === 'active') {
      const ok = await confirm({ title: `Подключить «${a.name}» заново?`, message: 'Нужно, если переустановили приложение или сменили компьютер администратора. Старое подключение сразу перестанет работать.', confirmText: 'Получить код' });
      if (!ok.ok) return;
    }
    const r = await run(() => pchallApi.newAppCode<AppCode>(a.id));
    if (r) {
      setCode({ code: r, name: a.name });
      void refresh();
    }
  };
  const revoke = async (a: ClubApp) => {
    const ok = await confirm({ title: `Отключить «${a.name}»?`, message: 'Приложение перестанет присылать данные. История сессий останется. Подключить снова можно новым кодом.', confirmText: 'Отключить', danger: true });
    if (!ok.ok) return;
    const r = await run(() => pchallApi.revokeApp<PcHall>(a.id), { success: 'Приложение отключено' });
    if (r) q.setData(r);
  };

  return (
    <Card className="m-0 flex flex-col gap-3 border-dashed p-[14px]">
      <div className="flex items-start gap-3">
        <span className="flex size-11 flex-none items-center justify-center rounded-lg bg-surface-2 text-muted-foreground">
          <Icon name="pc" size={24} />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-[15px]">ПК-зал</b>
            {apps.length === 0 ? <Badge tone="info">приложение</Badge> : online ? <Badge tone="success">на связи</Badge> : <Badge tone="warning">не на связи</Badge>}
          </div>
          <span className="text-[13px] text-muted-foreground">
            Компьютеры клуба работают через приложение Tillo: касса зала у администратора включает и выключает время на компьютерах, а статусы, сессии и выручка приходят сюда, в отчёты.
          </span>
        </div>
      </div>

      {apps.map((a) => (
        <div key={a.id} className="flex items-center gap-2.5 rounded-md border border-border px-3 py-2">
          <span className={cn('size-2 flex-none rounded-full', a.online ? 'bg-money-in' : 'bg-faint')} aria-hidden />
          <div className="min-w-0 flex-1">
            <b className="block truncate">{a.name}</b>
            <span className="text-[12.5px] text-muted-foreground">{appLine(a, now)}</span>
            {a.suspectMachine && (
              <span className="mt-1 block text-[12.5px] text-money-out" role="alert">
                Ключ приложения использовался с другого компьютера: «{a.suspectMachine}» (подключено с «{a.machine || 'неизвестно'}»). Если вы не меняли компьютер кассы — отключите приложение и подключите заново.
              </span>
            )}
          </div>
          {manage && (
            <Menu
              label={a.name}
              items={[
                { label: a.status === 'active' ? 'Подключить заново' : 'Новый код', icon: 'refresh', onClick: () => void reissue(a) },
                { label: 'Отключить', icon: 'trash', danger: true, onClick: () => void revoke(a) },
              ]}
            />
          )}
        </div>
      ))}

      {pcs.length > 0 && (
        <>
          <div className="flex flex-wrap gap-1.5 text-[13px]">
            <Badge tone="success">свободно {count('free')}</Badge>
            <Badge tone="info">занято {count('busy')}</Badge>
            {count('service') > 0 && <Badge tone="warning">обслуживание {count('service')}</Badge>}
            {count('offline') > 0 && <Badge>не на связи {count('offline')}</Badge>}
          </div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5">
            {pcs.map((p) => (
              <div key={p.id} className="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1.5 text-[13px]" title={[p.zone, p.specs, STATUS[p.status].label].filter(Boolean).join(' · ')}>
                <span className={cn('size-2 flex-none rounded-full', STATUS[p.status].dot)} aria-hidden />
                <span className="truncate">{p.name}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {q.data && (q.data.today.sessions > 0 || (q.data.today.topups ?? 0) !== 0) && (
        <div className="text-[13px]">
          Сегодня: {q.data.today.sessions} {plural(q.data.today.sessions, 'сессия', 'сессии', 'сессий')} · <b className="tabular-nums">{formatUZS(q.data.today.revenue)}</b>
          {(q.data.today.topups ?? 0) !== 0 && <span className="text-muted-foreground"> · из них пополнения баланса {formatUZS(q.data.today.topups ?? 0)}</span>}
        </div>
      )}
      {q.data?.balances && q.data.balances.total > 0 && (
        <div className="text-[13px]">
          На балансах гостей: <b className="tabular-nums">{formatUZS(q.data.balances.total)}</b>{' '}
          <span className="text-muted-foreground">
            у {q.data.balances.guests} {plural(q.data.balances.guests, 'гостя', 'гостей', 'гостей')} — деньги уже в кассе, время ещё не отыграно
          </span>
        </div>
      )}

      {!!q.data?.shifts?.length && (
        <div className="flex flex-col gap-1">
          <div className="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Смены кассы ПК-зала</div>
          <div className="flex flex-col divide-y divide-border rounded-md border border-border">
            {q.data.shifts.map((sh) => (
              <div key={sh.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 text-[13px]">
                <span className="min-w-0 flex-1">
                  <b>{formatDateTime(sh.closedAt)}</b> · {sh.closedBy || sh.openedBy}
                  <span className="block text-muted-foreground">
                    наличные {formatUZS(sh.cashNet)} · карта {formatUZS(sh.cardNet)} · {sh.sessions} {plural(sh.sessions, 'сессия', 'сессии', 'сессий')}
                    {sh.topups ? ` · на баланс ${formatUZS(sh.topups)}` : ''}
                  </span>
                  {sh.note && <span className="block text-muted-foreground">«{sh.note}»</span>}
                </span>
                <Badge tone={sh.discrepancy === 0 ? 'success' : sh.discrepancy < 0 ? 'danger' : 'warning'}>
                  {sh.discrepancy === 0 ? 'касса сошлась' : sh.discrepancy < 0 ? `недостача ${formatUZS(-sh.discrepancy)}` : `излишек ${formatUZS(sh.discrepancy)}`}
                </Badge>
              </div>
            ))}
          </div>
        </div>
      )}

      {manage && apps.length > 0 && (
        <Button tone="secondary" icon="tag" onClick={() => setPricing(true)} className="self-start">
          Цены зала: тарифы и пакеты
        </Button>
      )}
      {manage && apps.length > 0 && (
        <Button tone="secondary" icon="shield" onClick={() => setCrediting(true)} className="self-start">
          Постоплата: лимиты долга по уровням доверия
        </Button>
      )}
      {pricing && <PricesSheet onClose={() => setPricing(false)} />}
      {crediting && <CreditSheet onClose={() => setCrediting(false)} />}

      {manage && apps.length === 0 && (
        <Button tone="secondary" icon="plus" onClick={() => setAdding(true)} className="self-start">
          Подключить приложение
        </Button>
      )}

      {adding && (
        <NameSheet
          onClose={() => setAdding(false)}
          onDone={(c, name) => {
            setAdding(false);
            setCode({ code: c, name });
            void refresh();
          }}
        />
      )}
      {code && <CodeSheet code={code.code} name={code.name} onClose={() => setCode(null)} />}
    </Card>
  );
}
