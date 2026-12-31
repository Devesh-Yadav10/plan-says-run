import type { IsoDate, StrengthWorkout, WorkoutExercise, WorkoutId } from '@plansays/engine';
import { isRecord } from '@plansays/training';
import type { PlanStorage } from '../planStore';

export const SENT_KEY = 'plansays.openGymSent';

// name: as openGym got it. print: what the workout held
type Sent = { readonly name: string; readonly print: string; readonly date: IsoDate };
// What this phone sent to openGym, the last one of each workout
export type SentWorkouts = { readonly [id in WorkoutId]?: Sent };
export type Mark = 'sent' | 'changed';

// Only what openGym gets, so a new field of the engine changes no print
function exercisePrint(exercise: WorkoutExercise): string {
  const { openGymId, sets, restS, perSide, pair } = exercise;
  const work = 'seconds' in exercise ? `${exercise.seconds}s` : exercise.reps;
  const more = [...(perSide ? ['side'] : []), ...(pair ? [`pair ${pair}`] : [])];
  return [openGymId, `${sets}x${work}`, restS, ...more].join(' ');
}
const printOf = ({ exercises }: StrengthWorkout): string => exercises.map(exercisePrint).join(', ');

export const sameWorkout = (a: StrengthWorkout, b: StrengthWorkout): boolean =>
  printOf(a) === printOf(b);

const isSent = (v: unknown): v is Sent =>
  isRecord(v) &&
  typeof v.name === 'string' &&
  typeof v.print === 'string' &&
  typeof v.date === 'string';

export function loadSent(storage: Pick<PlanStorage, 'getItem'>): SentWorkouts {
  const stored = storage.getItem(SENT_KEY);
  if (stored === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
  }
  if (isRecord(parsed) && Object.values(parsed).every(isSent)) return parsed as SentWorkouts;
  console.warn('Ignoring the unreadable list of workouts sent to openGym');
  return {};
}

// before: the list so far; a page passes the one it holds, which is ahead of the stored one after a
// refused write. Returns the list with the workout, also when it could not be stored
export function saveSent(
  storage: Pick<PlanStorage, 'getItem' | 'setItem'>,
  workout: StrengthWorkout,
  name: string,
  date: IsoDate,
  before: SentWorkouts = loadSent(storage),
): SentWorkouts {
  const sent = { ...before, [workout.id]: { name, print: printOf(workout), date } };
  storage.setItem(SENT_KEY, JSON.stringify(sent));
  return sent;
}

// undefined: not sent yet. changed: openGym got it with other content
export function markOf(workout: StrengthWorkout, sent: SentWorkouts): Mark | undefined {
  const last = sent[workout.id];
  if (last === undefined) return undefined;
  return last.print === printOf(workout) ? 'sent' : 'changed';
}
