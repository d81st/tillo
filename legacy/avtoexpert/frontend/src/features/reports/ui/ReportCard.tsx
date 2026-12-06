import { Download, Loader2, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { getStatusConfig } from '@/lib/status-variants';
import { formatDate, formatProgress } from '@/shared/lib/formatters';
import { notify } from '@/shared/notifications/notify';
import { documentService } from '../api/documentApi';
import { describeIncompleteError } from '../lib/incompleteError';
import type { Report } from '../types';
import { EditedBadge } from './EditedBadge';

export interface ReportCardProps {
  report: Report;
  onDelete: (reportId: string) => void | Promise<void>;
  isDeletePending: boolean;
}

const TOTAL_STEPS = 5;

/**
 * Компактная карточка на главной: номер, статус, машина, владелец, дата.
 * Сама карточка не нажимается — только кнопки, чтобы случайный клик ничего не
 * открывал. Удалить с главной можно только черновик (с вводом его номера);
 * заполненное — на его странице. Скачанное (выданное) не удаляется вовсе.
 */
export function ReportCard({ report, onDelete, isDeletePending }: ReportCardProps) {
  const navigate = useNavigate();
  const [isDownloading, setIsDownloading] = useState(false);
  const { variant, label } = getStatusConfig(report.status);
  const isComplete = report.status === 'complete';
  const car = [report.car_model, report.license_plate].filter(Boolean).join(' · ');

  const handleDownload = async () => {
    setIsDownloading(true);
    try {
      await documentService.downloadDocument(
        `/api/reports/${report.id}/download`,
        `report_${report.report_number || report.id}.docx`,
      );
    } catch (err) {
      notify.error(describeIncompleteError(err) ?? (err as Error).message);
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <Card data-testid={`report-card-${report.id}`} className="gap-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="font-semibold">№ {report.report_number || '—'}</span>
        <div className="ml-auto flex gap-1">
          {report.edited_after_issue && (
            <EditedBadge short issuedAt={report.issued_at} changedAt={report.content_changed_at} />
          )}
          <Badge variant={variant}>{label}</Badge>
        </div>
      </div>

      <div className="min-w-0 space-y-0.5 text-sm">
        <p className="truncate">{car || 'Машина не указана'}</p>
        <p className="flex justify-between gap-2 text-muted-foreground">
          <span className="truncate">{report.owner_name || 'Владелец не указан'}</span>
          <span className="shrink-0 tabular-nums">{formatDate(report.report_date)}</span>
        </p>
      </div>

      {!isComplete && (
        <div className="flex items-center gap-2">
          <div className="h-1.5 flex-1 rounded-full bg-muted">
            <div
              className="h-1.5 rounded-full bg-primary"
              style={{ width: `${(report.current_step / TOTAL_STEPS) * 100}%` }}
            />
          </div>
          <span className="text-xs text-muted-foreground">
            {formatProgress(report.current_step)}
          </span>
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border pt-2">
        <Button
          size="sm"
          variant="outline"
          className="flex-1"
          onClick={() => navigate(`/report/${report.id}/view`)}
        >
          Открыть
        </Button>
        {isComplete ? (
          <Button
            size="sm"
            variant="success"
            className="flex-1"
            disabled={isDownloading}
            onClick={handleDownload}
          >
            {isDownloading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            Скачать
          </Button>
        ) : report.issued_at ? null : (
          <ConfirmButton
            title={`Удалить заключение № ${report.report_number}?`}
            description="Заключение и его фото удалятся без возможности восстановления."
            confirmText={report.report_number || undefined}
            onConfirm={() => onDelete(report.id)}
          >
            <Button
              size="sm"
              variant="ghost"
              className="ml-2 text-muted-foreground hover:text-destructive"
              aria-label={`Удалить заключение № ${report.report_number}`}
              title="Удалить черновик"
              disabled={isDeletePending}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </ConfirmButton>
        )}
      </div>
    </Card>
  );
}

export default ReportCard;
