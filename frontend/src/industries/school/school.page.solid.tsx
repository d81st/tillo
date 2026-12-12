/** @jsxImportSource solid-js */
import { createSignal, Match, Show, Switch } from 'solid-js';
import { formatUZS } from '../../shared/format';
import { useAuth } from '../../solid/shared/auth';
import { createLiveQuery } from '../../solid/shared/hooks';
import { usePageRefresh } from '../../solid/shared/summary';
import { Button, Segmented, Toolbar, kpi, kpiLabel, kpiSub, kpiValue } from '../../solid/shared/ui';
import type { CourseView, GroupView, SchoolSummary } from './school.types';
import TodayTab from './components/TodayTab.solid';
import GroupForm from './components/GroupForm.solid';
import GroupCardSheet from './components/GroupCardSheet.solid';
import EnrollSheet from './components/EnrollSheet.solid';
import StudentCardSheet from './components/StudentCardSheet.solid';
import { CoursesTab, DebtorsTab, GroupsTab, StudentsTab } from './components/tabs.solid';
import SettingsTab from './components/SettingsTab.solid';
import * as schoolApi from './school.api';

type Tab = 'today' | 'groups' | 'students' | 'debtors' | 'courses' | 'settings';

/**
 * Учебный центр: занятия дня, группы с журналом, ученики и оплата за месяц, должники, курсы.
 * Учитель видит только свои группы и отмечает занятия; деньги — у администратора и владельца.
 * Живые данные (тема school): отметка учителя, оплата на кассе, новая запись — все вкладки и открытые карточки
 * обновляются сами; «Обновить» перечитывает и их (счётчик rev — вместо пересоздания вкладок).
 */
export default function SchoolPage() {
  const { can } = useAuth();
  const money = () => can('school.manage') || can('school.pay') || can('reports.view');
  const manage = () => can('school.manage');
  const [tab, setTab] = createSignal<Tab>('today');
  const [rev, setRev] = createSignal(0);
  const groups = createLiveQuery({ source: rev, fetch: () => schoolApi.listGroups<GroupView[]>(), topics: ['school'] });
  const courses = createLiveQuery({ source: manage, fetch: (m) => (m ? schoolApi.listCourses<CourseView[]>() : Promise.resolve([] as CourseView[])), topics: ['school'] });
  const sum = createLiveQuery({ source: () => [money(), rev()] as const, fetch: ([m]) => (m ? schoolApi.summary<SchoolSummary>() : Promise.resolve(null)), topics: ['school'], pollMs: 60000 });
  const [groupOpen, setGroupOpen] = createSignal<number | null>(null);
  const [groupEdit, setGroupEdit] = createSignal<GroupView | 'new' | null>(null);
  const [enroll, setEnroll] = createSignal<{ groupId?: number; customer?: { customerId: number; name: string } } | null>(null);
  const [student, setStudent] = createSignal<number | null>(null);
  const refreshAll = () => setRev((v) => v + 1);
  usePageRefresh(() => {
    refreshAll();
  });

  const tabs = (): Array<{ value: Tab; label: string }> => [
    { value: 'today', label: 'Занятия' },
    { value: 'groups', label: 'Группы' },
    ...(money()
      ? [
          { value: 'students' as Tab, label: 'Ученики' },
          { value: 'debtors' as Tab, label: 'Должники' },
        ]
      : []),
    ...(manage()
      ? [
          { value: 'courses' as Tab, label: 'Курсы' },
          { value: 'settings' as Tab, label: 'Настройки' },
        ]
      : []),
  ];
  const s = () => sum.data();
  const groupList = () => groups.data() ?? [];

  return (
    <div>
      <Toolbar updatedAt={groups.updatedAt()} onRefresh={refreshAll} loading={groups.loading()}>
        <Show when={manage()}>
          <Button tone="secondary" icon="plus" onClick={() => setGroupEdit('new')} disabled={!(courses.data() ?? []).some((c) => !c.archived)}>
            Группа
          </Button>
          <Button tone="primary" icon="plus" onClick={() => setEnroll({})} disabled={!groupList().length}>
            Ученик
          </Button>
        </Show>
      </Toolbar>
      <Show when={s()}>
        {(x) => (
          <div class="mb-3 grid grid-cols-2 gap-2.5 md:grid-cols-4">
            <div class={kpi()}>
              <span class={kpiLabel}>Учеников</span>
              <span class={kpiValue}>{x().students}</span>
              <span class={kpiSub}>групп: {x().groups}</span>
            </div>
            <div class={kpi('in')}>
              <span class={kpiLabel}>Оплачено за месяц</span>
              <span class={kpiValue}>{formatUZS(x().paid)}</span>
              <span class={kpiSub}>начислено {formatUZS(x().charged)}</span>
            </div>
            <button type="button" class={kpi('debt')} onClick={() => setTab('debtors')}>
              <span class={kpiLabel}>Долг</span>
              <span class={kpiValue}>{formatUZS(x().debt)}</span>
              <span class={kpiSub}>должников: {x().debtors}</span>
            </button>
            <div class={kpi()}>
              <span class={kpiLabel}>Посещаемость</span>
              <span class={kpiValue}>{x().attendancePct === null ? '—' : `${x().attendancePct}%`}</span>
              <span class={kpiSub}>за месяц</span>
            </div>
          </div>
        )}
      </Show>
      <div class="mb-3 overflow-x-auto">
        <Segmented options={tabs()} value={tab()} onChange={setTab} />
      </div>

      <Switch>
        <Match when={tab() === 'today'}>
          <TodayTab rev={rev()} canUnmark={manage()} />
        </Match>
        <Match when={tab() === 'groups'}>
          <GroupsTab
            groups={groupList()}
            loading={groups.loading()}
            error={groups.error()}
            onRetry={groups.refresh}
            money={money()}
            canManage={manage()}
            onOpen={(g) => setGroupOpen(g.id)}
            onNew={() => setGroupEdit('new')}
          />
        </Match>
        <Match when={tab() === 'students'}>
          <StudentsTab rev={rev()} onOpen={setStudent} />
        </Match>
        <Match when={tab() === 'debtors'}>
          <DebtorsTab rev={rev()} onOpen={setStudent} />
        </Match>
        <Match when={tab() === 'settings'}>
          <SettingsTab />
        </Match>
        <Match when={tab() === 'courses'}>
          <CoursesTab
            courses={courses.data() ?? []}
            onChanged={() => {
              void courses.refresh();
              void groups.refresh();
            }}
          />
        </Match>
      </Switch>

      <Show when={groupOpen()} keyed>
        {(gid) => (
          <GroupCardSheet
            groupId={gid}
            money={money()}
            canManage={manage()}
            onClose={() => setGroupOpen(null)}
            // Окна не стопкой: из карточки группы — в другое окно, карточка закрывается
            onEdit={() => {
              setGroupEdit(groupList().find((g) => g.id === gid) ?? null);
              setGroupOpen(null);
            }}
            onEnroll={() => {
              setEnroll({ groupId: gid });
              setGroupOpen(null);
            }}
            onStudent={(id) => {
              setStudent(id);
              setGroupOpen(null);
            }}
            onChanged={refreshAll}
          />
        )}
      </Show>
      <Show when={groupEdit()}>
        {(g) => (
          <GroupForm
            group={g() === 'new' ? undefined : (g() as GroupView)}
            courses={courses.data() ?? []}
            onClose={() => setGroupEdit(null)}
            onDone={() => {
              setGroupEdit(null);
              refreshAll();
            }}
          />
        )}
      </Show>
      <Show when={enroll()}>
        {(e) => (
          <EnrollSheet
            groups={groupList()}
            groupId={e().groupId}
            customer={e().customer}
            onClose={() => setEnroll(null)}
            onDone={(customerId) => {
              setEnroll(null);
              refreshAll();
              if (money()) setStudent(customerId);
            }}
          />
        )}
      </Show>
      <Show when={student()} keyed>
        {(id) => (
          <StudentCardSheet
            customerId={id}
            onClose={() => setStudent(null)}
            onChanged={refreshAll}
            onEnroll={(c) => {
              setEnroll({ customer: c });
              setStudent(null);
            }}
          />
        )}
      </Show>
    </div>
  );
}
