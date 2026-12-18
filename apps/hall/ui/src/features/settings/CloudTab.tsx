import { useCallback, useEffect, useState } from 'react';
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

export function CloudTab() {
  const { data } = useHall();
  const toast = useToast();
  const [info, setInfo] = useState<CloudInfo | null>(null);

  const load = useCallback(() => get<CloudInfo>('/cloud').then(setInfo).catch(toast.error), [toast]);
  // Подробности перечитываются, когда меняется короткая сводка из опроса зала
  const brief = data?.cloud;
  const stamp = brief ? `${brief.linked}:${brief.revoked}:${brief.pending}:${brief.rejected}:${brief.lastOkAt}:${brief.lastError}` : 'off';
  useEffect(() => {
    void load();
  }, [load, stamp]);

  if (!info) return <div className="py-10 text-center text-sm text-muted">Загрузка…</div>;
  if (!info.enabled) {
    return (
      <Card title="Сайт Tillo" className="max-w-2xl">
        <div className="p-4">
          <Note>В живом зале для показа связь с сайтом выключена — чтобы придуманные сессии не попали в отчёты настоящего бизнеса. В рабочей кассе здесь подключение к сайту.</Note>
        </div>
      </Card>
    );
  }
  return (
    <>
      <LicenseCard />
      {info.linked ? <Linked info={info} reload={load} /> : <Pairing info={info} reload={load} />}
    </>
  );
}

function Pairing({ info, reload }: { info: Extract<CloudInfo, { enabled: true }>; reload: () => Promise<unknown> }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [code, setCode] = useState('');

  const pair = () =>
    run(async () => {
      const out = await post<{ business: string }>('/cloud/pair', { code });
      setCode('');
      toast.ok(`Касса подключена к «${out.business}»`);
      await Promise.all([refresh(), reload()]);
    });

  return (
    <Card title="Подключить кассу к сайту Tillo" className="max-w-2xl">
      <div className="space-y-4 p-4">
        {info.revoked && <Note tone="out">На сайте эту кассу отключили. Продажи в зале идут как обычно и копятся в очереди — подключите кассу заново, и они уйдут на сайт.</Note>}
        <p className="text-sm text-muted">Касса работает и без сайта. С подключением владелец видит на сайте компьютеры, кто занят, и выручку зала — с любого телефона.</p>
        <ol className="space-y-2 text-sm">
          <li className="flex gap-3">
            <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-surface-3 text-[12px] font-bold">1</span>
            <span>
              Владелец открывает на сайте <span className="font-semibold">Настройки → «ПК-зал»</span> и нажимает «Подключить приложение». Сайт покажет код из шести цифр — он действует 10 минут. Если такой вкладки нет (клуб ещё и с приставками) — карточка «ПК-зал» внизу вкладки «Точки».
            </span>
          </li>
          <li className="flex gap-3">
            <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-surface-3 text-[12px] font-bold">2</span>
            <span>Введите этот код здесь.</span>
          </li>
        </ol>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.length === 6) void pair();
          }}
        >
          <Input
            inputMode="numeric"
            autoComplete="off"
            aria-label="Код с сайта"
            placeholder="000000"
            className="num max-w-48 text-center text-xl tracking-[0.3em]"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          />
          <Button type="submit" variant="primary" disabled={code.length !== 6} busy={busy}>
            Подключить
          </Button>
        </form>
        {info.pending > 0 && <Note>В очереди уже ждут сессии: {info.pending}. После подключения они уйдут на сайт.</Note>}
        <div className="text-[12px] text-faint">Сайт: {info.url.replace(/^https?:\/\//, '')}</div>
      </div>
    </Card>
  );
}

function Linked({ info, reload }: { info: Extract<CloudInfo, { enabled: true }>; reload: () => Promise<unknown> }) {
  const { refresh } = useHall();
  const toast = useToast();
  const { busy, run } = useAction();
  const [unlinking, setUnlinking] = useState(false);
  const skew = info.clockSkewMs !== null && Math.abs(info.clockSkewMs) >= SKEW_WARN_MS ? info.clockSkewMs : null;

  const act = (path: string, done: (out: { lastError: string | null }) => string) =>
    run(async () => {
      const out = await post<{ lastError: string | null }>(path);
      if (out.lastError) throw new Error(out.lastError);
      toast.ok(done(out));
      await Promise.all([refresh(), reload()]);
    }).finally(() => void reload());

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
      await Promise.all([refresh(), reload()]);
    });

  return (
    <div className="max-w-2xl space-y-4">
      <Card
        title={`Подключено: ${info.business}`}
        action={
          <Button size="sm" busy={busy} onClick={() => void act('/cloud/sync', () => 'Обмен с сайтом прошёл')}>
            Отправить сейчас
          </Button>
        }
      >
        <div className="space-y-3 p-4">
          {info.lastError ? <Note tone="warn">{info.lastError}. Зал работает как обычно, сессии ждут в очереди и уйдут, когда связь вернётся.</Note> : <Note tone="in">Сайт на связи: компьютеры, статусы и завершённые сессии уходят сами.</Note>}
          {skew !== null && <Note tone="warn">{skewText(skew)}. Сайт отклоняет сессии «из будущего» — поправьте время на компьютере кассы.</Note>}
          <div className="rounded-[12px] border border-border px-4 py-2">
            <Line label="Касса на сайте" value={info.app} />
            <Line label="Подключена" value={info.pairedAt ? dayClock(info.pairedAt) : '—'} />
            <Line label="Последний обмен" value={info.lastOkAt ? dayClock(info.lastOkAt) : 'ещё не было'} />
            <Line label="Ждут отправки" value={info.pending} tone={info.pending > 0 ? 'warn' : undefined} />
            {info.rejected > 0 && <Line label="Сайт отклонил" value={info.rejected} tone="out" />}
          </div>
          <Button variant="ghost" size="sm" onClick={() => setUnlinking(true)}>
            Отключить кассу от сайта
          </Button>
        </div>
      </Card>

      {info.rejectedItems.length > 0 && (
        <Card
          title="Сайт не принял"
          action={
            <Button size="sm" variant="primary" busy={busy} onClick={() => void act('/cloud/retry', () => 'Отправлено ещё раз')}>
              Отправить ещё раз
            </Button>
          }
        >
          <ul className="divide-y divide-border">
            {info.rejectedItems.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <div className="text-sm font-bold">
                    {s.title}
                    {s.at && <span className="ml-2 text-[12px] font-medium text-muted">{dayClock(s.at)}</span>}
                  </div>
                  <div className="text-[12px] text-out">{s.error}</div>
                </div>
                <div className="num shrink-0 text-sm font-bold">{sum(s.amount)}</div>
              </li>
            ))}
          </ul>
          <div className="border-t border-border p-4">
            <Note>Это в кассе и в смене учтено, на сайт не попало. Устраните причину (чаще всего — неверное время на компьютере кассы) и отправьте ещё раз.</Note>
          </div>
        </Card>
      )}

      <Card title="Гости с сайта">
        <div className="space-y-3 p-4">
          <p className="text-sm text-muted">После переустановки кассы или потери её базы гостей и балансы можно взять с сайта. Добавятся только те гости, которых в кассе нет; логин и ПИН им нужно задать заново.</p>
          <Button size="sm" busy={busy} onClick={() => void restore()}>
            Загрузить гостей с сайта
          </Button>
        </div>
      </Card>

      {unlinking && (
        <Confirm
          title="Отключить кассу от сайта?"
          text="Зал продолжит работать, но сайт перестанет получать компьютеры и выручку. Подключить снова можно новым кодом."
          confirmLabel="Отключить"
          danger
          busy={busy}
          onConfirm={() => void unlink()}
          onCancel={() => setUnlinking(false)}
        />
      )}
    </div>
  );
}

/** Лицензия кассы: подписана сайтом, продлевается сама, пока подписка бизнеса действует */
function LicenseCard() {
  const { data } = useHall();
  const lic = data?.license;
  if (!lic) return null;
  const tone = lic.state === 'expired' ? 'out' : lic.state === 'warn' ? 'warn' : lic.state === 'ok' ? 'in' : 'muted';
  return (
    <Card title="Лицензия кассы" className="max-w-2xl">
      <div className="space-y-2 p-4">
        <Note tone={tone}>{lic.message}</Note>
        {lic.until !== null && (
          <div className="text-[13px] text-muted">
            Действует до {dayClock(lic.until)}; продлевается сама при каждом обмене с сайтом, пока подписка бизнеса действует. Без интернета касса работает по последней лицензии до этого срока; потом новые сессии не продаются, а идущие не прерываются.
          </div>
        )}
        {lic.error && <Note tone="warn">Последняя лицензия не принята: {lic.error}</Note>}
      </div>
    </Card>
  );
}
