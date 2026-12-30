import { InvalidRequestError } from './errors.js';
import { countsForPaceCheck, plannedKph, plannedSteps, stepPace } from './log.js';
import {
  LEAST_REP_RUN,
  MAX_ACTIVITY_M,
  MAX_ACTIVITY_S,
  MAX_RECORDED_STEPS,
  MAX_RUN_ID_LENGTH,
  RECORDED_GOAL_TOLERANCE,
  TREADMILL_GOAL_TOLERANCE,
} from './tables.js';
import type {
  RecordedRun,
  RecordedStep,
  RecordingMatch,
  RunSession,
  Step,
  TreadmillResult,
  TreadmillSpeeds,
} from './types.js';
import { kphPer, REP_KPH_RANGE } from './units.js';
import { array, bool, distanceUnit, num, object } from './validate.js';

export function checkedSteps(v: unknown, path: string): readonly RecordedStep[] {
  return array(v, path, MAX_RECORDED_STEPS).map((x, i) => {
    const p = `${path}[${i}]`;
    const step = object(x, p, ['durationS', 'distanceM']);
    return {
      durationS: num(step.durationS, `${p}.durationS`, 0, Infinity, true),
      distanceM: num(step.distanceM, `${p}.distanceM`, 0, Infinity),
    };
  });
}

function checkedRecording(v: unknown): readonly RecordedStep[] {
  return checkedSteps(object(v, 'recording', ['steps']).steps, 'recording.steps');
}

function missesGoal(planned: Step, recorded: RecordedStep): boolean {
  const { goal } = planned;
  if (goal.type === 'open') return false;
  const [target, actual] =
    goal.type === 'time' ? [goal.seconds, recorded.durationS] : [goal.metres, recorded.distanceM];
  return Math.abs(actual - target) > target * RECORDED_GOAL_TOLERANCE;
}

export function matchRecording(session: RunSession, recording: RecordedRun): RecordingMatch {
  const recorded = checkedRecording(recording);
  if (!countsForPaceCheck(session)) return { mismatch: 'noPacedReps' };
  const planned = plannedSteps(session);
  if (planned.length !== recorded.length) return { mismatch: 'stepCount' };
  const paced = planned.flatMap((step, i) => {
    const actual = recorded[i] as RecordedStep;
    return stepPace(step) ? [{ step, actual }] : [];
  });
  if (paced.some(({ step, actual }) => missesGoal(step, actual))) return { mismatch: 'stepGoal' };
  const repKph = paced.map(
    ({ actual }) => Math.round((actual.distanceM / actual.durationS) * 36) / 10,
  );
  if (repKph.some((x) => x < REP_KPH_RANGE.min || x > REP_KPH_RANGE.max)) {
    return { mismatch: 'speed' };
  }
  return { repKph };
}

// From the metadata of a workout, so nothing about it is certain. Fields of a later version are left out
export function checkTreadmillResult(v: unknown): TreadmillResult {
  const r = object(v, 'treadmill');
  const { plannedId } = r;
  if (typeof plannedId !== 'string' || plannedId === '' || plannedId.length > MAX_RUN_ID_LENGTH) {
    throw new InvalidRequestError(
      'treadmill.plannedId',
      `must be a text of 1-${MAX_RUN_ID_LENGTH} characters`,
    );
  }
  return {
    plannedId,
    unit: distanceUnit(r.unit, 'treadmill.unit'),
    steps: array(r.steps, 'treadmill.steps', MAX_RECORDED_STEPS).map((x, i) => {
      const p = `treadmill.steps[${i}]`;
      const step = object(x, p);
      return {
        durationS: num(step.durationS, `${p}.durationS`, 0, MAX_ACTIVITY_S),
        distanceM: num(step.distanceM, `${p}.distanceM`, 0, MAX_ACTIVITY_M),
      };
    }),
    isComplete: bool(r.isComplete, 'treadmill.isComplete'),
  };
}

// How much of its goal a step covers; 1 for a step the runner ends
function partRun({ goal }: Step, step: RecordedStep): number {
  if (goal.type === 'open') return 1;
  return goal.type === 'time' ? step.durationS / goal.seconds : step.distanceM / goal.metres;
}

const isWhole = (part: number): boolean => part >= 1 - TREADMILL_GOAL_TOLERANCE;

// The average speed of each paced rep. undefined for a session without them, or when the steps are of
// another workout, as the session can change after it went to the watch
export function treadmillSpeeds(
  session: RunSession,
  { unit, steps, isComplete }: TreadmillResult,
): TreadmillSpeeds | undefined {
  if (!countsForPaceCheck(session)) return undefined;
  const planned = plannedSteps(session);
  if (isComplete ? steps.length !== planned.length : steps.length > planned.length) {
    return undefined;
  }
  const parts = steps.map((step, i) => partRun(planned[i] as Step, step));
  if (parts.some((part) => part > 1 + TREADMILL_GOAL_TOLERANCE)) return undefined;

  const hasEnded = (i: number): boolean =>
    isComplete || i < steps.length - 1 || isWhole(parts[i] as number);
  const reps = planned.flatMap((step, i) => {
    const pace = stepPace(step);
    return pace ? [{ i, pace }] : [];
  });
  // A step ends early only when the runner says so. Most reps too short are reps of another workout.
  // One skipped in a pause has no time, and says nothing
  const ended = reps.filter(({ i }) => (steps[i]?.durationS ?? 0) > 0 && hasEnded(i));
  const whole = ended.filter(({ i }) => isWhole(parts[i] as number));
  if (ended.length > 1 && whole.length * 2 < ended.length) return undefined;

  const perKph = kphPer(unit);
  const runKph = reps.map(({ i }) => {
    const step = steps[i];
    if (!step || !hasEnded(i) || (parts[i] as number) < LEAST_REP_RUN || step.durationS === 0) {
      return undefined;
    }
    const kph = (step.distanceM / step.durationS) * 3.6;
    const rounded = (Math.round((kph / perKph) * 10) / 10) * perKph;
    return rounded < REP_KPH_RANGE.min || rounded > REP_KPH_RANGE.max ? undefined : rounded;
  });
  return {
    repKph: reps.map(({ pace }, rep) => runKph[rep] ?? plannedKph(pace, unit)),
    ...(unit === 'mi' && { repUnit: unit }),
    isComplete: runKph.every((kph) => kph !== undefined),
  };
}
