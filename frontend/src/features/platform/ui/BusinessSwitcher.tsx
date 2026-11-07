import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../../shared/api';
import { useAuth } from '../../../shared/auth';
import { Icon } from '../../../shared/icons';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../../shared/industry';
import { ROLE_LABELS } from '../../../shared/format';
import { required } from '../../../shared/validate';
import { Badge, Field, Sheet, SheetActions, radioText, useAction, useFormError, useToast } from '../../../shared/ui/index';
import type { Business, Industry, User } from '../../../shared/types';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { RadioCard, RadioGroup } from '@/components/ui/radio-group';

const industryIcon = (i: Industry) => INDUSTRIES.find((x) => x.value === i)?.icon ?? 'grid';
const row =
  'flex min-h-[60px] w-full items-center gap-3 rounded-md border border-border px-3 py-2 text-left disabled:opacity-50 enabled:active:bg-surface-2 enabled:hover:bg-surface-2';
const action = 'flex min-h-[52px] items-center gap-3 rounded-md px-3 text-left font-medium active:bg-surface-2 hover:bg-surface-2';

/**
 * Переключатель бизнесов: один вход — несколько бизнесов (разных отраслей или филиалов).
 * Выбор бизнеса выдаёт новые токены и открывает приложение заново — данные бизнесов не смешиваются.
 */
export default function BusinessSwitcher({ onClose }: { onClose: () => void }) {
  const { user, switchBusiness } = useAuth();
  const navigate = useNavigate();
  const { run, pending } = useAction();
  const [mode, setMode] = useState<'list' | 'add' | 'link'>('list');
  const list = user?.businesses ?? [];
  const multi = list.length > 1;

  if (mode === 'add') return <AddBusinessSheet onClose={onClose} onBack={() => setMode('list')} />;
  if (mode === 'link') return <LinkLoginSheet onClose={onClose} onBack={() => setMode('list')} />;

  const pick = (b: Business) => {
    if (b.clubId === user?.clubId) return onClose();
    void run(() => switchBusiness(b.clubId));
  };

  return (
    <Sheet title="Мои бизнесы" onClose={onClose} locked={pending}>
      <div className="flex flex-col gap-2" role="list">
        {list.map((b) => {
          const current = b.clubId === user?.clubId;
          return (
            <button
              key={b.clubId}
              type="button"
              role="listitem"
              className={cn(row, current && 'border-primary bg-[var(--accent-soft)]')}
              onClick={() => pick(b)}
              disabled={pending || b.blocked}
              aria-current={current || undefined}
            >
              <span className={cn('grid size-10 shrink-0 place-items-center rounded-md', current ? 'bg-primary text-white' : 'bg-surface-2 text-muted-foreground')}>
                <Icon name={industryIcon(b.industry)} size={20} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold">{b.name}</span>
                <span className="truncate text-[13px] text-muted-foreground">
                  {INDUSTRY_LABELS[b.industry] ?? b.industry} · {ROLE_LABELS[b.role]}
                </span>
              </span>
              {b.blocked ? <Badge tone="danger">заблокирован</Badge> : current ? <Icon name="check" size={20} className="text-primary" /> : <Icon name="chevronRight" size={20} className="text-muted-foreground" />}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex flex-col gap-1 border-t border-border pt-2">
        {multi && list.some((b) => b.canReports) && (
          <button type="button" className={action} onClick={() => { onClose(); navigate('/businesses'); }} disabled={pending}>
            <Icon name="chart" size={20} /> Все мои бизнесы — сводка
          </button>
        )}
        {user?.role === 'owner' && (
          <button type="button" className={action} onClick={() => setMode('add')} disabled={pending}>
            <Icon name="plus" size={20} /> Добавить бизнес
          </button>
        )}
        {/* Один вход на несколько бизнесов — у владельца и администратора; у сотрудника в каждом бизнесе свой логин */}
        {(user?.role === 'owner' || user?.role === 'admin') && (
          <button type="button" className={action} onClick={() => setMode('link')} disabled={pending}>
            <Icon name="user" size={20} />
            <span className="flex flex-col leading-[1.25]">
              Подключить другой вход
              <small className="text-[12px] text-muted-foreground">Если в другом бизнесе вы тоже владелец или администратор</small>
            </span>
          </button>
        )}
      </div>
    </Sheet>
  );
}

/** Новый бизнес: название и вид. Владелец сразу переходит в него и выбирает модули */
function AddBusinessSheet({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
  const { enterBusiness } = useAuth();
  const { run, pending } = useAction();
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState<Industry | ''>('');
  const form = useFormError([
    ['name', required(name, 'Укажите название')],
    ['industry', !industry && 'Выберите вид бизнеса'],
  ]);

  async function submit() {
    if (!form.valid()) return;
    await run(
      async () => {
        const r = await api<{ token: string; user: User }>('/api/account/businesses', { method: 'POST', body: { name: name.trim(), industry } });
        await enterBusiness(r.token, '/');
      },
      { onError: form.handle },
    );
  }

  return (
    <Sheet
      title="Новый бизнес"
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onBack} cancelText="Назад" primaryText="Создать и перейти" onPrimary={submit} loading={pending} />}
    >
      <div className="flex flex-col gap-3.5">
        <div className="text-[14px] text-muted-foreground">
          Вход тот же — логин и пароль не меняются. Данные, сотрудники, касса и отчёты у нового бизнеса свои.
        </div>
        <Field label="Название *" error={form.of('name')}>
          <Input type="text" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="Например: Салон на Чиланзаре" />
        </Field>
        <Field label="Вид бизнеса *" error={form.of('industry')}>
          <RadioGroup value={industry} onValueChange={(v) => setIndustry(v as Industry)}>
            {INDUSTRIES.map((i) => (
              <RadioCard key={i.value} value={i.value}>
                <Icon name={i.icon} size={20} />
                <span className={cn('min-w-0 flex-1', radioText)}>
                  {i.label}
                  <small>{i.desc}</small>
                </span>
              </RadioCard>
            ))}
          </RadioGroup>
        </Field>
      </div>
    </Sheet>
  );
}

/** Подключить второй вход: его бизнесы переходят в этот аккаунт, старый логин перестаёт работать */
function LinkLoginSheet({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
  const { user, reloadUser } = useAuth();
  const toast = useToast();
  const { run, pending } = useAction();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const form = useFormError([
    ['username', required(username, 'Введите логин')],
    ['password', required(password, 'Введите пароль')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const r = await run(
      () => api<{ linked: number }>('/api/account/link', { method: 'POST', body: { username: username.trim(), password } }),
      { onError: form.handle },
    );
    if (!r) return;
    await reloadUser();
    toast.success(r.linked === 1 ? 'Бизнес подключён к этому входу' : `Подключено бизнесов: ${r.linked}`);
    onBack();
  }

  return (
    <Sheet
      title="Подключить другой вход"
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onBack} cancelText="Назад" primaryText="Подключить" onPrimary={submit} loading={pending} />}
    >
      <div className="flex flex-col gap-3.5">
        <div className="text-[14px] text-muted-foreground">
          Введите логин и пароль, которыми вы входили в другой бизнес. После подключения он откроется отсюда, а вход будет один —{' '}
          <b className="text-foreground">{user?.username}</b>. Старый логин работать перестанет.
        </div>
        <Field label="Логин другого входа" error={form.of('username')}>
          <Input type="text" value={username} autoCapitalize="none" autoCorrect="off" autoComplete="off" onChange={(e) => setUsername(e.target.value)} />
        </Field>
        <Field label="Пароль" error={form.of('password')}>
          <Input type="password" value={password} autoComplete="off" onChange={(e) => setPassword(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
