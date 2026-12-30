import { plannedKph, stepPace } from './log.js';
import { plannedId } from './operations.js';
import { estimatePaceS } from './steps.js';
import type {
  DistanceUnit,
  Effort,
  IsoDate,
  Plan,
  Profile,
  RunNameId,
  RunSession,
  Step,
  StepCode,
  StepGoal,
  WatchWorkout,
} from './types.js';
import { kphPer } from './units.js';
import { blockCode, checkSteps, inHalfMiles, runsForWatch, watchWorkout } from './watch.js';

export interface TreadmillStep {
  readonly step: StepCode; // recover becomes walk, as in watchWorkout
  readonly goal: StepGoal;
  readonly goalUnit?: 'mi'; // the distance goal is a whole number of half miles
  readonly kph?: number; // absent for walking, also in a walked warm-up or cool-down
  readonly isLimit?: true; // kph is a limit, not a target
  readonly effort: Effort;
  readonly rep?: { readonly n: number; readonly of: number }; // only in blocks repeated more than once
}

// A session as one flat list of steps, each with the speed to set
export interface TreadmillRun {
  readonly plannedId: string;
  readonly sessionId: string;
  readonly date: IsoDate;
  readonly nameId: RunNameId;
  readonly unit: DistanceUnit;
  readonly steps: readonly TreadmillStep[];
}

// A run for our own watch app, where the runner chooses between the two
export interface WatchRun {
  readonly treadmill: TreadmillRun;
  readonly outdoor: WatchWorkout;
}

function gridKph(paceS: number, unit: DistanceUnit, round: (tenths: number) => number): number {
  return (round((3600 / paceS / kphPer(unit)) * 10) / 10) * kphPer(unit);
}

// A limit already on the grid can come out a hair below it
const roundDown = (tenths: number): number => Math.floor(tenths + 1e-6);

function speed(
  step: Step,
  profile: Profile,
  unit: DistanceUnit,
): Pick<TreadmillStep, 'kph' | 'isLimit'> {
  if (step.kind !== 'run') return {};
  const pace = stepPace(step);
  if (pace) return { kph: plannedKph(pace, unit) };
  const { paceCeiling } = step.target;
  if (paceCeiling) return { kph: gridKph(paceCeiling, unit, roundDown), isLimit: true };
  return { kph: gridKph(estimatePaceS(step, profile), unit, Math.round) };
}

export function treadmillRun(
  session: RunSession,
  profile: Profile,
  unit: DistanceUnit,
): TreadmillRun {
  checkSteps(session);
  const treadmillStep = (
    step: Step,
    code: StepCode,
    rep?: TreadmillStep['rep'],
  ): TreadmillStep => ({
    step: code,
    goal: step.goal,
    ...(unit === 'mi' && inHalfMiles(step.goal) && { goalUnit: unit }),
    ...speed(step, profile, unit),
    effort: step.target.effort,
    ...(rep && { rep }),
  });
  const { warmup, blocks, cooldown } = session;
  return {
    plannedId: plannedId(session),
    sessionId: session.id,
    date: session.date,
    nameId: session.nameId,
    unit,
    steps: [
      ...(warmup ? [treadmillStep(warmup, 'warmup')] : []),
      ...blocks.flatMap(({ repeat, steps }) =>
        Array.from({ length: repeat }, (_, i) =>
          steps.map((step) =>
            treadmillStep(
              step,
              blockCode(step, 'treadmill'),
              repeat > 1 ? { n: i + 1, of: repeat } : undefined,
            ),
          ),
        ).flat(),
      ),
      ...(cooldown ? [treadmillStep(cooldown, 'cooldown')] : []),
    ],
  };
}

// The same runs as watchSchedule
export function watchRuns(plans: readonly Plan[], today: IsoDate, unit: DistanceUnit): WatchRun[] {
  return runsForWatch(plans, today).map(({ plan, run }) => ({
    treadmill: treadmillRun(run, plan.profile, unit),
    outdoor: watchWorkout(run, 'outdoor', unit),
  }));
}
