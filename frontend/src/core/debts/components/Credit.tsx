import { TRUST_LABELS, TRUST_TONES } from '../../../shared/format';
import { Badge } from '../../../shared/ui';
import type { TrustStatus } from '../../../shared/types';

/** Отметка доверия (React — для выбора клиента в окнах на React; на Solid — TrustBadge.solid.tsx) */
export function TrustBadge({ status }: { status: TrustStatus }) {
  return (
    <Badge tone={TRUST_TONES[status]} icon={status === 'stop' ? 'lock' : status === 'watch' ? 'alert' : status === 'reliable' ? 'check' : undefined}>
      {TRUST_LABELS[status]}
    </Badge>
  );
}
