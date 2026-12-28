import { HealthConnect } from '@plansays/capacitor-watch';
import { BACKFILL_KEY } from '../import/backfill';
import { isIntervalsRun } from '../intervals/foundRun';
import { phone } from '../phone';
import type { PlanStorage } from '../planStore';

let replacing = false;

// Whether other training is taking the place of the one a pass imports into. Its runs then stay
// unacknowledged, so that they come in again
export const isTrainingReplaced = (): boolean => replacing;

// Runs and activities the app will no longer hold as other training takes their place. They may come in
// again, so the past runs are read from the start: flush BACKFILL_KEY before the replacing. Nothing is
// acknowledged from then on; goOn is for when the replacing failed
export function forgetReplacedHealth(
  storage: Pick<PlanStorage, 'getItem' | 'setItem' | 'removeItem'>,
  replaced: ReadonlySet<string>,
): {
  forgotten: Promise<void>;
  goOn: () => void;
} {
  if (phone().health !== 'connect') {
    return { forgotten: Promise.resolve(), goOn: () => undefined };
  }
  replacing = true;
  const workoutIds = [...replaced].filter((id) => !isIntervalsRun(id));
  const goOn = () => void (replacing = false);
  if (workoutIds.length === 0) return { forgotten: Promise.resolve(), goOn };
  const backfill = storage.getItem(BACKFILL_KEY);
  storage.removeItem(BACKFILL_KEY);
  return {
    forgotten: HealthConnect.forget({ workoutIds }),
    goOn: () => {
      if (backfill !== null) storage.setItem(BACKFILL_KEY, backfill);
      goOn();
    },
  };
}
