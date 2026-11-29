import { useAuth } from '../../../shared/auth';
import PcHallCard from './PcHallCard';

/** Карточка ПК-зала в настройках: менять подключение может тот, кто управляет настройками */
export default function PcHallSettings() {
  const { can } = useAuth();
  return <PcHallCard manage={can('settings.manage')} />;
}
