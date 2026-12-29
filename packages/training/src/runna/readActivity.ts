import {
  TAKEOVER_ID_PREFIX,
  checkActivityRecord,
  distanceMetres,
  raceResult,
  sourceOf,
} from '@plansays/engine';
import type {
  ActivityRecord,
  ActivityType,
  Effort,
  IsoDate,
  RaceResult,
  RunRecord,
  RunSteps,
  Step,
  TakenKind,
} from '@plansays/engine';
import { recordOf } from '../runImport.js';
import type { FoundTrackPoint } from '../runImport.js';
import { raceDistance } from './readPlan.js';
import { checked, lookUp, numberIn, numberOf, objectOf, positive, textOf } from './values.js';
import type { Json } from './values.js';
import { workoutText } from './workoutText.js';
import type { TextStep, TextWorkout } from './workoutText.js';

// The App Store's id of the app
const SOURCE = { bundleId: 'com.runbuddy.prod', name: 'Runna' };
const KINDS: Record<string, TakenKind> = {
  EASY_RUN: 'easy',
  LONG_RUN: 'long',
  TEMPO: 'tempo',
  INTERVALS: 'intervals',
  TAPER_INTERVALS: 'sharpener',
  TIME_TRIAL: 'timeTrial',
  RACE: 'race',
};
const ACTIVITY_TYPES: Record<string, ActivityType> = { STRENGTH: 'strength', PILATES: 'pilates' };
const LAST_MS = 4e12; // in the year 2096
const MAX_OFFSET_MS = 14 * 3_600_000;
const BEST_WITHIN = 0.01; // the file gives distances in whole metres
const RUN_WITHIN = 0.05;

export type Timed = {
  readonly id: string;
  readonly start: string;
  readonly end: string;
  readonly date: IsoDate; // the local day it ended
  readonly movingS: number;
  readonly elapsedS: number;
};

export const isStravaCopy = (a: Json): boolean =>
  a.recordType === 'STRAVA' || textOf(a.id)?.startsWith('strava-') === true;

export const isRun = (a: Json): boolean => /(?:^|_)RUN$/.test(textOf(a.type) ?? '');

// A phone names the file of a recording after the id, so nothing that could lead elsewhere
const ID = /^[\w.:-]+$/;

// undefined without an id, a type or its times, or when it is still to come
export function timedOf(a: Json, today: IsoDate): Timed | undefined {
  const id = textOf(a.id);
  const startMs = numberIn(a.createdOn, 1, LAST_MS);
  const { movingTime, totalTime } = objectOf(a.summary);
  const total = positive(totalTime) ?? positive(movingTime);
  if (id === undefined || !ID.test(id) || textOf(a.type) === undefined) return undefined;
  if (startMs === undefined || total === undefined || total > LAST_MS) return undefined;
  const moving = Math.min(positive(movingTime) ?? total, total);
  const offsetMs = numberIn(a.tzOffset, -MAX_OFFSET_MS, MAX_OFFSET_MS) ?? 0;
  const endMs = startMs + total;
  const date = new Date(endMs + offsetMs).toISOString().slice(0, 10);
  if (date > today) return undefined;
  return {
    id,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    date,
    movingS: moving / 1000,
    elapsedS: total / 1000,
  };
}

export function runOf(
  a: Json,
  { id, date, ...times }: Timed,
  track: readonly FoundTrackPoint[],
): RunRecord | undefined {
  const { distance, averageHeartRate, elevationGain } = objectOf(a.summary);
  const avgHr = positive(averageHeartRate);
  const ascentM = positive(elevationGain);
  const run = {
    workoutId: `${TAKEOVER_ID_PREFIX}${id}`,
    ...times,
    indoor: a.type === 'INDOOR_RUN',
    distanceM: positive(distance) ?? 0,
    ...(avgHr !== undefined && { avgHr }),
    ...(ascentM !== undefined && { ascentM }),
    track,
    source: SOURCE,
  };
  // What it drops shows in the record, and the reader counts it
  return recordOf(run, date, () => undefined);
}

export function activityOf(a: Json, timed: Timed): ActivityRecord | undefined {
  const { distance, averageHeartRate, elevationGain } = objectOf(a.summary);
  const core = {
    id: `${TAKEOVER_ID_PREFIX}${timed.id}`,
    source: sourceOf(SOURCE),
    start: timed.start,
    end: timed.end,
    date: timed.date,
    type: lookUp(ACTIVITY_TYPES, a.type) ?? 'other',
    durationS: timed.movingS,
  };
  const extras = {
    ...(positive(distance) !== undefined && { distanceM: numberOf(distance) }),
    ...(positive(averageHeartRate) !== undefined && { avgHr: numberOf(averageHeartRate) }),
    ...(positive(elevationGain) !== undefined && { ascentM: numberOf(elevationGain) }),
  };
  return (
    checked(() => checkActivityRecord({ ...core, ...extras })) ??
    checked(() => checkActivityRecord(core))
  );
}

// The plan and the kind of a planned workout, from its id; the week in it isn't the week it was run
export function plannedOf(a: Json): { orderId: string; kind: TakenKind } | undefined {
  const match = /^(.{1,200}?)_plan_week_\d{1,4}_([A-Z0-9_]{1,60})_\d{1,4}$/.exec(
    textOf(a.workoutId) ?? '',
  );
  const [, orderId, type] = match ?? [];
  if (orderId === undefined) return undefined;
  return { orderId, kind: lookUp(KINDS, type) ?? 'other' };
}

export function textOfWorkout(a: Json): { workout?: TextWorkout; notUnderstood: boolean } {
  const text = textOf(a.description);
  const workout = text === undefined ? undefined : workoutText(text);
  return {
    ...(workout && { workout }),
    notUnderstood: text !== undefined && workout === undefined,
  };
}

const HARD_EFFORT: Record<TakenKind, Effort> = {
  easy: 3,
  long: 3,
  tempo: 4,
  intervals: 5,
  sharpener: 5,
  timeTrial: 5,
  race: 5,
  other: 3,
};
// A paced step this much slower than the fastest is no longer the hard part
const HARD_WITHIN = 1.05;

const allSteps = ({ warmup, blocks, cooldown }: TextWorkout): TextStep[] => [
  ...(warmup ? [warmup] : []),
  ...blocks.flatMap((b) => b.steps),
  ...(cooldown ? [cooldown] : []),
];

const REP_KINDS: readonly TakenKind[] = ['tempo', 'intervals', 'sharpener'];

// The text names no effort. The fastest steps get that of their kind of workout, and so does a paced
// step with a walking rest right after it: a set can have slower reps. Other paced steps are steady
export function runSteps(workout: TextWorkout, kind: TakenKind): RunSteps {
  const fastest = Math.min(...allSteps(workout).map((s) => s.pace?.fast ?? Infinity));
  const effortOf = ({ kind: move, easy, pace }: TextStep, next?: TextStep): Effort => {
    if (move === 'walk') return 1;
    if (easy) return 2;
    const isRep = next?.kind === 'walk' && REP_KINDS.includes(kind);
    return pace === undefined || isRep || pace.fast <= fastest * HARD_WITHIN
      ? HARD_EFFORT[kind]
      : 3;
  };
  const step = (s: TextStep, next?: TextStep): Step => ({
    kind: s.kind,
    goal:
      s.metres === undefined
        ? { type: 'time', seconds: s.seconds ?? 0 }
        : { type: 'distance', metres: s.metres },
    target: {
      ...(s.pace && { pace: s.pace }),
      ...(s.ceiling !== undefined && { paceCeiling: s.ceiling }),
      effort: effortOf(s, next),
    },
  });
  return {
    ...(workout.warmup && { warmup: step(workout.warmup) }),
    blocks: workout.blocks.map((b) => ({
      repeat: b.repeat,
      steps: b.steps.map((s, i) => step(s, b.steps[i + 1])),
    })),
    ...(workout.cooldown && { cooldown: step(workout.cooldown) }),
  };
}

const runParts = (workout: TextWorkout | undefined) =>
  (workout?.blocks ?? []).flatMap(({ repeat, steps }) =>
    steps.filter((s) => s.kind === 'run').map((step) => ({ repeat, step })),
  );

// A race can be written in parts; undefined when one of them is a time
function wholeKm(workout: TextWorkout | undefined): number | undefined {
  const metres = runParts(workout).map(({ repeat, step }) => repeat * (step.metres ?? NaN));
  const km = metres.reduce((sum, m) => sum + m, 0) / 1000;
  return Number.isNaN(km) ? undefined : km;
}

// A time trial has one hard part
function hardKm(workout: TextWorkout | undefined): number | undefined {
  const [first, ...others] = runParts(workout).filter(({ step }) => !step.easy);
  if (first?.step.metres === undefined || first.repeat > 1 || others.length > 0) return undefined;
  return first.step.metres / 1000;
}

// What a time trial or a race says about the runner. raceKm: the distance of the plan's race
export function resultOf(
  a: Json,
  run: RunRecord,
  kind: 'timeTrial' | 'race',
  workout: TextWorkout | undefined,
  raceKm: unknown,
): RaceResult | undefined {
  const distance =
    kind === 'race'
      ? (raceDistance(wholeKm(workout)) ?? raceDistance(raceKm))
      : raceDistance(hardKm(workout));
  if (distance === undefined) return undefined;
  const distanceM = distanceMetres(distance);
  const isWithin = (metres: number | undefined, share: number) =>
    metres !== undefined && Math.abs(metres - distanceM) <= distanceM * share;
  const bests = (Array.isArray(a.fastestTimes) ? a.fastestTimes : []).map(objectOf);
  const bestMs = positive(bests.find((b) => isWithin(numberOf(b.distance), BEST_WITHIN))?.time);
  const timeS =
    bestMs !== undefined
      ? bestMs / 1000
      : isWithin(run.distanceM, RUN_WITHIN)
        ? run.movingS
        : undefined;
  if (timeS === undefined) return undefined;
  const result = {
    distanceM,
    timeS: Math.round(timeS),
    date: run.date,
    ...(kind === 'timeTrial' && { source: 'timeTrial' }),
  };
  return checked(() => raceResult(result, 'result'));
}
