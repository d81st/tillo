import { useNavigate } from 'react-router-dom';
import { usePolling } from '../../../shared/hooks';
import type { PultCtx } from '../../../shared/screens';
import { Button } from '../../../shared/ui';
import { Panel } from '../../../core/pult';
import type { SalonMaster, Visit } from '../salon.types';
import * as salonApi from '../salon.api';
import SalonToday from './SalonToday';

/** Пульт: записи и очередь салона на сегодня, мастера с часами работы */
export default function SalonPultPanel({ now, refreshKey }: PultCtx) {
  const navigate = useNavigate();
  const day = usePolling(() => salonApi.listVisitsToday<{ visits: Visit[] }>(), 20000, [refreshKey]);
  const masters = usePolling(() => salonApi.listMastersToday<SalonMaster[]>(), 60000, [refreshKey]);
  if (!day.data) return null;
  return (
    <Panel title="Салон сегодня" icon="scissors" i={2} actions={<Button tone="ghost" size="sm" onClick={() => navigate('/salon')}>Записи</Button>}>
      <SalonToday visits={day.data.visits} masters={masters.data ?? []} now={now} onOpen={() => navigate('/salon')} />
    </Panel>
  );
}
