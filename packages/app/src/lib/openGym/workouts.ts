import {
  hasOneSetLess,
  strengthWorkout,
  strengthWorkoutId,
  strengthWorkouts,
} from '@plansays/engine';
import type {
  IsoDate,
  LiftingExperience,
  Plan,
  StrengthSession,
  StrengthWorkout,
} from '@plansays/engine';
import type { StrengthApp } from '@plansays/training';
import { planPart } from '../dates';

// What the runner still needs in openGym: from today on, until the next plan takes over
export const workoutsLeft = (
  plan: Plan,
  next: Plan | undefined,
  experience: LiftingExperience,
  today: IsoDate,
): readonly StrengthWorkout[] => strengthWorkouts(planPart(plan, next).shown, experience, today);

// What a strength session of the plan is in openGym; undefined with the checklist, and on a past day, as
// the choice can be newer than it
export function sessionWorkout(
  plan: Plan,
  session: StrengthSession,
  strengthApp: StrengthApp | undefined,
  today: IsoDate,
): (StrengthWorkout & { oneSetLess: boolean }) | undefined {
  if (strengthApp === undefined || session.date < today) return undefined;
  const id = strengthWorkoutId(plan, session.id);
  return {
    ...strengthWorkout(plan.request, strengthApp.experience, id),
    oneSetLess: hasOneSetLess(session, id),
  };
}
