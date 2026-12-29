import {
  MAX_ACTIVITY_M,
  MAX_ACTIVITY_S,
  countedRuns,
  isFromTakeover,
  takeOver,
} from '@plansays/engine';
import type {
  ActivityRecord,
  Distance,
  DistanceUnit,
  IsoDate,
  Level,
  RaceResult,
  RunRecord,
  StrengthPrefs,
  TakenWorkout,
  TakeoverInput,
  TakeoverResult,
  Weekday,
} from '@plansays/engine';
import { withStoredRuns } from './copies.js';
import type { TrainingDocument } from './document.js';
import { namingOperation } from './operation.js';

// What a runner brings from another app, in our own terms: nothing here or after it knows which app
// it was. A fact that is absent is asked

// runId: of the run in Takeover.runs; steps: absent when the app's text wasn't understood
export type FinishedWorkout = TakenWorkout;

export type TakeoverPlan = {
  readonly sourceId: string;
  // The Monday of its first week, so week numbers match; of a plan ahead the day it starts
  readonly start: IsoDate;
  readonly status: 'running' | 'ahead' | 'over' | 'noRace';
  readonly race?: {
    readonly date: IsoDate;
    readonly distance: Distance;
    readonly name?: string;
    readonly elevation?: 'flat' | 'rolling' | 'hilly';
  };
  readonly level?: Level;
  readonly runsPerWeek?: number;
  readonly availableDays?: readonly Weekday[];
  readonly longRunDay?: Weekday;
  readonly weeklyVolumeKm?: number;
  readonly longestRunKm?: number;
  readonly strength?: Partial<StrengthPrefs>;
  readonly results: readonly RaceResult[]; // newest first
  readonly workouts: readonly FinishedWorkout[]; // oldest first
};

export type Takeover = {
  readonly plan?: TakeoverPlan;
  readonly runs: readonly RunRecord[];
  readonly activities: readonly ActivityRecord[];
  readonly birthDate?: IsoDate;
  readonly unit?: DistanceUnit;
  // How many were left out, or came without this
  readonly left: {
    readonly strava: number;
    readonly unreadable: number;
    readonly textNotUnderstood: number;
    readonly tracks: number;
  };
};

export const MAX_TAKEN_WORKOUTS = 1_000;
export const MAX_DONE = 2_000; // runs, and days with strength

// What was run and which strength was done, which the volume ahead goes on from: the stored ones and
// those still to be stored, each once, newest first
export function doneFor(
  stored: Pick<TrainingDocument, 'runs' | 'activities'>,
  { runs, activities }: Pick<Takeover, 'runs' | 'activities'>,
): Pick<TakeoverInput, 'done' | 'doneStrength'> {
  const counted = countedRuns([
    ...stored.runs,
    ...runs.map((r) => ({ ...r, hasTrack: r.track.length > 0 })),
  ]);
  const strength = [...stored.activities, ...activities].filter((a) => a.type === 'strength');
  return {
    done: counted
      .map(({ date, distanceM, movingS }) => ({
        date,
        // A broken recording must not hold up the rest
        distanceM: Math.min(distanceM, MAX_ACTIVITY_M),
        movingS: Math.min(movingS, MAX_ACTIVITY_S),
      }))
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, MAX_DONE),
    doneStrength: [...new Set(strength.map((a) => a.date))].sort().reverse().slice(0, MAX_DONE),
  };
}

// What a takeOver operation gives, before it is applied. isAgain: it updates the plan here
export function previewTakeover(
  doc: Pick<TrainingDocument, 'chain' | 'pastPlans' | 'runs'>,
  input: TakeoverInput,
  today: IsoDate,
  waiting: readonly string[],
): TakeoverResult & { readonly isAgain: boolean } {
  const plan = doc.chain?.current.plan;
  const here = plan?.takeover?.source === input.sourceId ? plan : undefined;
  return namingOperation('takeOver', () => ({
    ...takeOver(withStoredRuns(input, doc, here, waiting), today, here && { plan: here, waiting }),
    isAgain: here !== undefined,
  }));
}

const timesOf = (a: ActivityRecord) => ({ start: Date.parse(a.start), end: Date.parse(a.end) });

// Without the activities of a takeover that another app recorded too: they share more than half of the
// shorter one's time
export function withoutTakenCopies(activities: readonly ActivityRecord[]): ActivityRecord[] {
  if (!activities.some(isFromTakeover)) return [...activities];
  const others = activities.filter((a) => !isFromTakeover(a)).map(timesOf);
  const isCopy = (a: ActivityRecord): boolean => {
    const { start, end } = timesOf(a);
    return others.some((o) => {
      const shared = Math.min(end, o.end) - Math.max(start, o.start);
      return shared > 0 && shared > Math.min(end - start, o.end - o.start) / 2;
    });
  };
  return activities.filter((a) => !isFromTakeover(a) || !isCopy(a));
}
