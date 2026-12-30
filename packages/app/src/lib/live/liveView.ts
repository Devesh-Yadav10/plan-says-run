import type { LiveMessage, LivePress } from '@plansays/capacitor-watch';
import { MILE_M, metresPer } from '@plansays/engine';
import type { DistanceUnit, ShapeBar, TreadmillStep } from '@plansays/engine';
import { OPEN_STEP_S, WALK_KPH, workoutBar } from './workoutBar';
import type { WorkoutBar } from './workoutBar';

// Without a message for this long the watch counts as lost
export const LOST_AFTER_MS = 3000;
const WARNING_S = 10;
const TINY = 1e-6; // rounding of sums, not distance

// id: once the phone has sent it
export interface Press {
  readonly key: number;
  readonly kind: LivePress;
  readonly id?: string;
}

export interface LiveSpeed {
  readonly kph: number;
  readonly isLimit: boolean;
}

// Rounded as on the watch. inMetres: "420 m", not in km or miles
export type LiveLeft =
  | { readonly kind: 'left' | 'more'; readonly metres: number; readonly inMetres: boolean }
  | { readonly kind: 'left' | 'soFar'; readonly seconds: number };

export interface LiveView {
  readonly phase: LiveMessage['state']['phase'];
  readonly isLost: boolean;
  readonly unit: DistanceUnit;
  readonly step: TreadmillStep;
  readonly speed: LiveSpeed;
  // The planned speed, once the runner has set another one
  readonly backTo: number | undefined;
  readonly left: LiveLeft;
  // Of the step, 0 to 1. Absent without an end
  readonly progress: number | undefined;
  readonly workout: WorkoutBar;
  readonly next: { readonly step: TreadmillStep; readonly speed: LiveSpeed } | undefined;
  // The seconds until the next step, in the last ten
  readonly soonS: number | undefined;
  readonly metres: number;
  readonly movingS: number;
  readonly heartRate: number | undefined;
  readonly pause: 'pause' | 'resume';
  readonly canSkip: boolean;
  // What was pressed and has no answer yet
  readonly waiting: readonly LivePress[];
  readonly bars: readonly ShapeBar[];
}

const roundedTo = (metres: number, size: number, round: 'up' | 'down') =>
  Math.max(0, round === 'up' ? Math.ceil(metres / size - TINY) : Math.floor(metres / size + TINY)) *
  size;

// Swift and TypeScript put a speed in mph on its grid a hair apart
const isSameSpeed = (a: number, b: number) => Math.abs(a - b) < 0.01;

const hundredth = (unit: DistanceUnit) => metresPer(unit) / 100;

// Under a kilometre in tens of metres, and the last hundred in metres. A track rep stays in metres in miles
function distanceLeft(metres: number, unit: DistanceUnit, isTrack: boolean): LiveLeft {
  const short = roundedTo(metres, metres < 100 ? 1 : 10, 'up');
  const inMetres = unit === 'mi' ? isTrack : short < 1000;
  return {
    kind: 'left',
    metres: inMetres ? short : roundedTo(metres, hundredth(unit), 'up'),
    inMetres,
  };
}

function barOf({ goal, kph, effort }: TreadmillStep): ShapeBar {
  const weight =
    goal.type === 'distance'
      ? (goal.metres * 3.6) / (kph ?? WALK_KPH)
      : goal.type === 'time'
        ? goal.seconds
        : OPEN_STEP_S;
  return { weight, effort, rest: kph === undefined };
}

// What the page shows of a message that came ageMs ago. Until the watch is lost it counts on by itself, but
// never into the next step: only the watch goes on
export function liveView(
  { state, steps, unit, heartRate, answered }: LiveMessage,
  ageMs: number,
  pending: readonly Press[],
): LiveView {
  const step = steps[state.stepIndex];
  if (step === undefined) throw new RangeError(`No step ${state.stepIndex} in the run`);
  const { phase, kph, plannedKph } = state;
  const isLost = ageMs >= LOST_AFTER_MS;
  const isInPlan = state.planDoneAt === undefined;
  const isMoving = phase === 'running' || phase === 'extra';

  const stepLeftS =
    state.leftS ?? (state.leftMetres === undefined ? undefined : (state.leftMetres * 3.6) / kph);
  const passedS = isMoving
    ? Math.min(Math.min(ageMs, LOST_AFTER_MS) / 1000, stepLeftS ?? Infinity)
    : 0;
  const passedM = (passedS * kph) / 3.6;
  const stepMetres = state.stepMetres + passedM;
  const stepS = state.stepS + passedS;

  const left = ((): LiveLeft => {
    if (!isInPlan) {
      return {
        kind: 'more',
        metres: roundedTo(stepMetres, hundredth(unit), 'down'),
        inMetres: false,
      };
    }
    if (state.leftMetres !== undefined) {
      const isTrack =
        step.goalUnit === undefined && step.goal.type === 'distance' && step.goal.metres < MILE_M;
      return distanceLeft(state.leftMetres - passedM, unit, isTrack);
    }
    if (state.leftS !== undefined) {
      return { kind: 'left', seconds: Math.max(0, Math.ceil(state.leftS - passedS - TINY)) };
    }
    return { kind: 'soFar', seconds: Math.floor(stepS + TINY) };
  })();

  const progress = !isInPlan
    ? undefined
    : step.goal.type === 'distance'
      ? Math.min(1, stepMetres / step.goal.metres)
      : step.goal.type === 'time'
        ? Math.min(1, stepS / step.goal.seconds)
        : undefined;

  const nextStep = state.next && steps[state.next.stepIndex];
  const speedOf = (of: TreadmillStep, set: number): LiveSpeed => ({
    kph: set,
    isLimit: of.isLimit === true && of.kph !== undefined && isSameSpeed(set, of.kph),
  });
  const secondsLeft = stepLeftS === undefined ? Infinity : stepLeftS - passedS;

  return {
    phase,
    isLost,
    unit,
    step,
    speed: isInPlan ? speedOf(step, kph) : { kph, isLimit: false },
    backTo: plannedKph === undefined || isSameSpeed(plannedKph, kph) ? undefined : plannedKph,
    left,
    progress,
    workout: workoutBar(steps, isInPlan ? state.stepIndex : steps.length, progress ?? 0),
    next: state.next && nextStep && { step: nextStep, speed: speedOf(nextStep, state.next.kph) },
    soonS:
      phase === 'running' && !isLost && state.next && secondsLeft <= WARNING_S + TINY
        ? Math.max(1, Math.ceil(secondsLeft - TINY))
        : undefined,
    metres: roundedTo(state.metres + passedM, hundredth(unit), 'down'),
    movingS: Math.floor(state.movingS + passedS + TINY),
    heartRate: heartRate === undefined ? undefined : Math.round(heartRate),
    pause: phase === 'paused' ? 'resume' : 'pause',
    canSkip: state.next !== undefined,
    waiting: isLost
      ? []
      : pending
          .filter(({ id }) => id === undefined || !answered.includes(id))
          .map(({ kind }) => kind),
    bars: steps.map(barOf),
  };
}
