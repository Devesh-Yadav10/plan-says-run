import type {
  ActivityRecord,
  Distance,
  DistanceUnit,
  IsoDate,
  Level,
  RaceResult,
  RunRecord,
  RunSteps,
  StrengthPrefs,
  Weekday,
} from '@plansays/engine';

// What a runner brings from another app, in our own terms: nothing here or after it knows which app
// it was. A fact that is absent is asked

export type TakenKind =
  'easy' | 'long' | 'tempo' | 'intervals' | 'sharpener' | 'timeTrial' | 'race' | 'other';

export type FinishedWorkout = {
  readonly runId: string; // of the run in Takeover.runs
  readonly date: IsoDate;
  readonly kind: TakenKind;
  readonly steps?: RunSteps; // absent when the app's text wasn't understood
  readonly distanceM: number;
  readonly movingS: number;
  readonly indoor: boolean;
};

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
