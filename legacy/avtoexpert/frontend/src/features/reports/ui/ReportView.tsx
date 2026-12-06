import {
  ArrowLeft,
  CircleAlert,
  CircleCheck,
  Download,
  History,
  Loader2,
  Pencil,
  Trash2,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AppAlert } from '@/components/ui/app-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmButton } from '@/components/ui/confirm-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuthStore } from '@/features/auth';
import { getStatusConfig } from '@/lib/status-variants';
import { cn } from '@/lib/utils';
import { formatDate, formatSum } from '@/shared/lib/formatters';
import { notify } from '@/shared/notifications/notify';
import { documentService } from '../api/documentApi';
import { useDraftAutosave } from '../hooks/useDraftAutosave';
import { useIsMobile } from '../hooks/useIsMobile';
import { describeIncompleteError } from '../lib/incompleteError';
import { hydrateFormFromReport } from '../lib/reportMapper';
import {
  fieldLabel,
  firstIncompleteStep,
  missingBySection,
  type ReportSection,
  SECTIONS,
} from '../lib/sections';
import { WORK_KIND_LABELS, workAmount } from '../lib/works';
import {
  useDeleteReportMutation,
  usePhotosQuery,
  useReportDetailQuery,
  useReportEventsQuery,
  useReportSummaryQuery,
} from '../model/reportQueries';
import { useFormStore } from '../model/useFormStore';
import type { ReportTotalsSummary } from '../types';
import { BlockEditor } from './BlockEditor';
import { EditedBadge } from './EditedBadge';
import { ReportEventList } from './ReportEvents';
import { TotalLossWarning } from './TotalLossWarning';
import { TotalsBreakdown } from './TotalsBreakdown';

const num = (v: number | null | undefined, unit = '') =>
  v === null || v === undefined || Number.isNaN(v)
    ? '—'
    : `${v.toLocaleString('ru-RU')}${unit ? ` ${unit}` : ''}`;
const text = (v: string | null | undefined) => (v?.trim() ? v : '—');

/** Подпись и значение; пустое значение — «—». */
function Item({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('min-w-0', wide && 'sm:col-span-2')}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm font-medium">{children}</dd>
    </div>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">{children}</dl>;
}

/** Строки таблиц только показываются и не меняются местами: ключ — номер. */
const rowKey = (index: number) => `row-${index}`;

/** Простая таблица; на телефоне прокручивается по горизонтали внутри блока. */
function Table({ head, rows, foot }: { head: string[]; rows: ReactNode[][]; foot?: ReactNode[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[480px] text-sm">
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th
                key={h}
                className={cn('px-3 py-2 font-medium', i > 0 && 'whitespace-nowrap text-right')}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={rowKey(r)} className="border-t">
              {row.map((cell, i) => (
                <td
                  key={head[i]}
                  className={cn(
                    'px-3 py-2 align-top',
                    i > 0 && 'whitespace-nowrap text-right tabular-nums',
                  )}
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {foot && (
          <tfoot>
            <tr className="border-t bg-muted/20 font-medium">
              {foot.map((cell, i) => (
                <td
                  key={head[i]}
                  className={cn('px-3 py-2', i > 0 && 'whitespace-nowrap text-right tabular-nums')}
                >
                  {cell}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** Блок раздела: заголовок, отметка «готово / не хватает…» и кнопка правки. */
function Block({
  section,
  missing,
  note,
  onEdit,
  editing,
  locked,
  children,
}: {
  section: ReportSection;
  missing: string[];
  /** Замечание без блокировки (например, «нет фото»). */
  note?: string;
  /** Нет — только просмотр (администратор): кнопки правки не показываются. */
  onEdit?: () => void;
  /** Блок сейчас правится (кнопку прячем). */
  editing?: boolean;
  /** Правится другой блок — кнопка недоступна. */
  locked?: boolean;
  children: ReactNode;
}) {
  const done = missing.length === 0 && !note;
  return (
    <Card className="gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <span
              className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-full text-sm',
                done ? 'bg-success/15 text-success' : 'bg-amber-100 text-amber-800',
              )}
            >
              {done ? <CircleCheck className="size-4" /> : section.step}
            </span>
            {section.title}
          </h2>
          {!done && (
            <p className="mt-1 flex items-start gap-1.5 text-sm text-amber-800">
              <CircleAlert className="mt-0.5 size-4 shrink-0" />
              {missing.length > 0 ? `Не заполнено: ${missing.map(fieldLabel).join(', ')}` : note}
            </p>
          )}
        </div>
        {!editing && onEdit && (
          <Button
            size="sm"
            variant={done ? 'outline' : 'default'}
            onClick={onEdit}
            disabled={locked}
          >
            <Pencil />
            {done ? 'Изменить' : 'Заполнить'}
          </Button>
        )}
      </div>
      {children}
    </Card>
  );
}

function TotalsCard({ totals }: { totals: ReportTotalsSummary | undefined }) {
  if (!totals) return null;
  return (
    <TotalsBreakdown
      input={{
        marketPrice: totals.marketPrice || null,
        averagePrice: totals.averagePrice || null,
        vehicleWearPct: totals.vehicleWearPct,
        partsWearPct: totals.partsWearPct,
        repairTotal: totals.repairTotal,
        laborMarkupPct: totals.laborMarkupPct,
        laborMarkupSum: totals.laborMarkupSum,
        paintTotal: totals.paintTotal,
        worksTotal: totals.worksTotal,
        sparePartsTotal: totals.sparePartsTotal,
        sparePartsWithWear: totals.sparePartsWithWear,
        materialsTotal: totals.materialsTotal,
        tqyPct: totals.tqyPct,
        tqyAmount: totals.tqyAmount,
        grandTotal: totals.grandTotal,
      }}
    />
  );
}

/**
 * Просмотр заключения: все данные по разделам, что не заполнено, таблицы
 * работ, фото и итог. Правка — кнопкой у раздела (открывает мастер на нём).
 */
function ReportView() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const detail = useReportDetailQuery(id);
  const summaryQuery = useReportSummaryQuery(id);
  const photosQuery = usePhotosQuery(id);
  const [isDownloading, setIsDownloading] = useState(false);
  const [openPhoto, setOpenPhoto] = useState<number | null>(null);
  const isMobile = useIsMobile();
  const deleteMutation = useDeleteReportMutation();
  const eventsQuery = useReportEventsQuery(id);
  // Администратор только смотрит и скачивает (изменения закрыты и на сервере).
  const readOnly = useAuthStore((s) => s.user?.role === 'admin');
  const listPath = readOnly ? '/admin' : '/';

  // Правка блоков 1–3 на месте: формы мастера читают данные из store, поэтому
  // он заполняется данными заключения, пока ничего не правится.
  const [editing, setEditing] = useState<1 | 2 | 3 | null>(null);
  useEffect(() => {
    if (detail.data && editing === null) useFormStore.getState().hydrateFromReport(detail.data);
  }, [detail.data, editing]);
  useDraftAutosave(id, editing ?? 0);

  const finishEditing = async () => {
    // Сначала свежие данные, потом закрыть: иначе store заполнился бы старыми.
    await Promise.all([detail.refetch(), summaryQuery.refetch(), eventsQuery.refetch()]);
    setEditing(null);
  };

  if (detail.isLoading || summaryQuery.isLoading) {
    return (
      <div className="flex min-h-[400px] flex-col items-center justify-center">
        <Loader2 className="size-8 animate-spin text-primary" />
        <p className="mt-4 text-muted-foreground">Загрузка заключения...</p>
      </div>
    );
  }
  if (!detail.data || !summaryQuery.data) {
    return <AppAlert type="error" message="Не удалось загрузить заключение" />;
  }

  const report = detail.data;
  const summary = summaryQuery.data;
  const { step1, step2, step3, step4 } = hydrateFormFromReport(report);
  const by = missingBySection(summary.missing);
  const isMissing = (field: string) => summary.missing.includes(field);
  const photos = photosQuery.data ?? [];
  const isComplete = summary.status === 'complete';
  const { variant, label } = getStatusConfig(summary.status);
  const expertName = typeof report.expert_name === 'string' ? report.expert_name : null;
  const edit = (step: number) => navigate(`/report/${id}?step=${step}`);
  /** «Изменить» у блоков 1–3 — правка на месте, у остальных — мастер. */
  const editBlock = (step: number) => (step <= 3 ? setEditing(step as 1 | 2 | 3) : edit(step));
  /** Обработчик правки раздела; при просмотре администратором — нет. */
  const editAction = (step: number) => (readOnly ? undefined : () => editBlock(step));
  const creatorName = typeof report.creator_name === 'string' ? report.creator_name : null;
  const editor = (step: 1 | 2 | 3, readView: ReactNode) =>
    editing === step ? (
      <>
        <BlockEditor step={step} onDone={finishEditing} onOpenWizard={() => edit(step)} />
        {isMobile && readView}
      </>
    ) : (
      readView
    );
  const rate = step4?.hourly_rate ?? 0;
  const t = summary.totals;

  const handleDownload = async () => {
    setIsDownloading(true);
    try {
      await documentService.downloadDocument(
        `/api/reports/${id}/download`,
        `report_${step1.report_number || id}.docx`,
      );
    } catch (err) {
      notify.error(describeIncompleteError(err) ?? (err as Error).message);
    } finally {
      setIsDownloading(false);
      void eventsQuery.refetch();
    }
  };

  const handleDelete = async (reason?: string) => {
    try {
      await deleteMutation.mutateAsync({ id, reason });
      notify.success(`Заключение № ${step1.report_number} удалено`);
      navigate(listPath, { replace: true });
    } catch {
      // Ошибку показывает общий обработчик запросов.
    }
  };

  const analogs = ([1, 2, 3] as const)
    .map((n) => ({
      n,
      price: step3?.[`analog${n}_price`] ?? 0,
      mileage: step3?.[`analog${n}_mileage`] ?? 0,
      source: step3?.[`analog${n}_source`],
    }))
    .filter((a) => a.price > 0);

  const sectionOf = (step: number) => SECTIONS[step - 1] as ReportSection;

  return (
    <div className="app-shell py-4 sm:py-8">
      <div className="mx-auto max-w-6xl px-3 sm:px-4">
        <div className="surface-card mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 sm:mb-6 sm:p-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="brand-title text-xl font-bold sm:text-2xl">
                Заключение № {text(step1.report_number)}
              </h1>
              <Badge variant={variant}>{label}</Badge>
              {summary.editedAfterIssue && (
                <EditedBadge issuedAt={summary.issuedAt} changedAt={summary.contentChangedAt} />
              )}
            </div>
            <p className="page-subtitle mt-1 text-sm">
              {formatDate(step1.report_date)} · {expertName ?? 'эксперт не выбран'}
              {readOnly && creatorName && ` · Работник: ${creatorName}`}
            </p>
          </div>
          <Button variant="outline" onClick={() => navigate(listPath)}>
            <ArrowLeft />К списку
          </Button>
        </div>

        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:gap-6">
          <div className="min-w-0 space-y-4">
            <Block
              section={sectionOf(1)}
              missing={by[1] ?? []}
              onEdit={editAction(1)}
              editing={editing === 1 && !isMobile}
              locked={editing !== null && editing !== 1}
            >
              {editor(
                1,
                <Grid>
                  <Item label="Номер заключения">{text(step1.report_number)}</Item>
                  <Item label="Эксперт">{text(expertName)}</Item>
                  <Item label="Дата заключения">{formatDate(step1.report_date)}</Item>
                  <Item label="Дата подачи заявки">{formatDate(step1.application_date)}</Item>
                </Grid>,
              )}
            </Block>

            <Block
              section={sectionOf(2)}
              missing={by[2] ?? []}
              onEdit={editAction(2)}
              editing={editing === 2 && !isMobile}
              locked={editing !== null && editing !== 2}
            >
              {editor(
                2,
                step2 ? (
                  <Grid>
                    <Item label="Модель">{text(step2.car_model)}</Item>
                    <Item label="Год выпуска">{isMissing('car_year') ? '—' : step2.car_year}</Item>
                    <Item label="Цвет">{text(step2.car_color)}</Item>
                    <Item label="Тип кузова">{text(step2.body_type)}</Item>
                    <Item label="Госномер">{text(step2.license_plate)}</Item>
                    <Item label="VIN">{text(step2.vin_code)}</Item>
                    <Item label="Номер двигателя">{text(step2.engine_number)}</Item>
                    <Item label="Коробка передач">{text(step2.transmission_type)}</Item>
                    <Item label="Одометр">
                      {isMissing('mileage') ? '—' : num(step2.mileage, 'км')}
                      {step2.odometer_status === 'Неисправен' && ' (неисправен)'}
                    </Item>
                    <Item label="Владелец">{text(step2.owner_name)}</Item>
                    <Item label="Техпаспорт" wide>
                      {text(step2.tech_passport)}
                      {step2.tech_passport_place && `, выдан: ${step2.tech_passport_place}`}
                    </Item>
                    {step2.manufacturer && <Item label="Производитель">{step2.manufacturer}</Item>}
                    {step2.modification && <Item label="Модификация">{step2.modification}</Item>}
                    {step2.equipment && <Item label="Комплектация">{step2.equipment}</Item>}
                    {step2.paint_type && <Item label="Тип покраски">{step2.paint_type}</Item>}
                  </Grid>
                ) : (
                  <p className="text-sm text-muted-foreground">Раздел ещё не заполнялся.</p>
                ),
              )}
            </Block>

            <Block
              section={sectionOf(3)}
              missing={by[3] ?? []}
              onEdit={editAction(3)}
              editing={editing === 3 && !isMobile}
              locked={editing !== null && editing !== 3}
            >
              {editor(
                3,
                step3 ? (
                  <div className="space-y-4">
                    <Grid>
                      <Item label="Статус производства">
                        {text(step3.production_status)}
                        {step3.production_stop_year ? ` (${step3.production_stop_year})` : ''}
                      </Item>
                      <Item label="Класс автомобиля">{text(step3.car_class)}</Item>
                      <Item label="Цена нового автомобиля">
                        {step3.factory_price ? formatSum(step3.factory_price) : '—'}
                      </Item>
                      <Item label="Коэффициент торга">
                        {step3.bargain_pct ? `${step3.bargain_pct}%` : '—'}
                      </Item>
                    </Grid>
                    {analogs.length > 0 && (
                      <Table
                        head={['Аналог', 'Пробег', 'Цена']}
                        rows={analogs.map((a) => [
                          <span key="n">
                            Аналог {a.n}
                            {a.source && (
                              <span className="block text-xs text-muted-foreground">
                                {a.source}
                              </span>
                            )}
                          </span>,
                          num(a.mileage, 'км'),
                          formatSum(a.price),
                        ])}
                      />
                    )}
                    <Grid>
                      <Item label="Средняя цена аналогов">
                        {t.averagePrice ? formatSum(t.averagePrice) : '—'}
                      </Item>
                      <Item label="Рыночная стоимость">
                        {t.marketPrice ? formatSum(t.marketPrice) : '—'}
                      </Item>
                      <Item label="Износ автомобиля">
                        {t.vehicleWearPct != null ? `${num(t.vehicleWearPct)}%` : '—'}
                      </Item>
                      <Item label="Износ запчастей">{num(t.partsWearPct)}%</Item>
                    </Grid>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Раздел ещё не заполнялся.</p>
                ),
              )}
            </Block>

            <Block section={sectionOf(4)} missing={by[4] ?? []} onEdit={editAction(4)}>
              {step4 ? (
                <div className="space-y-4">
                  {step4.damages.length > 0 && (
                    <Table
                      head={['Повреждённая часть', 'Повреждение']}
                      rows={step4.damages.map((d) => [
                        d.part,
                        d.note?.trim() ? `${d.damage} (${d.note.trim()})` : d.damage,
                      ])}
                    />
                  )}
                  <Grid>
                    <Item label="Нормо-час">{rate ? formatSum(rate) : '—'}</Item>
                    {(step4.hourly_sources?.length ?? 0) > 0 && (
                      <Item label="СТО">
                        {step4.hourly_sources?.map((src) => src.name).join(', ')}
                      </Item>
                    )}
                  </Grid>
                  {step4.repair_works.length > 0 && (
                    <Table
                      head={['Работа', 'Н/ч × кол-во', 'Сумма']}
                      rows={step4.repair_works.map((w) => [
                        <span key="n">
                          {w.part_name}
                          <span className="block text-xs text-muted-foreground">
                            {WORK_KIND_LABELS[w.kind]}
                          </span>
                        </span>,
                        `${num(w.hours)} × ${num(w.qty)}`,
                        formatSum(workAmount(w.hours, w.qty, rate)),
                      ])}
                      foot={['Итого работы', '', formatSum(t.repairTotal)]}
                    />
                  )}
                  {step4.paint_works.length > 0 && (
                    <Table
                      head={['Окраска', 'Окраска, н/ч', 'Полировка, н/ч', 'Сумма']}
                      rows={step4.paint_works.map((w) => [
                        w.part_name,
                        num(w.paint_hours),
                        num(w.polish_hours),
                        formatSum(
                          workAmount(w.paint_hours, 1, rate) + workAmount(w.polish_hours, 1, rate),
                        ),
                      ])}
                      foot={['Итого окраска', '', '', formatSum(t.paintTotal)]}
                    />
                  )}
                  {step4.spare_parts.length > 0 && (
                    <Table
                      head={['Запчасть', 'Кол-во', 'Цена', 'Сумма']}
                      rows={step4.spare_parts.map((p) => [
                        p.name,
                        num(p.qty),
                        formatSum(p.price),
                        formatSum(p.price * p.qty),
                      ])}
                      foot={[
                        `С износом ${num(t.partsWearPct)}%`,
                        '',
                        '',
                        formatSum(t.sparePartsWithWear),
                      ]}
                    />
                  )}
                  {step4.materials.length > 0 && (
                    <Table
                      head={['Материал', 'Кол-во', 'Цена', 'Сумма']}
                      rows={step4.materials.map((m) => [
                        m.name,
                        `${num(m.qty)}${m.unit ? ` ${m.unit}` : ''}`,
                        formatSum(m.price),
                        formatSum(Math.round(m.price * m.qty)),
                      ])}
                      foot={['Итого материалы', '', '', formatSum(t.materialsTotal)]}
                    />
                  )}
                  {t.tqyPct !== null && (
                    <Grid>
                      <Item label="УТС">
                        {num(t.tqyPct)}% — {formatSum(t.tqyAmount)}
                      </Item>
                    </Grid>
                  )}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Раздел ещё не заполнялся.</p>
              )}
            </Block>

            <Block
              section={sectionOf(5)}
              missing={by[5] ?? []}
              note={photos.length === 0 ? 'Фото нет' : undefined}
              onEdit={editAction(5)}
            >
              {photos.length > 0 ? (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {photos.map((p, i) => (
                    <li key={p.id} className="space-y-1">
                      <button
                        type="button"
                        onClick={() => setOpenPhoto(i)}
                        className="block w-full overflow-hidden rounded-lg border text-left hover:opacity-90"
                      >
                        <img
                          src={p.url}
                          alt={p.caption || `Фото ${i + 1}`}
                          className="aspect-[4/3] w-full object-cover"
                        />
                      </button>
                      {p.caption && <p className="text-xs text-muted-foreground">{p.caption}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Добавьте хотя бы одно фото повреждений: без него заключение не будет заполненным.
                  Фото попадут в документ.
                </p>
              )}
            </Block>
            <Dialog
              open={openPhoto !== null && photos[openPhoto] !== undefined}
              onOpenChange={(next) => {
                if (!next) setOpenPhoto(null);
              }}
            >
              <DialogContent className="max-w-3xl">
                <DialogHeader>
                  <DialogTitle>
                    {photos[openPhoto ?? -1]?.caption?.trim() || `Фото ${(openPhoto ?? 0) + 1}`}
                  </DialogTitle>
                  <DialogDescription>Фото повреждения из заключения.</DialogDescription>
                </DialogHeader>
                {openPhoto !== null && photos[openPhoto] && (
                  <img
                    src={photos[openPhoto].url}
                    alt={photos[openPhoto].caption || `Фото ${openPhoto + 1}`}
                    className="max-h-[70vh] w-full rounded-md object-contain"
                  />
                )}
              </DialogContent>
            </Dialog>
            <Card className="gap-3 p-4 sm:p-5">
              <h2 className="flex items-center gap-2 text-lg font-semibold">
                <History className="size-5 text-muted-foreground" />
                Журнал действий
              </h2>
              {eventsQuery.isLoading ? (
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              ) : (
                <ReportEventList events={eventsQuery.data ?? []} />
              )}
            </Card>
          </div>

          <aside className="space-y-4 lg:sticky lg:top-20">
            <Card className="gap-4 p-4">
              <h3 className="font-semibold">Итог</h3>
              <TotalsCard totals={t} />
              <TotalLossWarning
                repairCost={t.worksTotal + t.sparePartsWithWear + t.materialsTotal}
                marketPrice={t.marketPrice}
              />
              {isComplete ? (
                <Button
                  variant="success"
                  className="w-full"
                  disabled={isDownloading}
                  onClick={handleDownload}
                >
                  {isDownloading ? <Loader2 className="animate-spin" /> : <Download />}
                  Скачать .docx
                </Button>
              ) : readOnly ? (
                <p className="text-sm text-muted-foreground">
                  Скачать можно, когда работник заполнит все разделы.
                </p>
              ) : (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground">
                    Скачать можно, когда заполнены все разделы.
                  </p>
                  <Button
                    className="w-full"
                    onClick={() => edit(firstIncompleteStep(summary.missing) ?? 1)}
                  >
                    <Pencil />
                    Продолжить заполнение
                  </Button>
                </div>
              )}
              {summary.editedAfterIssue && (
                <p className="text-sm text-muted-foreground">
                  {readOnly
                    ? 'После скачивания работник менял данные: выданный клиенту документ отличается от заключения.'
                    : 'После скачивания данные менялись: скачайте документ заново, чтобы он совпадал с заключением.'}
                </p>
              )}
            </Card>
            {readOnly ? (
              <p className="px-1 text-xs text-muted-foreground">
                Просмотр администратором: изменить или удалить заключение может только работник.
                Скачивание здесь не отмечает документ выданным.
              </p>
            ) : (
              <ConfirmButton
                title={`Удалить заключение № ${step1.report_number}?`}
                description={
                  summary.issuedAt
                    ? 'Документ уже скачивали (выдан клиенту). Заключение, его фото и данные удалятся без возможности восстановления, а в журнале останется запись: кто, когда и почему удалил.'
                    : 'Заключение, его фото и данные удалятся без возможности восстановления.'
                }
                confirmText={step1.report_number || undefined}
                reasonLabel={summary.issuedAt ? 'Причина удаления' : undefined}
                onConfirm={handleDelete}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full text-muted-foreground hover:text-destructive"
                  disabled={deleteMutation.isPending}
                >
                  <Trash2 />
                  Удалить заключение
                </Button>
              </ConfirmButton>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

export default ReportView;
