import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Loader2, LogOut, Monitor, Smartphone } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AppLayout from '@/app/routing/AppLayout';
import { AppAlert } from '@/components/ui/app-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmButton } from '@/components/ui/confirm-button';
import { formatDateTime } from '@/shared/lib/formatters';
import { notify } from '@/shared/notifications/notify';
import { authService } from '../api/authApi';
import type { DeviceSession } from '../types/auth';

const SESSIONS_KEY = ['auth', 'sessions'] as const;

const deviceName = (s: DeviceSession) => `${s.browser}, ${s.os}`;

/**
 * Устройства, где выполнен вход: завершить сеанс другого устройства или все
 * сразу. Завершать другие можно, только если на этом устройстве вход выполнен
 * давно (`trust_hours`): посторонний, только что вошедший с украденным паролем,
 * не выкинет владельца. Правило проверяет сервер, страница лишь подсказывает.
 */
export default function DevicesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: SESSIONS_KEY,
    queryFn: authService.getSessions,
    staleTime: 0,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: SESSIONS_KEY });

  const revokeOne = useMutation({
    mutationFn: authService.revokeSession,
    onSuccess: () => {
      notify.success('Сеанс завершён: на том устройстве нужно будет войти заново');
      void refresh();
    },
    onError: () => void refresh(),
  });
  const revokeOthers = useMutation({
    mutationFn: authService.revokeOtherSessions,
    onSuccess: (count) => {
      notify.success(count > 0 ? `Завершено сеансов: ${count}` : 'Других сеансов не было');
      void refresh();
    },
    onError: () => void refresh(),
  });

  const info = query.data;
  const others = info?.sessions.filter((s) => !s.current) ?? [];
  const canManage = info?.can_manage_others ?? false;
  const busy = revokeOne.isPending || revokeOthers.isPending;

  return (
    <AppLayout>
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-xl font-semibold text-foreground">Устройства</h2>
            <p className="mt-1 text-sm text-muted-foreground">Где выполнен вход в ваш аккаунт</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button variant="outline" onClick={() => navigate('/change-password')}>
              <KeyRound />
              Сменить пароль
            </Button>
            <ConfirmButton
              title="Выйти на всех других устройствах?"
              description="На всех устройствах, кроме этого, нужно будет войти заново."
              confirmLabel="Выйти на других"
              onConfirm={() => revokeOthers.mutate()}
            >
              <Button variant="outline" disabled={!canManage || others.length === 0 || busy}>
                <LogOut />
                Выйти на всех других устройствах
              </Button>
            </ConfirmButton>
          </div>
        </div>

        {info && !canManage && others.length > 0 && (
          <AppAlert
            type="info"
            message={`Завершать другие сеансы можно через ${info.trust_hours} ч после входа на этом устройстве — с ${formatDateTime(info.manage_available_at)}. Так посторонний, узнавший пароль, не сможет выкинуть вас. Если устройство потеряно, попросите администратора завершить ваши сеансы.`}
          />
        )}

        {query.isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : query.isError || !info ? (
          <AppAlert type="error" message="Не удалось загрузить список устройств" />
        ) : (
          <ul className="space-y-2">
            {[...info.sessions]
              .sort((a, b) => Number(b.current) - Number(a.current))
              .map((s) => {
                const Icon = s.mobile ? Smartphone : Monitor;
                return (
                  <li key={s.id}>
                    <Card className="p-3">
                      <div className="flex items-center gap-3">
                        <Icon className="size-6 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="flex flex-wrap items-center gap-2 font-medium">
                            {deviceName(s)}
                            {s.current && <Badge variant="complete">Это устройство</Badge>}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            Вход: {formatDateTime(s.created_at)} · Активность:{' '}
                            {formatDateTime(s.last_used_at)}
                            {s.ip && ` · IP ${s.ip}`}
                          </p>
                        </div>
                        {!s.current && (
                          <ConfirmButton
                            title={`Завершить сеанс «${deviceName(s)}»?`}
                            description="На этом устройстве нужно будет войти заново."
                            confirmLabel="Завершить"
                            onConfirm={() => revokeOne.mutate(s.id)}
                          >
                            <Button
                              variant="ghost"
                              size="sm"
                              className="shrink-0 text-muted-foreground hover:text-destructive"
                              disabled={!canManage || busy}
                              title={canManage ? undefined : 'Пока нельзя: см. подсказку выше'}
                            >
                              Завершить
                            </Button>
                          </ConfirmButton>
                        )}
                      </div>
                    </Card>
                  </li>
                );
              })}
          </ul>
        )}
      </div>
    </AppLayout>
  );
}
