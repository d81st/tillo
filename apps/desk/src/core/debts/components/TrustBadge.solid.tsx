/** @jsxImportSource solid-js */
import { TRUST_LABELS, TRUST_TONES } from '../../../shared/format';
import type { TrustStatus } from '../../../shared/types';
import { Badge } from '../../../solid/shared/ui';

/** Отметка доверия к клиенту (как TrustBadge в Credit.tsx): надёжный, под наблюдением, стоп-лист */
export function TrustBadge(props: { status: TrustStatus }) {
  return (
    <Badge tone={TRUST_TONES[props.status]} icon={props.status === 'stop' ? 'lock' : props.status === 'watch' ? 'alert' : props.status === 'reliable' ? 'check' : undefined}>
      {TRUST_LABELS[props.status]}
    </Badge>
  );
}
