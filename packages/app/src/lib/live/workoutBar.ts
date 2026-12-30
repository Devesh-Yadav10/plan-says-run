import type { TreadmillStep } from '@plansays/engine';

// How long a step without an end counts in a picture of the workout
export const OPEN_STEP_S = 300;
export const WALK_KPH = 5;
// Of the whole bar: the shortest rest at least, and all rests together at most
const MIN_REST = 0.045;
const MAX_RESTS = 0.35;

// done: 0 to 1
export interface WorkoutStep {
  readonly width: number;
  readonly isWalk: boolean;
  readonly done: number;
}

export interface WorkoutBar {
  readonly steps: readonly WorkoutStep[];
  readonly done: number;
}

const metresIn = (seconds: number, kph: number) => (seconds * kph) / 3.6;
const sum = (numbers: readonly number[]) => numbers.reduce((total, n) => total + n, 0);

// The metres that a second of rest is drawn with, beside so many metres of the other steps
function restScale(rests: readonly number[], otherMetres: number): number {
  const all = sum(rests);
  const spare = Math.min(...rests) - MIN_REST * all;
  const wideEnough = spare > 0 ? (MIN_REST * otherMetres) / spare : Infinity;
  const widest = (MAX_RESTS * otherMetres) / ((1 - MAX_RESTS) * all);
  return Math.min(widest, Math.max(metresIn(1, WALK_KPH), wideEnough));
}

// How wide each step stands in the bar, beside the others: in seconds when every step has a time, else in
// metres. There all walks with a time share one scale, so that a short rest can still be seen and one of 120
// seconds is twice as wide as one of 60
export function workoutWidths(steps: readonly TreadmillStep[]): number[] {
  const times = steps.flatMap(({ goal }) => (goal.type === 'time' ? [goal.seconds] : []));
  if (times.length === steps.length) return times;

  const parts = steps.map(({ goal, kph }) => {
    switch (goal.type) {
      case 'distance':
        return { metres: goal.metres };
      case 'time':
        // The planned speed, so that another one doesn't move the bar
        return kph === undefined ? { rest: goal.seconds } : { metres: metresIn(goal.seconds, kph) };
      case 'open':
        return { metres: metresIn(OPEN_STEP_S, kph ?? WALK_KPH) };
    }
  });
  const scale = restScale(
    parts.flatMap(({ rest }) => rest ?? []),
    sum(parts.map(({ metres }) => metres ?? 0)),
  );
  return parts.map(({ rest, metres }) => (rest === undefined ? metres : rest * scale));
}

// before: how many steps are over, run or skipped. progress: of the one after them, 0 to 1
export function workoutBar(
  steps: readonly TreadmillStep[],
  before: number,
  progress: number,
): WorkoutBar {
  const widths = workoutWidths(steps);
  const parts = steps.map(({ kph }, i) => ({
    width: widths[i] ?? 0,
    isWalk: kph === undefined,
    done: i < before ? 1 : i === before ? progress : 0,
  }));
  return {
    steps: parts,
    done: sum(parts.map(({ width, done }) => width * done)) / sum(widths),
  };
}
