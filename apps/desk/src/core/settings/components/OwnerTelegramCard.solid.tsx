/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { api } from '../../../shared/api';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Button, Field, Skeleton, Switch, useAction, useConfirm } from '../../../solid/shared/ui';

interface OwnerTg {
  linked: boolean;
  firstName: string;
  daily: boolean;
  dailyHour: number;
  longHours: number;
  botUsername: string | null;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);

/**
 * Итоги дня в Telegram — владельцу и управляющему (как OwnerTelegramCard.tsx): выручка, прибыль, касса по всем бизнесам
 * каждый вечер и предупреждение о забытой сессии. Подключение — одноразовой ссылкой (действует 15 минут).
 * Живые данные (тема telegram): нажали «Запустить» в боте — карточка сама показывает «Подключён», кнопка «Проверить»
 * остаётся на случай, если живой канал оборван.
 */
export default function OwnerTelegramCard() {
  const q = createLiveQuery({ fetch: () => api<OwnerTg>('/api/telegram/owner'), topics: ['telegram'] });
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const [waiting, setWaiting] = createSignal(false);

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
    const s = q.data();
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
    <Card class="flex flex-col gap-2.5">
      <CardTitle>
        <Icon name="send" size={20} /> Итоги и предупреждения в Telegram
      </CardTitle>
      <Show when={q.data()} fallback={<Skeleton lines={2} />}>
        {(s) => (
          <Show
            when={s().botUsername}
            fallback={<div class="text-[14px] text-muted-foreground">Telegram-бот ещё не подключён на сервере — администратор системы добавит его токен, и здесь появится кнопка.</div>}
          >
            <Show
              when={s().linked}
              fallback={
                <>
                  <div class="text-[14px] text-muted-foreground">
                    Каждый вечер — выручка, прибыль, наличные и смена по всем вашим бизнесам. И сводка «на сейчас» по кнопке в любой момент, и сообщение, если сессию забыли закрыть.
                  </div>
                  <Button tone="primary" icon="send" onClick={connect} loading={pending()}>
                    Подключить Telegram
                  </Button>
                  <Show when={waiting()}>
                    <div class="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
                      В Telegram нажмите «Запустить» (Start), затем вернитесь сюда.
                      <Button tone="ghost" size="sm" icon="refresh" onClick={() => void q.refresh()}>
                        Проверить
                      </Button>
                    </div>
                  </Show>
                </>
              }
            >
              <div class="text-[14px]">
                ✅ Подключён{s().firstName ? `: ${s().firstName}` : ''}. Сводка сейчас — кнопкой «📊 Итоги сегодня» в боте @{s().botUsername}.
              </div>
              <Switch checked={s().daily} onChange={(v) => save({ daily: v })} label="Итоги каждый вечер" description="Одно сообщение в день по всем бизнесам" />
              <Show when={s().daily}>
                <Field label="Во сколько присылать">
                  <NativeSelect value={String(s().dailyHour)} onChange={(e) => save({ dailyHour: Number(e.currentTarget.value) })} aria-label="Час отправки итогов">
                    <For each={HOURS}>{(h) => <option value={h}>{String(h).padStart(2, '0')}:00</option>}</For>
                  </NativeSelect>
                </Field>
              </Show>
              <Field label="Если сессия идёт дольше" hint="Похоже, её забыли закрыть — придёт сообщение. Купленное время не в счёт: пакет на 8 часов предупредит после восьми. Если сессия идёт больше суток — ещё одно.">
                <NativeSelect value={String(s().longHours)} onChange={(e) => save({ longHours: Number(e.currentTarget.value) })} aria-label="Через сколько часов сессии предупреждать">
                  <option value="0">Не предупреждать</option>
                  <For each={[3, 4, 6, 8, 12]}>
                    {(h) => (
                      <option value={h}>
                        {h} {h < 5 ? 'часа' : 'часов'}
                      </option>
                    )}
                  </For>
                </NativeSelect>
              </Field>
              <Button tone="ghost" size="sm" class="self-start text-money-out" onClick={unlink}>
                Отключить
              </Button>
            </Show>
          </Show>
        )}
      </Show>
    </Card>
  );
}
