import { Badge } from '@/components/ui/badge';
import { formatDate } from '@/shared/lib/formatters';

/**
 * Отметка «Изменено после скачивания»: документ уже скачивали (отдавали
 * клиенту), а данные с тех пор поменялись. Снимается повторным скачиванием.
 */
export function EditedBadge({
  issuedAt,
  changedAt,
  short,
}: {
  issuedAt?: string | null;
  changedAt?: string | null;
  /** Короткая надпись «Изменено» (карточка на главной). */
  short?: boolean;
}) {
  const hint = [
    issuedAt && `Документ скачан ${formatDate(issuedAt)}`,
    changedAt && `данные изменены ${formatDate(changedAt)}`,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <Badge variant="edited" title={hint ? `${hint}. Скачайте документ заново.` : undefined}>
      {short ? 'Изменено' : 'Изменено после скачивания'}
    </Badge>
  );
}
