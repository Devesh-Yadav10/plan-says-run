import {
  hasOneSetLess,
  strengthChecklist,
  strengthWorkout,
  strengthWorkoutId,
} from '@plansays/engine';
import type { Plan, StrengthItem, StrengthSession, WorkoutExercise } from '@plansays/engine';
import { workoutName } from '@plansays/text';
import type { Text } from '@plansays/text';
import type { CoachData } from './data.js';

type Named<T> = T & { readonly name: string };
type StrengthDay = {
  readonly workout?: string; // its name, when the runner does strength in openGym
  readonly heading: readonly string[];
  readonly lines: readonly string[];
  readonly items: readonly Named<StrengthItem>[] | readonly Named<WorkoutExercise>[];
};

/** What the runner does on a strength day: the workout in openGym, or the checklist. */
export function strengthDay(
  { doc }: CoachData,
  text: Text,
  plan: Plan,
  session: StrengthSession,
): StrengthDay {
  const { strengthItem } = text.plan.session;
  const { strengthApp } = doc;
  if (strengthApp === undefined) {
    const items = strengthChecklist(plan, session.id);
    return {
      heading: [],
      lines: items.map((i) => strengthItem(i)),
      items: items.map((i) => ({ ...i, name: text.exercise(i.exerciseId) })),
    };
  }
  const id = strengthWorkoutId(plan, session.id);
  const { exercises } = strengthWorkout(plan.request, strengthApp.experience, id);
  const workout = workoutName(id);
  return {
    workout,
    heading: [
      `${workout} in openGym:`,
      ...(hasOneSetLess(session, id) ? ['Light week: one set less of each exercise.'] : []),
    ],
    lines: exercises.map((e) => strengthItem(e)),
    items: exercises.map((e) => ({ ...e, name: text.openGymExercise(e.openGymId) })),
  };
}
