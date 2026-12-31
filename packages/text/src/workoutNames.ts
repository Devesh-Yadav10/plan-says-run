import type { WorkoutId } from '@plansays/engine';

// The same in every language: they are the names of the runner's routines in openGym, which stay when
// the language changes
const WORKOUT_NAMES: Record<WorkoutId, string> = {
  legs: 'PSR Legs',
  legsB: 'PSR Legs B',
  legsLight: 'PSR Legs Light',
  full: 'PSR Full Body',
  fullLight: 'PSR Full Body Light',
  upper: 'PSR Upper',
  upperB: 'PSR Upper B',
  core: 'PSR Core',
  shortCore: 'PSR Short Core',
  raceWeek: 'PSR Race Week',
};

export const workoutName = (id: WorkoutId): string => WORKOUT_NAMES[id];
