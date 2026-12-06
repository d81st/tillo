import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../../shared/auth';
import { formatDate, formatPhone, formatUZS } from '../../../shared/format';
import { useMediaQuery } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, Chips, useAction } from '../../../shared/ui';
import { documentsApi } from '../../../core/documents';
import * as expertiseApi from '../expertise.api';
import { FileGallery } from '../../../core/files';
import { EXPERTISE_STATUS_LABELS, type ExpertiseDetail } from '../expertise.types';
import { FIELD_LABELS } from './constants';
import SummaryView from './SummaryView';
import PartsSection from './PartsSection';
import TotalsPanel from './TotalsPanel';
import TqySection from './TqySection';
import ValuationSection from './ValuationSection';
import VehicleSection from './VehicleSection';
import WorksSection from './WorksSection';
import { useCaseDraft } from './useCaseDraft';

type Tab = 'car' | 'valuation' | 'works' | 'parts' | 'tqy' | 'photos' | 'summary' | 'totals';

const STATE_TEXT = { saved: 'Сохранено', saving: 'Сохраняем…', error: 'Не сохранено' } as const;

/**
 * Заключение по делу: автомобиль → оценка → работы → запчасти и материалы → УТС → фото. Правки сохраняются сами,
 * итоги пересчитываются на глазах (на компьютере — справа, на телефоне — вкладка «Итоги» и строка с суммой наверху).
 */
export default function CaseEditor({ initial }: { initial: ExpertiseDetail }) {
  const c = initial.case;
  const ro = !initial.canEdit;
  const draft = useCaseDraft(initial);
  const { can } = useAuth();
  const { run, pending } = useAction();
  const canDownload = can('expertise.manage') || can('expertise.own');
  const fileName = `Заключение_${(c.number || String(c.id)).replace(/[^\p{L}\p{N}.-]+/gu, '_')}.docx`;
  // Скачивание — выдача заключения (запоминается); «для проверки» выдачей не считается
  const download = (check: boolean) =>
    void run(async () => {
      await draft.flush();
      documentsApi.saveFile(await expertiseApi.conclusion(c.id, check), fileName);
      await draft.refreshMissing();
    });
  const wide = useMediaQuery('(min-width: 1024px)');
  const [tab, setTab] = useState<Tab>('car');
  // На вкладке — сколько на ней ещё не заполнено (как отметки разделов в AvtoExpert Pro): видно, куда идти
  const left = (t: Tab) => (ro ? 0 : draft.missing.filter((m) => m.tab === t).length);
  const withCount = (value: Tab, label: string) => ({ value, label: left(value) > 0 ? `${label} · ${left(value)}` : label });
  const tabs: Array<{ value: Tab; label: string }> = [
    withCount('car', 'Автомобиль'),
    withCount('valuation', 'Оценка'),
    withCount('works', 'Работы'),
    withCount('parts', 'Запчасти'),
    withCount('tqy', 'УТС'),
    withCount('photos', 'Фото'),
    { value: 'summary', label: 'Сводка' },
    ...(wide ? [] : [{ value: 'totals' as Tab, label: 'Итоги' }]),
  ];
  const active: Tab = tab === 'totals' && wide ? 'car' : tab;
  // Вернулись с вкладки «Фото» — перечитываем, что осталось заполнить (там могли загрузить или удалить снимки)
  const goTab = (t: Tab) => {
    if (active === 'photos' && t !== 'photos') void draft.refreshMissing();
    setTab(t);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <Link to="/expertise" className="inline-flex min-h-10 lg:min-h-9 items-center gap-1 text-[14px] text-primary no-underline">
            <Icon name="chevronLeft" size={16} /> Все дела
          </Link>
          <h1 className="m-0 text-[20px] leading-tight font-bold [overflow-wrap:anywhere]">
            {draft.basics.carModel || c.carModel}
            {draft.basics.carYear ? `, ${draft.basics.carYear}` : ''}
            {draft.basics.plate ? ` · ${draft.basics.plate}` : ''}
          </h1>
          <div className="text-[13px] text-muted-foreground">
            {c.number ? `№ ${c.number} · ` : ''}
            {c.customerName ? `${c.customerName}${c.customerPhone ? ` · ${formatPhone(c.customerPhone)}` : ''} · ` : ''}
            принято {formatDate(c.receivedOn)}
            {c.expertName ? ` · эксперт ${c.expertName}` : ''}
          </div>
        </div>
        <div className="flex flex-col items-end gap-1">
          <Badge tone={c.status === 'issued' ? 'success' : c.status === 'cancelled' ? 'neutral' : 'info'}>{EXPERTISE_STATUS_LABELS[c.status]}</Badge>
          {!ro && (
            <span className={draft.state === 'error' ? 'text-[13px] text-money-out' : 'text-[13px] text-muted-foreground'} role="status">
              {STATE_TEXT[draft.state]}
            </span>
          )}
        </div>
      </div>
      {ro && <div className="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">{c.status === 'issued' || c.status === 'cancelled' ? 'Дело закрыто — данные только для просмотра.' : 'Менять данные может офис или назначенный эксперт.'}</div>}
      {draft.conflict && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-[color-mix(in_srgb,var(--out)_50%,transparent)] bg-[var(--out-soft)] px-3 py-2 text-[14px]">
          <div>
            <b>{draft.conflict.message}.</b> Затронуто: {draft.conflict.keys.map((k) => FIELD_LABELS[k] ?? k).join(', ')}.
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => void draft.takeTheirs()}>
              Взять чужое
            </Button>
            <Button size="sm" tone="ghost" onClick={() => void draft.keepMine()}>
              Оставить моё
            </Button>
          </div>
        </div>
      )}
      {draft.error && <div className="rounded-md border border-[color-mix(in_srgb,var(--out)_50%,transparent)] bg-[var(--out-soft)] px-3 py-2 text-[14px]">Не сохранилось: {draft.error}. Исправьте значение — следующая правка сохранит всё.</div>}
      {canDownload && (
        <div className="flex flex-col gap-1.5 rounded-md border border-border bg-surface-2 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => download(false)} disabled={pending || !draft.conclusion.ready}>
              Скачать заключение (Word)
            </Button>
            <Button tone="ghost" onClick={() => download(true)} disabled={pending || !draft.conclusion.ready}>
              Скачать для проверки
            </Button>
            {!draft.conclusion.ready && <span className="text-[13px] text-muted-foreground">Станет доступно, когда всё будет заполнено</span>}
          </div>
          {draft.conclusion.issued && !draft.conclusion.editedAfterIssue && (
            <div className="text-[13px] text-muted-foreground">
              Выдано {formatDate(draft.conclusion.issuedAt)}
              {draft.conclusion.issuedBy ? ` · ${draft.conclusion.issuedBy}` : ''}
            </div>
          )}
          {draft.conclusion.issued && draft.conclusion.editedAfterIssue && (
            <div className="rounded-md border border-[color-mix(in_srgb,var(--warn,#d99a00)_50%,transparent)] px-2 py-1.5 text-[14px]">
              <b>Изменено после скачивания</b> ({formatDate(draft.conclusion.issuedAt)}). Выданный файл устарел — скачайте заключение заново.
            </div>
          )}
        </div>
      )}
      {!wide && (
        <div className="flex items-baseline justify-between gap-2 rounded-md bg-surface-2 px-3 py-2">
          <span className="text-muted-foreground">Общая сумма ущерба</span>
          <b className="tabular-nums">{formatUZS(draft.totals.grandTotal)}</b>
        </div>
      )}
      {!ro && draft.missing.length > 0 && (
        // На телефоне список свёрнут (занимает полэкрана), на компьютере раскрыт
        <details open={wide} key={wide ? 'wide' : 'narrow'} className="rounded-md border border-border bg-surface-2 px-3 py-1 text-[14px]">
          <summary className="min-h-10 cursor-pointer py-2 font-semibold">Что осталось заполнить ({draft.missing.length})</summary>
          <div className="flex flex-wrap gap-1.5 pb-1">
            {draft.missing.map((m) => (
              <button key={m.key} type="button" onClick={() => goTab(m.tab)} className="min-h-10 cursor-pointer rounded-full lg:min-h-8 border border-border bg-background px-3 text-[13px] text-foreground">
                {m.label}
              </button>
            ))}
          </div>
          <div className="pb-2 text-[12px] text-muted-foreground">Пока всё не заполнено, дело нельзя отметить «Готово к выдаче».</div>
        </details>
      )}
      <Chips scroll value={active} onChange={goTab} options={tabs} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          {active === 'car' && <VehicleSection draft={draft} ro={ro} />}
          {active === 'valuation' && <ValuationSection draft={draft} ro={ro} receivedOn={c.receivedOn} />}
          {active === 'works' && <WorksSection draft={draft} ro={ro} />}
          {active === 'parts' && <PartsSection draft={draft} ro={ro} />}
          {active === 'tqy' && <TqySection draft={draft} ro={ro} />}
          {active === 'photos' && (
            <div className="flex flex-col gap-2">
              <div className="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">
                В документ попадают <b className="text-foreground">первые 6 фотографий</b> (JPEG и PNG) в том порядке, как они стоят здесь, с подписями. Остальные снимки и PDF остаются в деле. Порядок меняется стрелками, подпись — под фото.
              </div>
              <FileGallery refType="expertise_case" refId={c.id} canEdit={!ro} title="Снимки и документы по делу" />
            </div>
          )}
          {active === 'summary' && <SummaryView draft={draft} />}
          {active === 'totals' && <TotalsPanel draft={draft} />}
        </div>
        {wide && (
          <div className="sticky top-[calc(var(--header-h,64px)+12px)]">
            <TotalsPanel draft={draft} />
          </div>
        )}
      </div>
    </div>
  );
}
