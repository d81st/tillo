import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatUZS } from '../../shared/format';
import { Button, Segmented, Toolbar, kpi, kpiLabel, kpiSub, kpiValue } from '../../shared/ui';
import type { CourseView, GroupView, SchoolSummary } from './school.types';
import TodayTab from './components/TodayTab';
import GroupForm from './components/GroupForm';
import GroupCardSheet from './components/GroupCardSheet';
import EnrollSheet from './components/EnrollSheet';
import StudentCardSheet from './components/StudentCardSheet';
import { CoursesTab, DebtorsTab, GroupsTab, StudentsTab } from './components/tabs';
import SettingsTab from './components/SettingsTab';
import * as schoolApi from './school.api';

type Tab = 'today' | 'groups' | 'students' | 'debtors' | 'courses' | 'settings';

/**
 * Учебный центр: занятия дня, группы с журналом, ученики и оплата за месяц, должники, курсы.
 * Учитель видит только свои группы и отмечает занятия; деньги — у администратора и владельца.
 */
export default function SchoolPage() {
  const { can } = useAuth();
  const money = can('school.manage') || can('school.pay') || can('reports.view');
  const manage = can('school.manage');
  const [tab, setTab] = useState<Tab>('today');
  const groups = usePolling(() => schoolApi.listGroups<GroupView[]>(), 0);
  const courses = usePolling(() => (manage ? schoolApi.listCourses<CourseView[]>() : Promise.resolve([] as CourseView[])), 0, [manage]);
  const sum = usePolling(() => (money ? schoolApi.summary<SchoolSummary>() : Promise.resolve(null)), 60000, [money]);
  const [groupOpen, setGroupOpen] = useState<number | null>(null);
  const [groupEdit, setGroupEdit] = useState<GroupView | 'new' | null>(null);
  const [enroll, setEnroll] = useState<{ groupId?: number; customer?: { customerId: number; name: string } } | null>(null);
  const [student, setStudent] = useState<number | null>(null);
  const [rev, setRev] = useState(0);
  const refreshAll = () => {
    groups.refresh();
    sum.refresh();
    setRev((v) => v + 1);
  };

  const tabs: Array<{ value: Tab; label: string }> = [
    { value: 'today', label: 'Занятия' },
    { value: 'groups', label: 'Группы' },
    ...(money ? [{ value: 'students' as Tab, label: 'Ученики' }, { value: 'debtors' as Tab, label: 'Должники' }] : []),
    ...(manage ? [{ value: 'courses' as Tab, label: 'Курсы' }, { value: 'settings' as Tab, label: 'Настройки' }] : []),
  ];
  const s = sum.data;
  const groupList = groups.data ?? [];

  return (
    <div>
      <Toolbar updatedAt={groups.updatedAt} onRefresh={refreshAll} loading={groups.loading}>
        {manage && <Button tone="secondary" icon="plus" onClick={() => setGroupEdit('new')} disabled={!(courses.data ?? []).some((c) => !c.archived)}>Группа</Button>}
        {manage && <Button tone="primary" icon="plus" onClick={() => setEnroll({})} disabled={!groupList.length}>Ученик</Button>}
      </Toolbar>
      {s && (
        <div className="mb-3 grid grid-cols-2 gap-2.5 md:grid-cols-4">
          <div className={kpi()}><span className={kpiLabel}>Учеников</span><span className={kpiValue}>{s.students}</span><span className={kpiSub}>групп: {s.groups}</span></div>
          <div className={kpi('in')}><span className={kpiLabel}>Оплачено за месяц</span><span className={kpiValue}>{formatUZS(s.paid)}</span><span className={kpiSub}>начислено {formatUZS(s.charged)}</span></div>
          <button type="button" className={kpi('debt')} onClick={() => setTab('debtors')}><span className={kpiLabel}>Долг</span><span className={kpiValue}>{formatUZS(s.debt)}</span><span className={kpiSub}>должников: {s.debtors}</span></button>
          <div className={kpi()}><span className={kpiLabel}>Посещаемость</span><span className={kpiValue}>{s.attendancePct === null ? '—' : `${s.attendancePct}%`}</span><span className={kpiSub}>за месяц</span></div>
        </div>
      )}
      <div className="mb-3 overflow-x-auto"><Segmented options={tabs} value={tab} onChange={setTab} /></div>

      {tab === 'today' && <TodayTab key={rev} canUnmark={manage} />}
      {tab === 'groups' && (
        <GroupsTab groups={groupList} loading={groups.loading} error={groups.error} onRetry={groups.refresh} money={money} canManage={manage} onOpen={(g) => setGroupOpen(g.id)} onNew={() => setGroupEdit('new')} />
      )}
      {tab === 'students' && <StudentsTab key={rev} onOpen={setStudent} />}
      {tab === 'debtors' && <DebtorsTab key={rev} onOpen={setStudent} />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'courses' && <CoursesTab courses={courses.data ?? []} onChanged={() => { courses.refresh(); groups.refresh(); }} />}

      {groupOpen !== null && (
        <GroupCardSheet
          key={`${groupOpen}-${rev}`}
          groupId={groupOpen}
          money={money}
          canManage={manage}
          onClose={() => setGroupOpen(null)}
          // Окна не стопкой: из карточки группы — в другое окно, карточка закрывается
          onEdit={() => {
            setGroupEdit(groupList.find((g) => g.id === groupOpen) ?? null);
            setGroupOpen(null);
          }}
          onEnroll={() => {
            setEnroll({ groupId: groupOpen });
            setGroupOpen(null);
          }}
          onStudent={(id) => {
            setStudent(id);
            setGroupOpen(null);
          }}
          onChanged={refreshAll}
        />
      )}
      {groupEdit && (
        <GroupForm
          group={groupEdit === 'new' ? undefined : groupEdit}
          courses={courses.data ?? []}
          onClose={() => setGroupEdit(null)}
          onDone={() => { setGroupEdit(null); refreshAll(); }}
        />
      )}
      {enroll && (
        <EnrollSheet
          groups={groupList}
          groupId={enroll.groupId}
          customer={enroll.customer}
          onClose={() => setEnroll(null)}
          onDone={(customerId) => {
            setEnroll(null);
            refreshAll();
            if (money) setStudent(customerId);
          }}
        />
      )}
      {student !== null && (
        <StudentCardSheet
          key={`${student}-${rev}`}
          customerId={student}
          onClose={() => setStudent(null)}
          onChanged={refreshAll}
          onEnroll={(c) => {
            setEnroll({ customer: c });
            setStudent(null);
          }}
        />
      )}
    </div>
  );
}
