import { useNavigate } from 'react-router-dom';
import { api } from '../../../shared/api';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Button, Skeleton, useAction, useConfirm, useToast } from '../../../shared/ui';
import { Card, CardTitle } from '@/components/ui/card';

export const menuUrl = (token: string, tableId?: number) => `${window.location.origin}/m/${token}${tableId ? `?t=${tableId}` : ''}`;

/** QR-меню: ссылка, печать наклеек на столы, смена ссылки (старые наклейки перестанут работать) */
export default function QrMenuCard() {
  const q = usePolling(() => api<{ token: string }>('/api/cafe/menu-link'), 0);
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const token = q.data?.token;

  const copy = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(menuUrl(token));
      toast.success('Ссылка скопирована');
    } catch {
      toast.error('Не удалось скопировать — выделите ссылку вручную');
    }
  };
  const reset = async () => {
    const ok = await confirm({ title: 'Сменить ссылку меню?', message: 'Старые QR-наклейки перестанут открывать меню — их нужно будет напечатать заново.', confirmText: 'Сменить', danger: true });
    if (!ok.ok) return;
    const r = await run(() => api<{ token: string }>('/api/cafe/menu-link/reset', { method: 'POST', body: {} }), { success: 'Ссылка изменена — напечатайте новые QR' });
    if (r) q.setData(r);
  };

  return (
    <Card className="flex flex-col gap-2.5">
      <CardTitle>
        <Icon name="scan" size={20} /> QR-меню
      </CardTitle>
      <div className="text-[14px] text-muted-foreground">Гость сканирует код на столе и видит меню с ценами — без приложения и без входа. Цены и блюда берутся из каталога: изменили — меню обновилось.</div>
      {!token ? (
        <Skeleton lines={1} />
      ) : (
        <>
          <div className="break-all rounded-md bg-surface-2 px-3 py-2 font-mono text-[13px]">{menuUrl(token)}</div>
          <div className="flex flex-wrap gap-2 [&_[data-slot=button]]:flex-[1_1_auto]">
            <Button tone="primary" icon="printer" onClick={() => navigate('/print/menu-qr')}>
              QR на столы
            </Button>
            <Button tone="secondary" icon="copy" onClick={copy}>
              Скопировать
            </Button>
            <Button tone="secondary" icon="eye" onClick={() => window.open(menuUrl(token), '_blank', 'noopener')}>
              Открыть
            </Button>
            <Button tone="ghost" icon="refresh" onClick={reset} disabled={pending}>
              Сменить ссылку
            </Button>
          </div>
        </>
      )}
    </Card>
  );
}
