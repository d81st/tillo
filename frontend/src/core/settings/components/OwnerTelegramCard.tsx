import { useState } from 'react';
import { api } from '../../../shared/api';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Field, Skeleton, Switch, useAction, useConfirm } from '../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';
import { NativeSelect } from '@/components/ui/native-select';

interface OwnerTg {
  linked: boolean;
  firstName: string;
  daily: boolean;
  dailyHour: number;
  longHours: number;
  botUsername: string | null;
}

/**
 * Итоги дня в Telegram — владельцу и управляющему: выручка, прибыль, касса по всем бизнесам каждый вечер.
 * И предупреждение, если сессию на точке, похоже, забыли закрыть: идёт дольше выбранного числа часов.
 * Подключение — одноразовой ссылкой (действует 15 минут), чужой Telegram так не привязать.
 */
export default function OwnerTelegramCard() {
  const q = usePolling(() => api<OwnerTg>('/api/telegram/owner'), 0);
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [waiting, setWaiting] = useState(false);
  const s = q.data;

  const connect = async () => {
    // Окно открываем сразу по нажатию — иначе браузер телефона заблокирует его как всплывающее
    const w = window.open('about:blank', '_blank');
    const r = await run(() => api<{ url: string }>('/api/telegram/owner/link', { method: 'POST', body: {} }));
    if (!r) {
      w?.close();
      return;
    }
    if (w) w.location.href = r.url;
    else window.location.href = r.url;
    setWaiting(true);
  };
  const save = async (patch: Partial<Pick<OwnerTg, 'daily' | 'dailyHour' | 'longHours'>>) => {
    if (!s) return;
    const body = { daily: s.daily, dailyHour: s.dailyHour, longHours: s.longHours, ...patch };
    const r = await run(() => api<OwnerTg>('/api/telegram/owner', { method: 'PUT', body }), { success: 'Сохранено' });
    if (r) q.setData(r);
  };
  const unlink = async () => {
    const ok = await confirm({ title: 'Отключить итоги в Telegram?', message: 'Сообщения перестанут приходить. Подключить снова можно в любой момент.', confirmText: 'Отключить', danger: true });
    if (!ok.ok) return;
    const r = await run(() => api<OwnerTg>('/api/telegram/owner', { method: 'DELETE' }), { success: 'Telegram отключён' });
    if (r) q.setData(r);
  };

  return (
    <Card className="flex flex-col gap-2.5">
      <CardTitle>
        <Icon name="send" size={20} /> Итоги и предупреждения в Telegram
      </CardTitle>
      {!s ? (
        <Skeleton lines={2} />
      ) : !s.botUsername ? (
        <div className="text-[14px] text-muted-foreground">Telegram-бот ещё не подключён на сервере — администратор системы добавит его токен, и здесь появится кнопка.</div>
      ) : !s.linked ? (
        <>
          <div className="text-[14px] text-muted-foreground">Каждый вечер — выручка, прибыль, наличные и смена по всем вашим бизнесам. И сводка «на сейчас» по кнопке в любой момент, и сообщение, если сессию забыли закрыть.</div>
          <Button tone="primary" icon="send" onClick={connect} loading={pending}>
            Подключить Telegram
          </Button>
          {waiting && (
            <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
              В Telegram нажмите «Запустить» (Start), затем вернитесь сюда.
              <Button tone="ghost" size="sm" icon="refresh" onClick={() => q.refresh()}>
                Проверить
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="text-[14px]">
            ✅ Подключён{ s.firstName ? `: ${s.firstName}` : '' }. Сводка сейчас — кнопкой «📊 Итоги сегодня» в боте @{s.botUsername}.
          </div>
          <Switch checked={s.daily} onChange={(v) => save({ daily: v })} label="Итоги каждый вечер" description="Одно сообщение в день по всем бизнесам" />
          {s.daily && (
            <Field label="Во сколько присылать">
              <NativeSelect value={String(s.dailyHour)} onChange={(e) => save({ dailyHour: Number(e.target.value) })} aria-label="Час отправки итогов">
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, '0')}:00
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label="Если сессия идёт дольше" hint="Похоже, её забыли закрыть — придёт сообщение. Купленное время не в счёт: пакет на 8 часов предупредит после восьми. Если сессия идёт больше суток — ещё одно.">
            <NativeSelect value={String(s.longHours)} onChange={(e) => save({ longHours: Number(e.target.value) })} aria-label="Через сколько часов сессии предупреждать">
              <option value="0">Не предупреждать</option>
              {[3, 4, 6, 8, 12].map((h) => (
                <option key={h} value={h}>
                  {h} {h < 5 ? 'часа' : 'часов'}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Button tone="ghost" size="sm" className="self-start text-money-out" onClick={unlink}>
            Отключить
          </Button>
        </>
      )}
    </Card>
  );
}
