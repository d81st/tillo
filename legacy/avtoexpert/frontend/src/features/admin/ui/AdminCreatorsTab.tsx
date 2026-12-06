import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  KeyRound,
  Loader2,
  LogOut,
  ShieldCheck,
  ShieldOff,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppAlert } from '@/components/ui/app-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmButton } from '@/components/ui/confirm-button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthStore } from '@/features/auth';
import { formatDateTime } from '@/shared/lib/formatters';
import { notify } from '@/shared/notifications/notify';
import { adminService } from '../api/adminApi';
import { adminQueryKeys, useAdminCreatorsQuery } from '../model/adminQueries';
import type { AdminCreator, CreatorRole } from '../types';

/** Как на сервере (`admin.schemas.ts`). */
const LOGIN_PATTERN = /^[a-z0-9._-]{3,32}$/;

const ROLE_LABEL: Record<CreatorRole, string> = {
  creator: 'Работник',
  admin: 'Администратор',
};

/** Временный пароль показывается один раз: после закрытия окна его не узнать. */
interface IssuedPassword {
  fullName: string;
  login: string;
  password: string;
}

function TemporaryPasswordDialog({
  issued,
  onClose,
}: {
  issued: IssuedPassword | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.password);
      setCopied(true);
    } catch {
      notify.error('Не удалось скопировать: выделите пароль и скопируйте вручную');
    }
  };
  return (
    <Dialog
      open={issued !== null}
      onOpenChange={(open) => {
        if (!open) {
          setCopied(false);
          onClose();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Временный пароль: {issued?.fullName}</DialogTitle>
          <DialogDescription>
            Передайте логин и пароль сотруднику. Пароль показывается только сейчас; при первом входе
            система попросит придумать свой.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-4">
          <p className="text-sm text-muted-foreground">
            Логин: <span className="font-mono text-base text-foreground">{issued?.login}</span>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm text-muted-foreground">Пароль:</span>
            <span
              className="select-all font-mono text-xl font-semibold tracking-wider text-foreground"
              data-testid="temporary-password"
            >
              {issued?.password}
            </span>
            <Button variant="outline" size="sm" onClick={() => void copy()}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Скопировано' : 'Копировать'}
            </Button>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={onClose}>Готово, пароль передам</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewCreatorDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (issued: IssuedPassword) => void;
}) {
  const [login, setLogin] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<CreatorRole>('creator');
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setLogin('');
    setFullName('');
    setRole('creator');
    setError(null);
  };

  const create = useMutation({
    mutationFn: () =>
      adminService.createCreator({
        login: login.trim().toLowerCase(),
        full_name: fullName.trim(),
        role,
      }),
    onSuccess: ({ temporary_password }) => {
      onCreated({
        fullName: fullName.trim(),
        login: login.trim().toLowerCase(),
        password: temporary_password,
      });
      reset();
      onOpenChange(false);
    },
  });

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const normalized = login.trim().toLowerCase();
    const problem =
      fullName.trim().length < 2
        ? 'Введите ФИО сотрудника'
        : !LOGIN_PATTERN.test(normalized)
          ? 'Логин: от 3 до 32 латинских букв, цифр, точек, дефисов или подчёркиваний'
          : null;
    setError(problem);
    if (!problem) create.mutate();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Новый сотрудник</DialogTitle>
          <DialogDescription>
            Сайт сам придумает временный пароль и покажет его один раз.
          </DialogDescription>
        </DialogHeader>
        <form id="new-creator" onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-creator-name">ФИО</Label>
            <Input
              id="new-creator-name"
              value={fullName}
              maxLength={255}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Валиев Али Каримович"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="new-creator-login">Логин для входа</Label>
            <Input
              id="new-creator-login"
              value={login}
              maxLength={32}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setLogin(e.target.value)}
              placeholder="valiev"
            />
            <p className="text-xs text-muted-foreground">
              Латинские буквы, цифры, точка, дефис. Например: valiev, a.valiev
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Роль</Label>
            <RadioGroup
              value={role}
              onValueChange={(v) => setRole(v === 'admin' ? 'admin' : 'creator')}
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem value="creator" id="new-creator-role-creator" />
                <Label htmlFor="new-creator-role-creator" className="font-normal">
                  Работник — составляет заключения
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="admin" id="new-creator-role-admin" />
                <Label htmlFor="new-creator-role-admin" className="font-normal">
                  Администратор — контроль и учётные записи
                </Label>
              </div>
            </RadioGroup>
          </div>
          {error && <AppAlert type="error" message={error} />}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button type="submit" form="new-creator" disabled={create.isPending}>
            {create.isPending && <Loader2 className="animate-spin" />}
            Создать
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreatorCard({
  creator,
  isSelf,
  busy,
  onResetPassword,
  onSetRole,
  onSetDisabled,
  onRevokeSessions,
}: {
  creator: AdminCreator;
  isSelf: boolean;
  busy: boolean;
  onResetPassword: () => void;
  onSetRole: (role: CreatorRole) => void;
  onSetDisabled: (disabled: boolean) => void;
  onRevokeSessions: () => void;
}) {
  const disabled = creator.disabled_at !== null;
  const name = creator.full_name;
  return (
    <Card className={`p-4 ${disabled ? 'opacity-70' : ''}`}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 font-medium text-foreground">
            <Link
              to={`/admin/creators/${creator.id}`}
              className="underline-offset-4 hover:underline"
              title="Карточка сотрудника: заключения, эксперты, устройства"
            >
              {name}
            </Link>
            <span className="font-mono text-sm font-normal text-muted-foreground">
              {creator.login}
            </span>
            <Badge variant={creator.role === 'admin' ? 'edited' : 'outline'}>
              {ROLE_LABEL[creator.role]}
            </Badge>
            {isSelf && <Badge variant="complete">Это вы</Badge>}
            {disabled && <Badge variant="unknown">Отключён</Badge>}
            {!disabled && creator.must_change_password && (
              <Badge variant="incomplete">Ждёт смены пароля</Badge>
            )}
          </p>
          <p className="text-sm text-muted-foreground">
            Заключений: {creator.report_count} · Активность:{' '}
            {creator.last_active_at ? formatDateTime(creator.last_active_at) : 'ещё не входил'}
            {creator.live_sessions > 0 && ` · Устройств: ${creator.live_sessions}`}
          </p>
        </div>

        {!isSelf && (
          <div className="flex flex-wrap gap-1 lg:justify-end">
            {!disabled && (
              <ConfirmButton
                title={`Сбросить пароль: ${name}?`}
                description="Старый пароль перестанет действовать, на всех устройствах сотрудника нужно будет войти заново. Сайт покажет новый временный пароль."
                confirmLabel="Сбросить"
                onConfirm={onResetPassword}
              >
                <Button variant="ghost" size="sm" disabled={busy}>
                  <KeyRound />
                  Сбросить пароль
                </Button>
              </ConfirmButton>
            )}
            {!disabled &&
              (creator.role === 'admin' ? (
                <ConfirmButton
                  title={`Снять права администратора: ${name}?`}
                  description="Сотрудник станет работником: админка ему будет недоступна сразу."
                  confirmLabel="Снять права"
                  onConfirm={() => onSetRole('creator')}
                >
                  <Button variant="ghost" size="sm" disabled={busy}>
                    <ShieldOff />
                    Снять админа
                  </Button>
                </ConfirmButton>
              ) : (
                <ConfirmButton
                  title={`Сделать администратором: ${name}?`}
                  description="Администратор видит и скачивает все заключения офиса и управляет учётными записями, но сам заключения не создаёт и не изменяет. Заключения этого сотрудника передайте работнику на вкладке «Все заключения»."
                  confirmLabel="Сделать администратором"
                  onConfirm={() => onSetRole('admin')}
                >
                  <Button variant="ghost" size="sm" disabled={busy}>
                    <ShieldCheck />
                    Сделать админом
                  </Button>
                </ConfirmButton>
              ))}
            {!disabled && creator.live_sessions > 0 && (
              <ConfirmButton
                title={`Завершить все сеансы: ${name}?`}
                description="На всех устройствах этого сотрудника нужно будет войти заново. Например, если у него украли телефон."
                confirmLabel="Завершить"
                onConfirm={onRevokeSessions}
              >
                <Button variant="ghost" size="sm" disabled={busy}>
                  <LogOut />
                  Завершить сеансы
                </Button>
              </ConfirmButton>
            )}
            {disabled ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => onSetDisabled(false)}
              >
                <UserCheck />
                Включить
              </Button>
            ) : (
              <ConfirmButton
                title={`Отключить: ${name}?`}
                description="Сотрудник сразу выйдет на всех устройствах и не сможет войти. Его заключения останутся. Включить обратно можно в любой момент."
                confirmLabel="Отключить"
                onConfirm={() => onSetDisabled(true)}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  disabled={busy}
                >
                  <UserX />
                  Отключить
                </Button>
              </ConfirmButton>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

/**
 * Сотрудники: завести, выдать временный пароль, отключить, назначить
 * администратором. Свою учётную запись здесь не изменить (сервер тоже не даст),
 * последнего администратора не снять.
 */
export default function AdminCreatorsTab() {
  const queryClient = useQueryClient();
  const selfId = useAuthStore((s) => s.user?.id);
  const creatorsQuery = useAdminCreatorsQuery();
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<IssuedPassword | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: adminQueryKeys.creators() });

  const resetPassword = useMutation({
    mutationFn: (c: AdminCreator) => adminService.resetCreatorPassword(c.id),
    onSuccess: (password, c) => {
      setIssued({ fullName: c.full_name, login: c.login, password });
      void refresh();
    },
  });
  const setRole = useMutation({
    mutationFn: ({ c, role }: { c: AdminCreator; role: CreatorRole }) =>
      adminService.updateCreatorRole(c.id, role),
    onSuccess: (_r, { c, role }) => {
      notify.success(`${c.full_name}: теперь ${ROLE_LABEL[role].toLowerCase()}`);
      void refresh();
    },
  });
  const setDisabled = useMutation({
    mutationFn: ({ c, disabled }: { c: AdminCreator; disabled: boolean }) =>
      disabled ? adminService.disableCreator(c.id) : adminService.enableCreator(c.id),
    onSuccess: (_r, { c, disabled }) => {
      notify.success(disabled ? `${c.full_name}: отключён` : `${c.full_name}: снова может входить`);
      void refresh();
    },
  });
  const revokeSessions = useMutation({
    mutationFn: (c: AdminCreator) => adminService.revokeCreatorSessions(c.id),
    onSuccess: (count) => {
      notify.success(count > 0 ? `Завершено сеансов: ${count}` : 'Активных сеансов не было');
      void refresh();
    },
  });
  const busy =
    resetPassword.isPending ||
    setRole.isPending ||
    setDisabled.isPending ||
    revokeSessions.isPending;

  const creators = creatorsQuery.data ?? [];
  const error = creatorsQuery.error instanceof Error ? creatorsQuery.error.message : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <p className="text-sm text-muted-foreground">
          Работники составляют заключения, администратор следит за работой и учётными записями.
          Сброс пароля, отключение и смена роли доступны, если на этом устройстве вы вошли не меньше
          48 ч назад.
        </p>
        <Button className="shrink-0" onClick={() => setCreating(true)}>
          <UserPlus />
          Добавить сотрудника
        </Button>
      </div>

      {creatorsQuery.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static fixed-length loading skeletons never reorder
            <Skeleton key={i} className="h-20 w-full" />
          ))}
        </div>
      ) : error ? (
        <AppAlert type="error" message={error} onClose={() => void creatorsQuery.refetch()} />
      ) : (
        <ul className="space-y-2">
          {creators.map((c) => (
            <li key={c.id}>
              <CreatorCard
                creator={c}
                isSelf={c.id === selfId}
                busy={busy}
                onResetPassword={() => resetPassword.mutate(c)}
                onSetRole={(role) => setRole.mutate({ c, role })}
                onSetDisabled={(disabled) => setDisabled.mutate({ c, disabled })}
                onRevokeSessions={() => revokeSessions.mutate(c)}
              />
            </li>
          ))}
        </ul>
      )}

      <NewCreatorDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(next) => {
          setIssued(next);
          void refresh();
        }}
      />
      <TemporaryPasswordDialog issued={issued} onClose={() => setIssued(null)} />
    </div>
  );
}
