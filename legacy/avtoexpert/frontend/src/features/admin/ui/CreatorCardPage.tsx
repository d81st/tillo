import { ArrowLeft, Loader2, Monitor, Smartphone } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AppLayout from '@/app/routing/AppLayout';
import { AppAlert } from '@/components/ui/app-alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { formatDate, formatDateTime } from '@/shared/lib/formatters';
import { useAdminCreatorCardQuery } from '../model/adminQueries';
import AdminReportsTab from './AdminReportsTab';

/** Сколько устройств показывать сразу (свежие первыми). */
const DEVICES_SHOWN = 5;

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <Card className="gap-1 p-3">
      <p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>
      <p className="text-sm text-muted-foreground">{label}</p>
    </Card>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="gap-3 p-4">
      <h3 className="font-semibold text-foreground">{title}</h3>
      {children}
    </Card>
  );
}

/**
 * Карточка работника для администратора: учётная запись, сводка по
 * заключениям, его эксперты, устройства и список его заключений (просмотр,
 * скачивание, передача). Действия с учётной записью — на вкладке «Сотрудники».
 */
export default function CreatorCardPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const query = useAdminCreatorCardQuery(id);
  const card = query.data;
  const [allDevices, setAllDevices] = useState(false);
  const devices = allDevices
    ? (card?.sessions ?? [])
    : (card?.sessions ?? []).slice(0, DEVICES_SHOWN);

  return (
    <AppLayout title="Админка" subtitle="Карточка сотрудника">
      <div className="space-y-4">
        <Button variant="outline" size="sm" onClick={() => navigate('/admin?tab=creators')}>
          <ArrowLeft />
          Сотрудники
        </Button>

        {query.isLoading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="size-6 animate-spin text-muted-foreground" />
          </div>
        ) : !card ? (
          <AppAlert type="error" message="Не удалось загрузить карточку сотрудника" />
        ) : (
          <>
            <Card className="gap-2 p-4">
              <h2 className="flex flex-wrap items-center gap-2 text-xl font-semibold text-foreground">
                {card.fullName}
                <span className="font-mono text-base font-normal text-muted-foreground">
                  {card.login}
                </span>
                <Badge variant={card.role === 'admin' ? 'edited' : 'outline'}>
                  {card.role === 'admin' ? 'Администратор' : 'Работник'}
                </Badge>
                {card.disabledAt && <Badge variant="unknown">Отключён</Badge>}
                {!card.disabledAt && card.mustChangePassword && (
                  <Badge variant="incomplete">Ждёт смены пароля</Badge>
                )}
              </h2>
              <p className="text-sm text-muted-foreground">
                Добавлен: {formatDate(card.createdAt)}
                {card.passwordChangedAt &&
                  ` · Пароль менялся: ${formatDateTime(card.passwordChangedAt)}`}
                {card.disabledAt && ` · Отключён: ${formatDateTime(card.disabledAt)}`}
                {card.reports.lastUpdatedAt &&
                  ` · Последняя правка заключения: ${formatDateTime(card.reports.lastUpdatedAt)}`}
              </p>
            </Card>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <Stat label="Всего заключений" value={card.reports.total} />
              <Stat label="В работе" value={card.reports.incomplete} />
              <Stat label="Заполнено" value={card.reports.complete} />
              <Stat label="Скачано (выдано)" value={card.reports.issued} />
              <Stat label="Изменено после скачивания" value={card.reports.edited} />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <Section title="Эксперты">
                {card.experts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Эксперты не добавлены.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {card.experts.map((e) => (
                      <li key={e.id} className="flex justify-between gap-3">
                        <span>{e.fullName}</span>
                        <span className="text-muted-foreground">заключений: {e.reportCount}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="Устройства (где выполнен вход)">
                {card.sessions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Сейчас нигде не выполнен вход.</p>
                ) : (
                  <ul className="space-y-2 text-sm">
                    {devices.map((s) => {
                      const Icon = s.mobile ? Smartphone : Monitor;
                      return (
                        <li key={s.id} className="flex items-start gap-2">
                          <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                          <span>
                            {s.browser}, {s.os}
                            <span className="block text-muted-foreground">
                              Вход: {formatDateTime(s.created_at)} · Активность:{' '}
                              {formatDateTime(s.last_used_at)}
                              {s.ip && ` · IP ${s.ip}`}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {card.sessions.length > DEVICES_SHOWN && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="self-start"
                    onClick={() => setAllDevices((v) => !v)}
                  >
                    {allDevices ? 'Свернуть' : `Показать все (${card.sessions.length})`}
                  </Button>
                )}
              </Section>
            </div>

            <div className="space-y-3">
              <h3 className="text-lg font-semibold text-foreground">Заключения</h3>
              <AdminReportsTab creatorId={card.id} />
            </div>
          </>
        )}
      </div>
    </AppLayout>
  );
}
