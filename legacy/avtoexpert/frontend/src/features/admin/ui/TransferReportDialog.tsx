import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { AppAlert } from '@/components/ui/app-alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { notify } from '@/shared/notifications/notify';
import { adminService } from '../api/adminApi';
import { adminQueryKeys, useAdminCreatorsQuery } from '../model/adminQueries';
import type { AdminReport } from '../types';

/**
 * Передать заключение другому работнику (уволился, заболел, тестовые
 * заключения администратора). Только действующим работникам: администратор
 * заключения не изменяет. Эксперт с тем же ФИО у нового владельца
 * подбирается сервером или создаётся.
 */
export function TransferReportDialog({
  report,
  onClose,
}: {
  report: AdminReport | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const creatorsQuery = useAdminCreatorsQuery();
  const [target, setTarget] = useState('');

  const workers = (creatorsQuery.data ?? []).filter(
    (c) => c.role === 'creator' && !c.disabled_at && c.id !== report?.creatorId,
  );

  const close = () => {
    setTarget('');
    onClose();
  };

  const transfer = useMutation({
    mutationFn: () => adminService.transferReport(report?.id ?? '', target),
    onSuccess: ({ expertCreated }) => {
      const worker = workers.find((w) => w.id === target);
      notify.success(
        `Заключение № ${report?.reportNumber ?? ''} передано: ${worker?.full_name ?? ''}` +
          (expertCreated ? '. Эксперт добавлен в его список экспертов' : ''),
      );
      void queryClient.invalidateQueries({ queryKey: adminQueryKeys.all });
      close();
    },
  });

  return (
    <Dialog open={report !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Передать заключение № {report?.reportNumber ?? '—'}</DialogTitle>
          <DialogDescription>
            Сейчас у: {report?.creatorName ?? '—'}. Новый владелец сможет изменять заключение, а
            прежний его больше не увидит. Эксперт останется тем же.
          </DialogDescription>
        </DialogHeader>
        {creatorsQuery.isLoading ? (
          <Loader2 className="mx-auto size-6 animate-spin text-muted-foreground" />
        ) : workers.length === 0 ? (
          <AppAlert
            type="info"
            message="Нет работника, которому можно передать. Добавьте сотрудника с ролью «Работник» на вкладке «Сотрудники»."
          />
        ) : (
          <RadioGroup value={target} onValueChange={setTarget} className="max-h-72 overflow-y-auto">
            {workers.map((w) => (
              <div key={w.id} className="flex items-center gap-2">
                <RadioGroupItem value={w.id} id={`transfer-${w.id}`} />
                <Label htmlFor={`transfer-${w.id}`} className="font-normal">
                  {w.full_name}{' '}
                  <span className="font-mono text-xs text-muted-foreground">{w.login}</span>
                </Label>
              </div>
            ))}
          </RadioGroup>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Отмена
          </Button>
          <Button disabled={!target || transfer.isPending} onClick={() => transfer.mutate()}>
            {transfer.isPending && <Loader2 className="animate-spin" />}
            Передать
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
