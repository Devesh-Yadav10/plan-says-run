import { InvalidRequestError } from './errors.js';
import { OPEN_GYM_EXERCISES, SUPERSETS, WORKOUT_ROWS } from './openGymLibrary.js';
import type {
  LiftingExperience,
  OpenGymExerciseId,
  WorkoutKind,
  WorkoutList,
  WorkoutRow,
} from './openGymLibrary.js';
import { strengthOf } from './records.js';
import { STRENGTH_DOWNGRADED_MINUTES, STRENGTH_ITEMS } from './tables.js';
import type {
  IsoDate,
  Plan,
  PlanRequest,
  StrengthEquipment,
  StrengthPrefs,
  StrengthSession,
  Week,
} from './types.js';

export type WorkoutId = WorkoutList | 'legsLight' | 'fullLight';

export type WorkoutExercise = {
  readonly openGymId: OpenGymExerciseId;
  readonly sets: number;
  readonly restS: number;
  readonly perSide?: true; // reps and seconds count for each side
  readonly pair?: 1 | 2 | 3; // done in turns with the one beside it that has the same number
} & ({ readonly reps: number } | { readonly seconds: number });

export interface StrengthWorkout {
  readonly id: WorkoutId;
  readonly exercises: readonly WorkoutExercise[];
}

interface Work {
  readonly sets: number;
  readonly amount: number; // reps, or seconds of a hold
  readonly restS: number;
}
type WorkByExperience = Record<LiftingExperience, Work>;

const work = (sets: number, amount: number, restS: number): Work => ({ sets, amount, restS });

const MAIN: Record<StrengthEquipment, WorkByExperience> = {
  gym: { new: work(3, 10, 90), some: work(3, 8, 120), regular: work(4, 5, 180) },
  dumbbells: { new: work(3, 10, 90), some: work(3, 8, 120), regular: work(4, 8, 120) },
  none: { new: work(3, 8, 60), some: work(3, 10, 60), regular: work(3, 12, 60) },
};
const OTHERS: Record<Exclude<WorkoutKind, 'main'>, WorkByExperience> = {
  jump: { new: work(3, 5, 60), some: work(3, 5, 60), regular: work(3, 5, 60) },
  accessory: { new: work(2, 10, 60), some: work(3, 10, 90), regular: work(3, 8, 90) },
  small: { new: work(2, 12, 45), some: work(3, 12, 45), regular: work(3, 12, 45) },
  core: { new: work(2, 8, 45), some: work(3, 10, 45), regular: work(3, 10, 45) },
};
const HOLD: WorkByExperience = {
  new: work(2, 20, 45),
  some: work(3, 30, 45),
  regular: work(3, 40, 45),
};

// Reps of a main lift in the light version, by its normal reps
const LIGHT_MAIN_REPS: Readonly<Record<number, number>> = { 5: 3, 8: 5, 10: 8, 12: 10 };
const LIGHT_MAX_EXERCISES = 7;
const SHORT_EXERCISES = 4;
const RACE_WEEK_SETS = 2;

const PAIR_REST_S = { first: 45, second: 60 } as const;

const TRAINING_ORDER: readonly WorkoutKind[] = ['jump', 'main', 'accessory', 'small', 'core'];

const LIGHT_VERSION_OF = { legsLight: 'legs', fullLight: 'full' } as const;
const isLight = (id: WorkoutId): id is keyof typeof LIGHT_VERSION_OF => id in LIGHT_VERSION_OF;

// Accessories (single leg, glute) and shin work can wait in a light week
const inLightVersion = ({ kind, slot }: WorkoutRow): boolean =>
  kind !== 'accessory' && slot !== 'shin';

interface Chosen {
  readonly row: WorkoutRow;
  readonly openGymId: OpenGymExerciseId;
}

// The supersets of a workout that has both exercises
function supersetsOf(chosen: readonly Chosen[]): (readonly [Chosen, Chosen])[] {
  return SUPERSETS.flatMap(({ slots, bothLegs, only }) => {
    const [first, second] = slots.map((slot) => chosen.find(({ row }) => row.slot === slot));
    if (!first || !second) return [];
    const ids = [first.openGymId, second.openGymId];
    if (only && ids.some((id, i) => id !== only[i])) return [];
    const fits = ids.every((id) => {
      const { perSide, hold }: { perSide?: true; hold?: true } = OPEN_GYM_EXERCISES[id];
      return !hold && !(bothLegs && perSide);
    });
    return fits ? [[first, second] as const] : [];
  });
}

export function strengthWorkout(
  request: PlanRequest,
  experience: LiftingExperience,
  id: WorkoutId,
): StrengthWorkout {
  const { equipment, minutes } = request.strength;
  const light = isLight(id);
  const list = light ? LIGHT_VERSION_OF[id] : id;
  const count =
    list === 'shortCore' || list === 'raceWeek' ? SHORT_EXERCISES : STRENGTH_ITEMS[minutes];

  const possible = WORKOUT_ROWS[list].flatMap((row) => {
    const openGymId = row.ids[equipment][experience];
    const skipped = openGymId === null || (row.kind === 'jump' && request.runner.injuryHistory);
    return skipped ? [] : [{ row, openGymId }];
  });
  const full = possible.slice(0, count);
  const chosen = light
    ? full.filter(({ row }) => inLightVersion(row)).slice(0, LIGHT_MAX_EXERCISES)
    : full;

  const exerciseOf = (kind: WorkoutKind, openGymId: OpenGymExerciseId): WorkoutExercise => {
    const { perSide, hold }: { perSide?: true; hold?: true } = OPEN_GYM_EXERCISES[openGymId];
    const normal = (hold ? HOLD : kind === 'main' ? MAIN[equipment] : OTHERS[kind])[experience];
    const sets = light
      ? Math.ceil(normal.sets / 2)
      : list === 'raceWeek'
        ? RACE_WEEK_SETS
        : normal.sets;
    const common = { openGymId, sets, restS: normal.restS, ...(perSide && { perSide }) };
    if (hold) return { ...common, seconds: normal.amount };
    const fewer = light && kind === 'main' ? LIGHT_MAIN_REPS[normal.amount] : undefined;
    return { ...common, reps: fewer ?? normal.amount };
  };
  const ordered = TRAINING_ORDER.flatMap((kind) => chosen.filter(({ row }) => row.kind === kind));
  const supersets = supersetsOf(ordered).sort(
    ([a], [b]) => ordered.indexOf(a) - ordered.indexOf(b),
  );
  const exercises = ordered.flatMap((e): WorkoutExercise[] => {
    const exercise = exerciseOf(e.row.kind, e.openGymId);
    const at = supersets.findIndex((s) => s.includes(e));
    const superset = supersets[at];
    if (!superset) return [exercise];
    // The second one stands right after the first
    const [first, second] = superset;
    if (e !== first) return [];
    const pair = (at + 1) as 1 | 2 | 3;
    return [
      { ...exercise, restS: PAIR_REST_S.first, pair },
      { ...exerciseOf(second.row.kind, second.openGymId), restS: PAIR_REST_S.second, pair },
    ];
  });
  return { id, exercises };
}

// Four a week for overall strength has two leg days in place of core, but older plans had core there
const plansCore = ({ focus, sessionsPerWeek }: StrengthPrefs): boolean =>
  sessionsPerWeek >= (focus === 'running' ? 2 : 3);

// The choices of its week, but as long as the session is: core is shorter than the others, and in
// older plans it wasn't
const strengthFor = (plan: Plan, session: StrengthSession): StrengthPrefs => ({
  ...strengthOf(plan, session),
  minutes: session.minutes,
});

function workoutIdOf(plan: Plan, week: Week, session: StrengthSession): WorkoutId {
  const prefs = strengthOf(plan, session);
  const light = session.intensity === 'light';
  switch (session.type) {
    case 'lower':
      if (light) return 'legsLight';
      return session.slot === 'A' ? 'legs' : 'legsB';
    case 'full':
      return light ? 'fullLight' : 'full';
    case 'upper':
      return session.slot === 'A' ? 'upper' : 'upperB';
    case 'core':
      if (session.minutes !== STRENGTH_DOWNGRADED_MINUTES) return 'core';
      if (week.sessions.some((s) => s.kind === 'race')) return 'raceWeek';
      // The session doesn't say that it replaces leg work, but the runner didn't ask for a short one
      return prefs.minutes === STRENGTH_DOWNGRADED_MINUTES && plansCore(prefs)
        ? 'core'
        : 'shortCore';
  }
}

function strengthDay(plan: Plan, sessionId: string): { week: Week; session: StrengthSession } {
  for (const week of plan.weeks) {
    const session = week.sessions.find((s) => s.id === sessionId);
    if (session?.kind === 'strength') return { week, session };
  }
  throw new InvalidRequestError('sessionId', 'is not a strength session of the plan');
}

export function strengthWorkoutId(plan: Plan, sessionId: string): WorkoutId {
  const { week, session } = strengthDay(plan, sessionId);
  return workoutIdOf(plan, week, session);
}

// The workout of a session, by the choices of its week
export function strengthWorkoutOn(
  plan: Plan,
  sessionId: string,
  experience: LiftingExperience,
): StrengthWorkout {
  const { week, session } = strengthDay(plan, sessionId);
  const id = workoutIdOf(plan, week, session);
  return strengthWorkout({ ...plan.request, strength: strengthFor(plan, session) }, experience, id);
}

// In a light week the leg workouts have a light version. These don't, so the runner does less of them
const WITHOUT_LIGHT: readonly WorkoutId[] = ['upper', 'upperB', 'core'];

export const hasOneSetLess = (session: StrengthSession, id: WorkoutId): boolean =>
  session.intensity === 'light' && WITHOUT_LIGHT.includes(id);

// The workouts that the plan uses from a day on, in the order of their first use and as they are at
// their last one
export function strengthWorkouts(
  plan: Plan,
  experience: LiftingExperience,
  from?: IsoDate,
): readonly StrengthWorkout[] {
  const last = new Map<WorkoutId, StrengthPrefs>();
  for (const week of plan.weeks) {
    for (const s of week.sessions) {
      if (s.kind !== 'strength' || (from !== undefined && s.date < from)) continue;
      last.set(workoutIdOf(plan, week, s), strengthFor(plan, s));
    }
  }
  return [...last].map(([id, strength]) =>
    strengthWorkout({ ...plan.request, strength }, experience, id),
  );
}
