import { Loader2 } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import AppLayout from '@/app/routing/AppLayout';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAdmin } from '../hooks/useAdmin';
import { ADMIN_TABS, type AdminTab } from '../types';
import AdminCreatorsTab from './AdminCreatorsTab';
import AdminEventsTab from './AdminEventsTab';
import AdminReportsTab from './AdminReportsTab';
import AdminTemplateTab from './AdminTemplateTab';

function AdminPage() {
  const { isAdmin } = useAdmin();
  // Вкладка в адресе (`?tab=creators`): «← Сотрудники» из карточки и кнопка
  // «Назад» в браузере возвращают на ту же вкладку.
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') as AdminTab | null;
  const tab: AdminTab = requested && ADMIN_TABS.includes(requested) ? requested : 'reports';

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="mt-4 text-muted-foreground">Проверка прав доступа...</p>
      </div>
    );
  }

  return (
    <AppLayout title="Админка" subtitle="Все заключения офиса, сотрудники, журнал действий, шаблон">
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
        <TabsList className="max-w-full justify-start overflow-x-auto">
          <TabsTrigger value="reports">Все заключения</TabsTrigger>
          <TabsTrigger value="creators">Сотрудники</TabsTrigger>
          <TabsTrigger value="events">Журнал</TabsTrigger>
          <TabsTrigger value="template">Шаблон DOCX</TabsTrigger>
        </TabsList>
        <TabsContent value="reports">
          <AdminReportsTab />
        </TabsContent>
        <TabsContent value="creators">
          <AdminCreatorsTab />
        </TabsContent>
        <TabsContent value="events">
          <AdminEventsTab />
        </TabsContent>
        <TabsContent value="template">
          <AdminTemplateTab />
        </TabsContent>
      </Tabs>
    </AppLayout>
  );
}

export default AdminPage;
