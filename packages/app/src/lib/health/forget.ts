import { HealthConnect } from '@plansays/capacitor-watch';
import { isIntervalsRun } from '../intervals/foundRun';
import { phone } from '../phone';

let replacing = false;

// Whether other training is taking the place of the one a pass imports into. Its runs then stay
// unacknowledged, so that they come in again
export const isTrainingReplaced = (): boolean => replacing;

// Runs and activities the app will no longer hold as other training takes their place. They may come in
// again. Nothing is acknowledged from then on; goOn is for when the replacing failed
export function forgetReplacedHealth(replaced: ReadonlySet<string>): {
  forgotten: Promise<void>;
  goOn: () => void;
} {
  if (phone().health !== 'connect') {
    return { forgotten: Promise.resolve(), goOn: () => undefined };
  }
  replacing = true;
  const workoutIds = [...replaced].filter((id) => !isIntervalsRun(id));
  return {
    forgotten: workoutIds.length === 0 ? Promise.resolve() : HealthConnect.forget({ workoutIds }),
    goOn: () => void (replacing = false),
  };
}
