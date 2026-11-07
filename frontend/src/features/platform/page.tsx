import { useState } from 'react';
import { INDUSTRIES, INDUSTRY_LABELS } from '../../shared/industry';
import type { Industry } from '../../shared/types';
import { NativeSelect } from '@/components/ui/native-select';

import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { formatAgo, formatDateTime, ROLE_LABELS } from '../../shared/format';
import { usePolling } from '../../shared/hooks';
import { Icon } from '../../shared/icons';
import { Badge, Button, EmptyState, ErrorState, Field, Menu, Sheet, SheetActions, Skeleton, cardItem, cardList, cardListCols, itemMain, itemSub, itemTitle, lineLabel, lineRow, lineStack, lineValue, useAction, useConfirm, useFormError, useToast } from '../../shared/ui/index';
import type { PlatformClub } from '../../shared/types';
import AccountTab from '../settings/ui/AccountTab';
import { login, required } from '../../shared/validate';
import { cn } from '@/lib/utils';
import { app, appHeader, appMain, hdrClub, hdrRow, hdrSection, hdrSub, hdrTitle } from '../../app/shell';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Avatar } from '@/components/ui/avatar';

interface Credentials {
  title: string;
  clubName: string;
  username: string;
  tempPassword: string;
}

/** Логин и временный пароль показываются один раз: в базе хранится только хэш */
function CredentialsSheet({ c, onClose }: { c: Credentials; onClose: () => void }) {
  const toast = useToast();
  const text = `Клуб: ${c.clubName}\nСайт: ${window.location.origin}\nЛогин: ${c.username}\nВременный пароль: ${c.tempPassword}\nПри первом входе система попросит придумать свой пароль.`;
  return (
    <Sheet title={c.title} onClose={onClose} footer={<SheetActions onCancel={onClose} cancelText="Готово" primaryText="Скопировать" onPrimary={async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success('Скопировано');
      } catch {
        toast.error('Не удалось скопировать — перепишите вручную');
      }
    }} />}>
      <Alert variant="warning">
        <Icon name="alert" size={20} />
        <span>Пароль показывается один раз. Передайте его владельцу лично — при первом входе он придумает свой.</span>
      </Alert>
      <div className={lineStack}>
        <div {...lineRow()}><span className={lineLabel}>Клуб</span><span className={lineValue}>{c.clubName}</span></div>
        <div {...lineRow()}><span className={lineLabel}>Логин</span><span className={lineValue}><b>{c.username}</b></span></div>
        <div {...lineRow()}><span className={lineLabel}>Временный пароль</span><span className={lineValue}><b>{c.tempPassword}</b></span></div>
      </div>
    </Sheet>
  );
}

function ClubSheet({ club, onClose, onCreated, onSaved }: { club: PlatformClub | null; onClose: () => void; onCreated: (c: Credentials) => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(club?.name ?? '');
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [industry, setIndustry] = useState<Industry>('game_club');
  const form = useFormError([
    ['name', required(name, 'Укажите название клуба')],
    ['ownerUsername', !club && login(username)],
    ['ownerFullName', !club && required(fullName, 'Укажите имя владельца')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    if (club) {
      const r = await run(() => api(`/api/platform/clubs/${club.id}`, { method: 'PUT', body: { name: name.trim() } }), { success: 'Название сохранено', onError: form.handle });
      if (r) onSaved();
      return;
    }
    const r = await run(
      () => api<{ id: number; owner: { username: string; tempPassword: string } }>('/api/platform/clubs', { method: 'POST', body: { name: name.trim(), ownerUsername: username.trim(), ownerFullName: fullName.trim(), industry } }),
      { success: 'Клуб зарегистрирован', onError: form.handle },
    );
    if (r) onCreated({ title: 'Клуб зарегистрирован', clubName: name.trim(), username: r.owner.username, tempPassword: r.owner.tempPassword });
  }

  return (
    <Sheet title={club ? `Клуб — ${club.name}` : 'Новый клуб'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText={club ? 'Сохранить' : 'Зарегистрировать'} onPrimary={submit} loading={pending} />}>
      <Field label="Название клуба *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={60} placeholder="Например: Бильярд Чиланзар" onChange={(e) => setName(e.target.value)} />
      </Field>
      {!club && (
        <>
          <Field label="Отрасль" hint="Владелец сможет уточнить при первом входе">
            <NativeSelect value={industry} onChange={(e) => setIndustry(e.target.value as Industry)}>
              {INDUSTRIES.map((i) => (
                <option key={i.value} value={i.value}>
                  {i.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Логин владельца *" hint="Латиница, цифры и _ . - ; уникален во всей системе" error={form.of('ownerUsername')}>
            <Input type="text" value={username} maxLength={30} autoCapitalize="none" autoCorrect="off" placeholder="chilanzar" onChange={(e) => setUsername(e.target.value)} />
          </Field>
          <Field label="Имя владельца *" error={form.of('ownerFullName')}>
            <Input type="text" value={fullName} maxLength={100} placeholder="Алишер" onChange={(e) => setFullName(e.target.value)} />
          </Field>
          <div className="text-muted-foreground" style={{ fontSize: 13 }}>Система создаст временный пароль. Данные клуба — клиенты, долги, деньги — администратору системы не видны.</div>
        </>
      )}
    </Sheet>
  );
}

interface SecuritySession {
  id: number;
  username: string;
  fullName: string;
  role: keyof typeof ROLE_LABELS;
  clubName: string | null;
  createdAt: string;
  lastSeenAt: string | null;
  revokedAt: string | null;
  endedReason: string | null;
  device: string;
  ip: string | null;
  online: boolean;
}

interface SecurityView {
  active: SecuritySession[];
  recent: SecuritySession[];
  locked: Array<{ username: string; role: keyof typeof ROLE_LABELS; clubName: string | null; failedLogins: number; lockedUntil: string }>;
}

function SessionLine({ s }: { s: SecuritySession }) {
  return (
    <div {...cardItem()}>
      <div className={itemMain}>
        <div className={itemTitle}>
          {s.fullName || s.username}
          <span className="font-normal text-muted-foreground"> · {s.username}</span>
        </div>
        <div className={itemSub}>
          {s.clubName ?? 'Система'} · {ROLE_LABELS[s.role] ?? s.role} · {s.device}
          {s.ip ? ` · ${s.ip}` : ''}
        </div>
        <div className={itemSub}>
          вошёл {formatDateTime(s.createdAt)}
          {s.lastSeenAt ? ` · был ${formatAgo(Date.now() - new Date(s.lastSeenAt).getTime())}` : ''}
          {s.revokedAt ? ` · ${s.endedReason} ${formatDateTime(s.revokedAt)}` : ''}
        </div>
      </div>
      {s.online ? <Badge tone="success">сейчас</Badge> : s.revokedAt ? <Badge>закрыт</Badge> : <Badge tone="neutral">вход открыт</Badge>}
    </div>
  );
}

/** Входы сотрудников: устройство и время. Клиентов, долгов и денег здесь нет */
function SecurityPanel() {
  const data = usePolling(() => api<SecurityView>('/api/platform/security'), 20000);
  const view = data.data;
  return (
    <section className="flex flex-col gap-2.5">
      <div className={itemTitle}>Входы</div>
      <div className={itemSub}>Кто вошёл, с какого устройства и когда вышел. Данные клиентов и кассы сюда не попадают.</div>
      {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
      {data.loading && !view ? (
        <Skeleton lines={3} />
      ) : view ? (
        <>
          {view.locked.length > 0 && (
            <Alert variant="warning">
              <Icon name="lock" size={20} />
              <span>
                Вход заблокирован: {view.locked.map((l) => `${l.username} (${l.clubName ?? 'система'})`).join(', ')}
              </span>
            </Alert>
          )}
          {view.active.length === 0 ? (
            <EmptyState icon="shield" title="Активных входов нет" text="Когда сотрудник войдёт, здесь появятся устройство и время." />
          ) : (
            <div className={cn(cardList, cardListCols)}>
              {view.active.map((s) => (
                <SessionLine s={s} key={s.id} />
              ))}
            </div>
          )}
          {view.recent.length > 0 && (
            <>
              <div className={itemSub}>Закрытые за 7 дней</div>
              <div className={cn(cardList, cardListCols)}>
                {view.recent.map((s) => (
                  <SessionLine s={s} key={`r${s.id}`} />
                ))}
              </div>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
export default function PlatformPage() {
  const { user } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const data = usePolling(() => api<PlatformClub[]>('/api/platform/clubs'), 0);
  const [edit, setEdit] = useState<PlatformClub | 'new' | null>(null);
  const [creds, setCreds] = useState<Credentials | null>(null);
  const [account, setAccount] = useState(false);
  const clubs = data.data ?? [];

  return (
    <div className={app}>
      <header className={appHeader}>
        <div className={hdrRow}>
          <div className={hdrTitle}>
            <div className={hdrSection}>Клубы</div>
            <div className={hdrSub}><span className={hdrClub}>Администрирование · {user?.username}</span></div>
          </div>
          {/* Аккаунт (и выход) — всегда в шапке: бокового меню у платформы нет */}
          <Avatar asChild tone="solid" size="sm">
            <button type="button" onClick={() => setAccount(true)} aria-label="Аккаунт">
              <Icon name="user" size={20} />
            </button>
          </Avatar>
        </div>
      </header>
      <main className={appMain}>
        <div className="flex flex-col gap-2.5">
          <Button tone="primary" icon="plus" onClick={() => setEdit('new')}>
            Зарегистрировать клуб
          </Button>
          <SecurityPanel />
          {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
          {data.loading && !data.data ? (
            <Skeleton lines={5} />
          ) : clubs.length === 0 ? (
            <EmptyState icon="grid" title="Клубов нет" text="Зарегистрируйте первый клуб — система выдаст временный пароль владельцу." />
          ) : (
            <div className={cn(cardList, cardListCols)}>
              {clubs.map((c) => (
                <div {...cardItem()} key={c.id} style={{ opacity: c.status === 'blocked' ? 0.7 : 1 }}>
                  <div className={itemMain}>
                    <div className={itemTitle}>{c.name}</div>
                    <div className={itemSub}>
                      {c.owner ? `${c.owner.fullName} · ${c.owner.username}` : 'без владельца'} · сотрудников: {c.staffCount} · {INDUSTRY_LABELS[c.industry ?? 'game_club']}
                    </div>
                    <div className="flex items-center gap-2 flex-wrap" style={{ gap: 6, marginTop: 6 }}>
                      {c.status === 'blocked' ? <Badge tone="danger">заблокирован</Badge> : <Badge tone="success">работает</Badge>}
                      {c.owner?.mustChangePassword && <Badge tone="warning">ждёт смены пароля</Badge>}
                    </div>
                    <div className={itemSub} style={{ marginTop: 4 }}>
                      с {formatDateTime(c.createdAt)}
                      {c.owner?.lastSeenAt ? ` · владелец заходил ${formatAgo(Date.now() - new Date(c.owner.lastSeenAt).getTime())}` : ' · владелец ещё не входил'}
                    </div>
                  </div>
                  <Menu
                    label={c.name}
                    items={[
                      { label: 'Переименовать', icon: 'edit', onClick: () => setEdit(c) },
                      {
                        label: 'Сбросить пароль владельца',
                        icon: 'lock',
                        disabled: !c.owner,
                        onClick: async () => {
                          const ok = await confirm({
                            title: `Сбросить пароль владельца «${c.name}»?`,
                            message: 'Текущий пароль перестанет работать, владельца выкинет из всех устройств. Запись о сбросе появится в журнале клуба.',
                            confirmText: 'Сбросить',
                            danger: true,
                          });
                          if (!ok.ok) return;
                          const r = await run(() => api<{ owner: { username: string; tempPassword: string } }>(`/api/platform/clubs/${c.id}/reset-owner-password`, { method: 'POST' }));
                          if (r) {
                            setCreds({ title: 'Новый временный пароль', clubName: c.name, username: r.owner.username, tempPassword: r.owner.tempPassword });
                            data.refresh();
                          }
                        },
                      },
                      c.status === 'blocked'
                        ? {
                            label: 'Разблокировать',
                            icon: 'check',
                            onClick: async () => {
                              const r = await run(() => api(`/api/platform/clubs/${c.id}/unblock`, { method: 'POST' }), { success: 'Клуб разблокирован' });
                              if (r) data.refresh();
                            },
                          }
                        : {
                            label: 'Заблокировать',
                            icon: 'lock',
                            danger: true,
                            onClick: async () => {
                              const ok = await confirm({
                                title: `Заблокировать «${c.name}»?`,
                                message: 'Сотрудники клуба сразу потеряют доступ. Данные сохранятся — после разблокировки всё будет как раньше.',
                                confirmText: 'Заблокировать',
                                danger: true,
                                reason: { label: 'Причина', placeholder: 'Не оплачено' },
                              });
                              if (!ok.ok) return;
                              const r = await run(() => api(`/api/platform/clubs/${c.id}/block`, { method: 'POST', body: { reason: ok.reason } }), { success: 'Клуб заблокирован' });
                              if (r) data.refresh();
                            },
                          },
                    ]}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
      {edit && (
        <ClubSheet
          club={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            data.refresh();
          }}
          onCreated={(c) => {
            setEdit(null);
            setCreds(c);
            data.refresh();
          }}
        />
      )}
      {creds && <CredentialsSheet c={creds} onClose={() => setCreds(null)} />}
      {account && (
        <Sheet title="Аккаунт" onClose={() => setAccount(false)}>
          <AccountTab />
        </Sheet>
      )}
    </div>
  );
}
