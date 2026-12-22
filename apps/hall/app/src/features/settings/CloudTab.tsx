import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { get, post } from '../../shared/api';
import { dayClock, sum } from '../../shared/format';
import { useHall } from '../../shared/hall';
import type { CloudInfo } from '../../shared/types';
import { Button, Card, Confirm, Input, Line, Note, useAction, useToast } from '../../shared/ui';

/**
 * Связь кассы с сайтом Tillo. Зал работает и без неё; с ней владелец видит на сайте компьютеры,
 * их статусы и выручку. Сессии уходят на сайт сами, без интернета — ждут в очереди.
 */

/** Минуты расхождения часов, с которых стоит предупреждать: сайт отклоняет сессии «из будущего» */
export const SKEW_WARN_MS = 2 * 60_000;

export const skewText = (ms: number): string => `Часы кассы ${ms > 0 ? 'спешат' : 'отстают'} на ${Math.max(1, Math.round(Math.abs(ms) / 60_000))} мин`;

type Enabled = Extract<CloudInfo, { enabled: true }>;

export function CloudTab() {
  const { data } = useHall();
  const toast = useToast();
  const [info, setInfo] = createSignal<CloudInfo | null>(null);

  const load = () => get<CloudInfo>('/cloud').then(setInfo).catch(toast.error);
  // Подробности перечитываются, когда меняется короткая сводка из опроса зала
  const stamp = () => {
    const b = data()?.cloud;
    return b ? `${b.linked}:${b.revoked}:${b.pending}:${b.rejected}:${b.lastOkAt}:${b.lastError}` : 'off';
  };
  createEffect(on(stamp, () => void load()));

  const enabled = () => {
    const i = info();
    return i?.enabled ? i : null;
  };

  return (
    <Show when={info()} fallback={<div class="py-10 text-center text-sm text-muted">Загрузка…</div>}>
      <Show
        when={enabled()}
        fallback={
          <Card title="Сайт Tillo" class="max-w-2xl">
            <div class="p-4">
              <Note>В живом зале для показа связь с сайтом выключена — чтобы придуманные сессии не попали в отчёты настоящего бизнеса. В рабочей кассе здесь подключение к сайту.</Note>
            </div>
          </Card>
        }
      >
        {(i) => (
          <>
            <LicenseCard />
            <Show when={i().linked} fallback={<Pairing info={i()} reload={load} />}>
              <Linked info={i()} reload={load} />
            </Show>
          </>
        )}
      </Show>
    </Show>
  );
}

function Pairing(props: { info: Enabled; reload: () => Promise<unknown> }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [code, setCode] = createSignal('');

  const pair = () =>
    run(async () => {
      const out = await post<{ business: string }>('/cloud/pair', { code: code() });
      setCode('');
      toast.ok(`Касса подключена к «${out.business}»`);
      await Promise.all([refresh(), props.reload()]);
    });

  return (
    <Card title="Подключить кассу к сайту Tillo" class="max-w-2xl">
      <div class="space-y-4 p-4">
        <Show when={props.info.revoked}>
          <Note tone="out">На сайте эту кассу отключили. Продажи в зале идут как обычно и копятся в очереди — подключите кассу заново, и они уйдут на сайт.</Note>
        </Show>
        <p class="text-sm text-muted">Касса работает и без сайта. С подключением владелец видит на сайте компьютеры, кто занят, и выручку зала — с любого телефона.</p>
        <ol class="space-y-2 text-sm">
          <li class="flex gap-3">
            <span class="num grid size-6 shrink-0 place-items-center rounded-full bg-surface-3 text-[12px] font-bold">1</span>
            <span>
              Владелец открывает на сайте <span class="font-semibold">Настройки → «ПК-зал»</span> и нажимает «Подключить приложение». Сайт покажет код из шести цифр — он действует 10 минут. Если такой вкладки нет (клуб ещё и с приставками) — карточка «ПК-зал» внизу вкладки «Точки».
            </span>
          </li>
          <li class="flex gap-3">
            <span class="num grid size-6 shrink-0 place-items-center rounded-full bg-surface-3 text-[12px] font-bold">2</span>
            <span>Введите этот код здесь.</span>
          </li>
        </ol>
        <form
          class="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code().length === 6) void pair();
          }}
        >
          <Input
            inputMode="numeric"
            autocomplete="off"
            aria-label="Код с сайта"
            placeholder="000000"
            class="num max-w-48 text-center text-xl tracking-[0.3em]"
            value={code()}
            onValue={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
          />
          <Button type="submit" variant="primary" disabled={code().length !== 6} busy={busy()}>
            Подключить
          </Button>
        </form>
        <Show when={props.info.pending > 0}>
          <Note>В очереди уже ждут сессии: {props.info.pending}. После подключения они уйдут на сайт.</Note>
        </Show>
        <div class="text-[12px] text-faint">Сайт: {props.info.url.replace(/^https?:\/\//, '')}</div>
      </div>
    </Card>
  );
}

function Linked(props: { info: Enabled; reload: () => Promise<unknown> }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [unlinking, setUnlinking] = createSignal(false);
  const skew = () => {
    const s = props.info.clockSkewMs;
    return s !== null && Math.abs(s) >= SKEW_WARN_MS ? s : null;
  };

  const act = (path: string, done: (out: { lastError: string | null }) => string) =>
    run(async () => {
      const out = await post<{ lastError: string | null }>(path);
      if (out.lastError) throw new Error(out.lastError);
      toast.ok(done(out));
      await Promise.all([refresh(), props.reload()]);
    }).finally(() => void props.reload());

  const restore = () =>
    run(async () => {
      const { added } = await post<{ added: number }>('/cloud/guests');
      toast.ok(added ? `Добавлено гостей: ${added}` : 'Новых гостей на сайте нет');
    });

  const unlink = () =>
    run(async () => {
      await post('/cloud/unlink');
      setUnlinking(false);
      toast.ok('Касса отключена от сайта');
      await Promise.all([refresh(), props.reload()]);
    });

  return (
    <div class="max-w-2xl space-y-4">
      <Card
        title={`Подключено: ${props.info.business}`}
        action={
          <Button size="sm" busy={busy()} onClick={() => void act('/cloud/sync', () => 'Обмен с сайтом прошёл')}>
            Отправить сейчас
          </Button>
        }
      >
        <div class="space-y-3 p-4">
          <Show when={props.info.lastError} fallback={<Note tone="in">Сайт на связи: компьютеры, статусы и завершённые сессии уходят сами.</Note>}>
            {(err) => <Note tone="warn">{err()}. Зал работает как обычно, сессии ждут в очереди и уйдут, когда связь вернётся.</Note>}
          </Show>
          <Show when={skew()}>{(s) => <Note tone="warn">{skewText(s())}. Сайт отклоняет сессии «из будущего» — поправьте время на компьютере кассы.</Note>}</Show>
          <div class="rounded-[12px] border border-border px-4 py-2">
            <Line label="Касса на сайте" value={props.info.app} />
            <Line label="Подключена" value={props.info.pairedAt ? dayClock(props.info.pairedAt) : '—'} />
            <Line label="Последний обмен" value={props.info.lastOkAt ? dayClock(props.info.lastOkAt) : 'ещё не было'} />
            <Line label="Подключение" value={props.info.live ? 'постоянное — сайт сообщает новое сразу' : 'обычные запросы раз в 15 секунд'} />
            <Line label="Ждут отправки" value={props.info.pending} tone={props.info.pending > 0 ? 'warn' : undefined} />
            <Show when={props.info.rejected > 0}>
              <Line label="Сайт отклонил" value={props.info.rejected} tone="out" />
            </Show>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setUnlinking(true)}>
            Отключить кассу от сайта
          </Button>
        </div>
      </Card>

      <Show when={props.info.rejectedItems.length > 0}>
        <Card
          title="Сайт не принял"
          action={
            <Button size="sm" variant="primary" busy={busy()} onClick={() => void act('/cloud/retry', () => 'Отправлено ещё раз')}>
              Отправить ещё раз
            </Button>
          }
        >
          <ul class="divide-y divide-border">
            <For each={props.info.rejectedItems}>
              {(s) => (
                <li class="flex items-center justify-between gap-3 px-4 py-2.5">
                  <div class="min-w-0">
                    <div class="text-sm font-bold">
                      {s.title}
                      <Show when={s.at}>{(at) => <span class="ml-2 text-[12px] font-medium text-muted">{dayClock(at())}</span>}</Show>
                    </div>
                    <div class="text-[12px] text-out">{s.error}</div>
                  </div>
                  <div class="num shrink-0 text-sm font-bold">{sum(s.amount)}</div>
                </li>
              )}
            </For>
          </ul>
          <div class="border-t border-border p-4">
            <Note>Это в кассе и в смене учтено, на сайт не попало. Устраните причину (чаще всего — неверное время на компьютере кассы) и отправьте ещё раз.</Note>
          </div>
        </Card>
      </Show>

      <Card title="Гости с сайта">
        <div class="space-y-3 p-4">
          <p class="text-sm text-muted">После переустановки кассы или потери её базы гостей и балансы можно взять с сайта. Добавятся только те гости, которых в кассе нет; логин и ПИН им нужно задать заново.</p>
          <Button size="sm" busy={busy()} onClick={() => void restore()}>
            Загрузить гостей с сайта
          </Button>
        </div>
      </Card>

      <Show when={unlinking()}>
        <Confirm
          title="Отключить кассу от сайта?"
          text="Зал продолжит работать, но сайт перестанет получать компьютеры и выручку. Подключить снова можно новым кодом."
          confirmLabel="Отключить"
          danger
          busy={busy()}
          onConfirm={() => void unlink()}
          onCancel={() => setUnlinking(false)}
        />
      </Show>
    </div>
  );
}

/** Лицензия кассы: подписана сайтом, продлевается сама, пока подписка бизнеса действует */
function LicenseCard() {
  const { data } = useHall();
  return (
    <Show when={data()?.license}>
      {(lic) => {
        const tone = () => (lic().state === 'expired' ? 'out' : lic().state === 'warn' ? 'warn' : lic().state === 'ok' ? 'in' : 'muted');
        return (
          <Card title="Лицензия кассы" class="max-w-2xl">
            <div class="space-y-2 p-4">
              <Note tone={tone()}>{lic().message}</Note>
              <Show when={lic().until !== null}>
                <div class="text-[13px] text-muted">
                  Действует до {dayClock(lic().until!)}; продлевается сама при каждом обмене с сайтом, пока подписка бизнеса действует. Без интернета касса работает по последней лицензии до этого срока; потом новые сессии не продаются, а идущие не прерываются.
                </div>
              </Show>
              <Show when={lic().error}>
                <Note tone="warn">Последняя лицензия не принята: {lic().error}</Note>
              </Show>
            </div>
          </Card>
        );
      }}
    </Show>
  );
}
