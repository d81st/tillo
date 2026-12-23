import { useSummaryRefresh } from '@/solid/shared/summary';
import OpenShiftSheet from './OpenShiftSheet.solid';

/** Окно открытия смены поверх любого экрана (зовёт оболочка: solid/shared/shift.ts) */
export default function ShiftOpener(props: { onClose: () => void }) {
  const refresh = useSummaryRefresh();
  return (
    <OpenShiftSheet
      onClose={props.onClose}
      onDone={() => {
        props.onClose();
        void refresh();
      }}
    />
  );
}
