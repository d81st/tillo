import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';
import { KeyRound, Loader2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AppLayout from '@/app/routing/AppLayout';
import { AppAlert } from '@/components/ui/app-alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { notify } from '@/shared/notifications/notify';
import { authService } from '../api/authApi';
import { newPasswordProblem, PASSWORD_MIN_LENGTH } from '../lib/password';
import { useAuthStore } from '../model/useAuthStore';

function serverMessage(err: unknown): string {
  const data =
    err instanceof AxiosError ? (err.response?.data as { error?: unknown } | undefined) : undefined;
  return typeof data?.error === 'string'
    ? data.error
    : 'Не удалось сменить пароль. Попробуйте ещё раз.';
}

/**
 * Смена своего пароля. Сюда же попадает сотрудник с временным паролем от
 * администратора: пока не сменит, другие страницы недоступны.
 */
export default function ChangePasswordPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const forced = Boolean(user?.must_change_password);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => authService.changePassword(current, next),
    onSuccess: ({ sessions_revoked }) => {
      if (user) setUser({ ...user, must_change_password: false });
      void queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
      notify.success(
        sessions_revoked > 0
          ? `Пароль изменён. На других устройствах выполнен выход: ${sessions_revoked}`
          : 'Пароль изменён',
      );
      navigate('/', { replace: true });
    },
    onError: (err) => setError(serverMessage(err)),
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const problem = !current
      ? 'Введите текущий пароль'
      : (newPasswordProblem(next, user?.login) ??
        (next !== repeat ? 'Новый пароль и повтор не совпадают' : null));
    setError(problem);
    if (!problem) change.mutate();
  };

  const type = show ? 'text' : 'password';

  return (
    <AppLayout>
      <div className="mx-auto max-w-md space-y-4">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-semibold text-foreground">
            <KeyRound className="size-5" />
            Смена пароля
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            После смены на всех других устройствах нужно будет войти заново.
          </p>
        </div>

        {forced && (
          <AppAlert
            type="info"
            message="Администратор выдал вам временный пароль. Придумайте свой: введите временный пароль в первое поле, а новый — ниже."
          />
        )}

        <Card>
          <CardContent className="pt-6">
            <form onSubmit={onSubmit} className="space-y-4" noValidate>
              <div className="flex flex-col gap-2">
                <Label htmlFor="pwd-current">
                  {forced ? 'Временный пароль' : 'Текущий пароль'}
                </Label>
                <Input
                  id="pwd-current"
                  type={type}
                  autoComplete="current-password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="pwd-new">Новый пароль</Label>
                <Input
                  id="pwd-new"
                  type={type}
                  autoComplete="new-password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Не короче {PASSWORD_MIN_LENGTH} символов, буквы и цифры, без логина.
                </p>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="pwd-repeat">Повторите новый пароль</Label>
                <Input
                  id="pwd-repeat"
                  type={type}
                  autoComplete="new-password"
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="pwd-show"
                  checked={show}
                  onCheckedChange={(v) => setShow(v === true)}
                />
                <Label htmlFor="pwd-show" className="font-normal">
                  Показать пароли
                </Label>
              </div>

              {error && <AppAlert type="error" message={error} />}

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                {!forced && (
                  <Button type="button" variant="outline" onClick={() => navigate(-1)}>
                    Отмена
                  </Button>
                )}
                <Button type="submit" disabled={change.isPending}>
                  {change.isPending && <Loader2 className="animate-spin" />}
                  Сменить пароль
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}
