import { Loader2 } from 'lucide-react';
import { AppAlert } from '@/components/ui/app-alert';
import { Card, CardContent } from '@/components/ui/card';
import { formatDate } from '@/shared/lib/formatters';
import { useAdminTemplateQuery } from '../model/adminQueries';

export default function AdminTemplateTab() {
  const templateQuery = useAdminTemplateQuery();
  const templateInfo = templateQuery.data;
  const error = templateQuery.error instanceof Error ? templateQuery.error.message : null;

  if (templateQuery.isLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="mt-4 text-muted-foreground">Загрузка...</p>
      </div>
    );
  }

  if (error) {
    return <AppAlert type="error" message={error} onClose={() => void templateQuery.refetch()} />;
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <h3 className="text-lg font-semibold mb-4">Шаблон заключения</h3>
        {templateInfo?.exists ? (
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="text-3xl">DOCX</span>
              <div>
                <p className="font-medium">{templateInfo.name}</p>
                <p className="text-sm text-muted-foreground">
                  Size: {(templateInfo.size / 1024).toFixed(1)} KB
                </p>
                <p className="text-sm text-muted-foreground">
                  Updated: {formatDate(templateInfo.lastModified)}
                </p>
              </div>
            </div>
            <p className="text-sm text-muted-foreground mt-4">
              Для обновления шаблона обратитесь к администратору сервера. Загрузите новый файл
              expertise.docx в папку templates на сервере.
            </p>
          </div>
        ) : (
          <AppAlert type="error" message="Шаблон не найден. Обратитесь к администратору." />
        )}
      </CardContent>
    </Card>
  );
}
