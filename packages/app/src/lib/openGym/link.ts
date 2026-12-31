import type { StrengthWorkout, WorkoutExercise, WorkoutId } from '@plansays/engine';
import { base64url } from '../base64url';

// The easy versions: openGym plans the next normal workout as if they had not been done
const EASY: readonly WorkoutId[] = ['legsLight', 'fullLight', 'raceWeek'];

// openGym does neighbours with the same id in turns
const SUPERSET_IDS = { 1: 'a', 2: 'b', 3: 'c' } as const;

function planExercise(exercise: WorkoutExercise) {
  const { openGymId, sets, restS, perSide, pair } = exercise;
  const more = { ...(perSide && { side: true }), ...(pair && { sg: SUPERSET_IDS[pair] }) };
  if ('seconds' in exercise) {
    return { id: openGymId, sets, mode: 'time', sec: exercise.seconds, restSec: restS, ...more };
  }
  // openGym counts the reps of both sides together, but the seconds of each
  const reps = perSide ? exercise.reps * 2 : exercise.reps;
  return { id: openGymId, sets, reps, restSec: restS, ...more };
}

// undefined where the browser can't compress this way
function deflater(): CompressionStream | undefined {
  if (typeof CompressionStream === 'undefined') return undefined;
  try {
    return new CompressionStream('deflate-raw');
  } catch (e) {
    if (e instanceof TypeError) return undefined;
    throw e;
  }
}

// openGym reads its links in the web view we run in too. One older than Chrome 130 finds no host in
// opengym://r, and there openGym only takes the workout from an address like #/r/
const linkStart = (): string =>
  new URL('opengym://r').hostname === 'r' ? 'opengym://r#' : 'opengym://r#/r/';

// A link that opens the workout in openGym, to be added there as a routine: a plan file of format 1.
// openGym leaves out weights that are missing and picks up the runner's own
export async function openGymLink(
  workout: StrengthWorkout,
  words: { readonly name: string; readonly note: string },
): Promise<string> {
  const { name, note } = words;
  const routine = {
    id: workout.id,
    name,
    ...(note !== '' && { note }),
    ...(EASY.includes(workout.id) && { excludeFromProgression: true }),
    ex: workout.exercises.map(planExercise),
  };
  const json = JSON.stringify({ opengym_plan: 1, name, unit: 'kg', routines: [routine] });
  const stream = deflater();
  if (stream === undefined) {
    return `${linkStart()}1.j.${base64url(new TextEncoder().encode(json))}`;
  }
  const packed = await new Response(new Blob([json]).stream().pipeThrough(stream)).arrayBuffer();
  return `${linkStart()}1.d.${base64url(new Uint8Array(packed))}`;
}
