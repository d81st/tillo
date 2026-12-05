import { useParams } from 'react-router-dom';
import { usePolling } from '../../shared/hooks';
import { EmptyState, ErrorState, Skeleton } from '../../shared/ui';
import CaseEditor from './case/CaseEditor';
import * as expertiseApi from './expertise.api';

/** Карточка дела автоэкспертизы: данные заключения, оценка, работы, итоги, фото (`/expertise/:id`) */
export default function CasePage() {
  const id = Number(useParams().id);
  const q = usePolling(() => expertiseApi.detail(id), 0, [id]);
  if (!Number.isInteger(id) || id <= 0) return <EmptyState icon="inbox" title="Дело не найдено" />;
  if (q.error) return <ErrorState message={q.error} onRetry={q.refresh} />;
  if (!q.data) return <Skeleton card lines={6} />;
  // key: при переходе на другое дело форма создаётся заново
  return <CaseEditor key={q.data.case.id} initial={q.data} />;
}
