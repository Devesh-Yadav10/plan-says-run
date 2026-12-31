import { hasOneSetLess, strengthWorkoutOn, strengthWorkouts } from '@plansays/engine';
import type {
  IsoDate,
  LiftingExperience,
  Plan,
  StrengthSession,
  StrengthWorkout,
} from '@plansays/engine';
import type { StrengthApp } from '@plansays/training';
import { planPart } from '../dates';
import { sameWorkout } from './sent';

// What the runner still needs in openGym: from today on, until the next plan takes over
export const workoutsLeft = (
  plan: Plan,
  next: Plan | undefined,
  experience: LiftingExperience,
  today: IsoDate,
): readonly StrengthWorkout[] => strengthWorkouts(planPart(plan, next).shown, experience, today);

// The Monday from which the workouts above are for, while sessions before it still do others
export function workoutsFrom(
  plan: Plan,
  next: Plan | undefined,
  experience: LiftingExperience,
  today: IsoDate,
): IsoDate | undefined {
  const { shown } = planPart(plan, next);
  const listed = strengthWorkouts(shown, experience, today);
  const last = shown.weeks
    .flatMap((w) => w.sessions)
    .filter((s) => s.kind === 'strength' && s.date >= today)
    .filter((s) => isReplaced(strengthWorkoutOn(shown, s.id, experience), listed))
    .at(-1);
  if (last === undefined) return undefined;
  return shown.adjustments?.filter((r) => r.kind === 'strength').find((r) => r.from > last.date)
    ?.from;
}

const isReplaced = (workout: StrengthWorkout, listed: readonly StrengthWorkout[]): boolean =>
  listed.some((w) => w.id === workout.id && !sameWorkout(w, workout));

// What a strength session of the plan is in openGym; undefined with the checklist, and on a past day, as
// the choice can be newer than it. isReplaced: a change ahead makes it another workout, which is the
// one to send
export function sessionWorkout(
  plan: Plan,
  session: StrengthSession,
  strengthApp: StrengthApp | undefined,
  today: IsoDate,
): (StrengthWorkout & { oneSetLess: boolean; isReplaced: boolean }) | undefined {
  if (strengthApp === undefined || session.date < today) return undefined;
  const workout = strengthWorkoutOn(plan, session.id, strengthApp.experience);
  return {
    ...workout,
    oneSetLess: hasOneSetLess(session, workout.id),
    isReplaced: isReplaced(workout, strengthWorkouts(plan, strengthApp.experience, today)),
  };
}
