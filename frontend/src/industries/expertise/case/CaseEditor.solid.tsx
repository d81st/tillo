/** @jsxImportSource solid-js */
import { createSignal, For, Match, Show, Switch } from 'solid-js';
import { formatDate, formatPhone, formatUZS } from '../../../shared/format';
import { saveFile } from '../../../core/documents/documents.api';
import FileGallery from '../../../core/files/components/FileGallery.solid';
import { createMediaQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Link } from '../../../solid/shared/Link.solid';
import { useShell } from '../../../solid/shell';
import { Badge, Button, Chips, useAction } from '../../../solid/shared/ui';
import * as expertiseApi from '../expertise.api';
import { EXPERTISE_STATUS_LABELS, type ExpertiseDetail } from '../expertise.types';
import { createCaseDraft } from './caseDraft';
import { FIELD_LABELS } from './constants';
import PartsSection from './PartsSection.solid';
import SummaryView from './SummaryView.solid';
import TotalsPanel from './TotalsPanel.solid';
import TqySection from './TqySection.solid';
import ValuationSection from './ValuationSection.solid';
import VehicleSection from './VehicleSection.solid';
import WorksSection from './WorksSection.solid';

type Tab = 'car' | 'valuation' | 'works' | 'parts' | 'tqy' | 'photos' | 'summary' | 'totals';

const STATE_TEXT = { saved: 'Сохранено', saving: 'Сохраняем…', error: 'Не сохранено' } as const;
const outBox = 'rounded-md border border-[color-mix(in_srgb,var(--out)_50%,transparent)] bg-[var(--out-soft)] px-3 py-2 text-[14px]';

/**
 * Заключение по делу: автомобиль → оценка → работы → запчасти и материалы → УТС → фото. Правки сохраняются сами,
 * итоги пересчитываются на глазах (на компьютере — справа, на телефоне — вкладка «Итоги» и строка с суммой наверху).
 * Шапка дела, «что осталось заполнить» и поля, которые сейчас не правят, — живые (caseDraft.ts).
 */
export default function CaseEditor(props: { initial: ExpertiseDetail }) {
  const draft = createCaseDraft(props.initial);
  const c = draft.info;
  const ro = draft.ro;
  const { auth } = useShell();
  const { run, pending } = useAction();
  const canDownload = () => auth().can('expertise.manage') || auth().can('expertise.own');
  const fileName = () => `Заключение_${(c().number || String(c().id)).replace(/[^\p{L}\p{N}.-]+/gu, '_')}.docx`;
  // Скачивание — выдача заключения (запоминается); «для проверки» выдачей не считается
  const download = (check: boolean) =>
    void run(async () => {
      await draft.flush();
      saveFile(await expertiseApi.conclusion(c().id, check), fileName());
      await draft.refreshMissing();
    });
  const wide = createMediaQuery('(min-width: 1024px)');
  const [tab, setTab] = createSignal<Tab>('car');
  // На вкладке — сколько на ней ещё не заполнено: видно, куда идти
  const left = (t: Tab) => (ro() ? 0 : draft.missing().filter((m) => m.tab === t).length);
  const withCount = (value: Tab, label: string) => ({ value, label: left(value) > 0 ? `${label} · ${left(value)}` : label });
  const tabs = () => [
    withCount('car', 'Автомобиль'),
    withCount('valuation', 'Оценка'),
    withCount('works', 'Работы'),
    withCount('parts', 'Запчасти'),
    withCount('tqy', 'УТС'),
    withCount('photos', 'Фото'),
    { value: 'summary' as Tab, label: 'Сводка' },
    ...(wide() ? [] : [{ value: 'totals' as Tab, label: 'Итоги' }]),
  ];
  const active = (): Tab => (tab() === 'totals' && wide() ? 'car' : tab());
  // Вернулись с вкладки «Фото» — перечитываем, что осталось заполнить (там могли загрузить или удалить снимки)
  const goTab = (t: Tab) => {
    if (active() === 'photos' && t !== 'photos') void draft.refreshMissing();
    setTab(t);
  };
  const b = draft.basics;
  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <Link to="/expertise" class="inline-flex min-h-10 lg:min-h-9 items-center gap-1 text-[14px] text-primary no-underline">
            <Icon name="chevronLeft" size={16} /> Все дела
          </Link>
          <h1 class="m-0 text-[20px] leading-tight font-bold [overflow-wrap:anywhere]">
            {b().carModel || c().carModel}
            {b().carYear ? `, ${b().carYear}` : ''}
            {b().plate ? ` · ${b().plate}` : ''}
          </h1>
          <div class="text-[13px] text-muted-foreground">
            {c().number ? `№ ${c().number} · ` : ''}
            {c().customerName ? `${c().customerName}${c().customerPhone ? ` · ${formatPhone(c().customerPhone!)}` : ''} · ` : ''}
            принято {formatDate(c().receivedOn)}
            {c().expertName ? ` · эксперт ${c().expertName}` : ''}
          </div>
        </div>
        <div class="flex flex-col items-end gap-1">
          <Badge tone={c().status === 'issued' ? 'success' : c().status === 'cancelled' ? 'neutral' : 'info'}>{EXPERTISE_STATUS_LABELS[c().status]}</Badge>
          <Show when={!ro()}>
            <span class={draft.state() === 'error' ? 'text-[13px] text-money-out' : 'text-[13px] text-muted-foreground'} role="status">
              {STATE_TEXT[draft.state()]}
            </span>
          </Show>
        </div>
      </div>
      <Show when={ro()}>
        <div class="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">
          {c().status === 'issued' || c().status === 'cancelled' ? 'Дело закрыто — данные только для просмотра.' : 'Менять данные может офис или назначенный эксперт.'}
        </div>
      </Show>
      <Show when={draft.conflict()}>
        {(cf) => (
          <div role="alert" class={`flex flex-col gap-2 ${outBox}`}>
            <div>
              <b>{cf().message}.</b> Затронуто: {cf().keys.map((k) => FIELD_LABELS[k] ?? k).join(', ')}.
            </div>
            <div class="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void draft.takeTheirs()}>
                Взять чужое
              </Button>
              <Button size="sm" tone="ghost" onClick={() => void draft.keepMine()}>
                Оставить моё
              </Button>
            </div>
          </div>
        )}
      </Show>
      <Show when={draft.error()}>
        <div class={outBox}>Не сохранилось: {draft.error()}. Исправьте значение — следующая правка сохранит всё.</div>
      </Show>
      <Show when={canDownload()}>
        <div class="flex flex-col gap-1.5 rounded-md border border-border bg-surface-2 px-3 py-2">
          <div class="flex flex-wrap items-center gap-2">
            <Button onClick={() => download(false)} disabled={pending() || !draft.conclusion().ready}>
              Скачать заключение (Word)
            </Button>
            <Button tone="ghost" onClick={() => download(true)} disabled={pending() || !draft.conclusion().ready}>
              Скачать для проверки
            </Button>
            <Show when={!draft.conclusion().ready}>
              <span class="text-[13px] text-muted-foreground">Станет доступно, когда всё будет заполнено</span>
            </Show>
          </div>
          <Show when={draft.conclusion().issued && !draft.conclusion().editedAfterIssue}>
            <div class="text-[13px] text-muted-foreground">
              Выдано {formatDate(draft.conclusion().issuedAt!)}
              {draft.conclusion().issuedBy ? ` · ${draft.conclusion().issuedBy}` : ''}
            </div>
          </Show>
          <Show when={draft.conclusion().issued && draft.conclusion().editedAfterIssue}>
            <div class="rounded-md border border-[color-mix(in_srgb,var(--warn,#d99a00)_50%,transparent)] px-2 py-1.5 text-[14px]">
              <b>Изменено после скачивания</b> ({formatDate(draft.conclusion().issuedAt!)}). Выданный файл устарел — скачайте заключение заново.
            </div>
          </Show>
        </div>
      </Show>
      <Show when={!wide()}>
        <div class="flex items-baseline justify-between gap-2 rounded-md bg-surface-2 px-3 py-2">
          <span class="text-muted-foreground">Общая сумма ущерба</span>
          <b class="tabular-nums">{formatUZS(draft.totals().grandTotal)}</b>
        </div>
      </Show>
      <Show when={!ro() && draft.missing().length > 0}>
        {/* На телефоне список свёрнут (занимает полэкрана), на компьютере раскрыт */}
        <details open={wide()} class="rounded-md border border-border bg-surface-2 px-3 py-1 text-[14px]">
          <summary class="min-h-10 cursor-pointer py-2 font-semibold">Что осталось заполнить ({draft.missing().length})</summary>
          <div class="flex flex-wrap gap-1.5 pb-1">
            <For each={draft.missing()}>
              {(m) => (
                <button type="button" onClick={() => goTab(m.tab as Tab)} class="min-h-10 cursor-pointer rounded-full lg:min-h-8 border border-border bg-background px-3 text-[13px] text-foreground">
                  {m.label}
                </button>
              )}
            </For>
          </div>
          <div class="pb-2 text-[12px] text-muted-foreground">Пока всё не заполнено, дело нельзя отметить «Готово к выдаче».</div>
        </details>
      </Show>
      <Chips scroll value={active()} onChange={goTab} options={tabs()} />
      <div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div class="min-w-0">
          <Switch>
            <Match when={active() === 'car'}>
              <VehicleSection draft={draft} ro={ro()} />
            </Match>
            <Match when={active() === 'valuation'}>
              <ValuationSection draft={draft} ro={ro()} receivedOn={c().receivedOn} />
            </Match>
            <Match when={active() === 'works'}>
              <WorksSection draft={draft} ro={ro()} />
            </Match>
            <Match when={active() === 'parts'}>
              <PartsSection draft={draft} ro={ro()} />
            </Match>
            <Match when={active() === 'tqy'}>
              <TqySection draft={draft} ro={ro()} />
            </Match>
            <Match when={active() === 'photos'}>
              <div class="flex flex-col gap-2">
                <div class="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">
                  В документ попадают <b class="text-foreground">первые 6 фотографий</b> (JPEG и PNG) в том порядке, как они стоят здесь, с подписями. Остальные снимки и PDF остаются в деле. Порядок меняется стрелками, подпись — под фото.
                </div>
                <FileGallery refType="expertise_case" refId={c().id} canEdit={!ro()} title="Снимки и документы по делу" />
              </div>
            </Match>
            <Match when={active() === 'summary'}>
              <SummaryView draft={draft} />
            </Match>
            <Match when={active() === 'totals'}>
              <TotalsPanel draft={draft} />
            </Match>
          </Switch>
        </div>
        <Show when={wide()}>
          <div class="sticky top-[calc(var(--header-h,64px)+12px)]">
            <TotalsPanel draft={draft} />
          </div>
        </Show>
      </div>
    </div>
  );
}
