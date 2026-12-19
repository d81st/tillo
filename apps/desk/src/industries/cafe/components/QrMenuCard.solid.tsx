/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { api } from '../../../shared/api';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { useNavigate } from '../../../solid/shared/router';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../solid/components/ui/parts.solid';
import { Button, Skeleton, useAction, useConfirm, useToast } from '../../../solid/shared/ui';
import { menuUrl } from '../cafe.links';

/**
 * QR-меню (как QrMenuCard.tsx): ссылка, печать наклеек на столы, смена ссылки (старые наклейки перестанут работать).
 * Живые данные (тема cafe): ссылку сменили в другом окне — здесь сразу новая.
 */
export default function QrMenuCard() {
  const q = createLiveQuery({ fetch: () => api<{ token: string }>('/api/cafe/menu-link'), topics: ['cafe'] });
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const token = () => q.data()?.token;

  const copy = async () => {
    const t = token();
    if (!t) return;
    try {
      await navigator.clipboard.writeText(menuUrl(t));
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
    <Card class="flex flex-col gap-2.5">
      <CardTitle>
        <Icon name="scan" size={20} /> QR-меню
      </CardTitle>
      <div class="text-[14px] text-muted-foreground">Гость сканирует код на столе и видит меню с ценами — без приложения и без входа. Цены и блюда берутся из каталога: изменили — меню обновилось.</div>
      <Show when={token()} fallback={<Skeleton lines={1} />}>
        {(t) => (
          <>
            <div class="break-all rounded-md bg-surface-2 px-3 py-2 font-mono text-[13px]">{menuUrl(t())}</div>
            <div class="flex flex-wrap gap-2 [&_[data-slot=button]]:flex-[1_1_auto]">
              <Button tone="primary" icon="printer" onClick={() => navigate('/print/menu-qr')}>
                QR на столы
              </Button>
              <Button tone="secondary" icon="copy" onClick={copy}>
                Скопировать
              </Button>
              <Button tone="secondary" icon="eye" onClick={() => window.open(menuUrl(t()), '_blank', 'noopener')}>
                Открыть
              </Button>
              <Button tone="ghost" icon="refresh" onClick={reset} disabled={pending()}>
                Сменить ссылку
              </Button>
            </div>
          </>
        )}
      </Show>
    </Card>
  );
}
