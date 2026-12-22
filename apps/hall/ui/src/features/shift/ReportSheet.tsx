import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { ShiftReport } from '../../shared/types';
import { Button } from '../../shared/ui';
import { reportRows, reportTitle } from './report';

/** X- или Z-отчёт: чек на экране и та же лента на печать (стили .receipt и @media print — index.css) */
export function ReportSheet({ report, onClose }: { report: ShiftReport; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4" role="dialog" aria-modal="true" aria-label={reportTitle(report)}>
      <div className="animate-fade absolute inset-0 bg-black/60" onClick={onClose} />
      <div className="animate-toast relative flex max-h-[calc(100dvh-32px)] w-full max-w-[360px] flex-col gap-3">
        <div className="min-h-0 overflow-y-auto rounded-[8px] shadow-[0_10px_40px_rgba(0,0,0,0.45)]">
          <Receipt report={report} />
        </div>
        <div className="grid shrink-0 grid-cols-[1fr_2fr] gap-2">
          <Button onClick={onClose}>Закрыть</Button>
          <Button variant="primary" onClick={() => window.print()}>
            Печать
          </Button>
        </div>
      </div>
      {createPortal(
        <div className="print-sheet" aria-hidden>
          <Receipt report={report} />
        </div>,
        document.body,
      )}
    </div>
  );
}

function Receipt({ report }: { report: ShiftReport }) {
  return (
    <div className="receipt">
      {reportRows(report).map((r, i) => (
        <div key={i} className={`receipt-${r.kind}`}>
          {r.left && <span>{r.left}</span>}
          {r.right !== undefined && <span>{r.right}</span>}
        </div>
      ))}
    </div>
  );
}
