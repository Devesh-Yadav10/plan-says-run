import type { DistanceUnit, RunSession, Session, Step, WorkoutId } from '@plansays/engine';
import { stepGoal, stepPace, stepSections } from './steps.js';
import type { Text } from './text.js';
import { workoutName } from './workoutNames.js';

// done: with what was recorded; workout: the one a strength session is in openGym
type Entry = {
  readonly session: Session;
  readonly done?: { readonly distanceM?: number };
  readonly workout?: WorkoutId;
};

function titleOf({ session, done, workout }: Entry, unit: DistanceUnit, text: Text): string {
  if (workout !== undefined)
    return `${workoutName(workout)}, ${text.plan.session.size(session, unit)}`;
  const name = text.sessionName(session, unit);
  if (done) {
    const { distanceM } = done;
    return distanceM === undefined ? name : `${name}, ${text.format.runDistance(distanceM, unit)}`;
  }
  // Its name is its distance; nameAndSize leaves the size out for a race only
  if (session.kind === 'tuneUp' && session.name === undefined) return name;
  return text.plan.session.nameAndSize(session, unit);
}

// "no faster than 6:10 /km". Others may see the calendar, so a step with only a heart rate zone has its
// effort instead; the name of a recovery says that already
const targetOf = (step: Step, unit: DistanceUnit, text: Text): string | undefined =>
  stepPace(step, 'outdoor', unit, text.format) ??
  (step.kind === 'recover' ? undefined : text.effortName[step.target.effort]);

// A line for each step: "Run 6 × 20 s · Hard". Repeated steps that alternate stand under their "5 ×"
const stepLines = (run: RunSession, unit: DistanceUnit, text: Text): string[] =>
  stepSections(run).flatMap(({ group, blocks }) =>
    blocks.flatMap(({ repeat, steps }) => {
      const alternate = repeat > 1 && steps.length > 1;
      const lines = steps.map((step) => {
        const name = text.stepName[step.kind];
        const goal = stepGoal(step, run, unit, text.format);
        const work = repeat > 1 && !alternate ? `${name} ${repeat} × ${goal}` : `${name} ${goal}`;
        // As in the app, a warm-up or a cool-down says how it is done only when it is not run
        const said =
          group === 'main'
            ? work
            : `${text.shared.stepGroup[group]}: ${step.kind === 'run' ? goal : work}`;
        const target = targetOf(step, unit, text);
        return target === undefined ? said : `${said} · ${target}`;
      });
      return alternate ? [`${repeat} ×`, ...lines.map((line) => `– ${line}`)] : lines;
    }),
  );

// The words of a calendar entry, as plain text
export function calendarWords(
  entry: Entry,
  unit: DistanceUnit,
  text: Text,
): { title: string; description?: string } {
  const { session, done } = entry;
  const title = titleOf(entry, unit, text);
  if (done || session.kind !== 'run') return { title };
  return { title, description: stepLines(session, unit, text).join('\n') };
}
