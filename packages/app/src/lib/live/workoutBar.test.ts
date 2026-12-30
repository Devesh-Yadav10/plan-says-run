import type { TreadmillStep } from '@plansays/engine';
import { RECORDED } from '../../test/liveRun';
import { workoutWidths } from './workoutBar';

const seconds = (s: number) => ({ type: 'time', seconds: s }) as const;
const metres = (m: number) => ({ type: 'distance', metres: m }) as const;
const run = (goal: TreadmillStep['goal'], kph = 10): TreadmillStep => ({
  step: 'run',
  goal,
  kph,
  effort: 4,
});
const walk = (goal: TreadmillStep['goal']): TreadmillStep => ({ step: 'walk', goal, effort: 1 });
const times = (count: number, ...steps: TreadmillStep[]) =>
  Array.from({ length: count }, () => steps).flat();

const sum = (widths: readonly number[]) => widths.reduce((all, width) => all + width, 0);
// The widths of the steps that match, as shares of the whole bar
const sharesOf = (steps: readonly TreadmillStep[], matches: (step: TreadmillStep) => boolean) => {
  const widths = workoutWidths(steps);
  return steps.flatMap((step, i) => (matches(step) ? [(widths[i] ?? NaN) / sum(widths)] : []));
};
const isTimedWalk = ({ kph, goal }: TreadmillStep) => kph === undefined && goal.type === 'time';

it('goes by time when every step has a time, rests too', () => {
  const beginner = [
    walk(seconds(300)),
    ...times(2, run(seconds(60), 8), walk(seconds(90))),
    walk(seconds(240)),
  ];
  expect(workoutWidths(beginner)).toEqual([300, 60, 90, 60, 90, 240]);
});

it('makes a rest of 120 seconds exactly twice as wide as one of 60', () => {
  const steps = [
    run(metres(2000)),
    ...times(2, run(metres(400), 15), walk(seconds(60))),
    ...times(2, run(metres(1000), 13), walk(seconds(120))),
    run(metres(1000)),
  ];
  const widths = workoutWidths(steps);
  const [short = NaN, long = NaN] = [widths[2], widths[6]];
  expect(long).toBe(2 * short);
  // The shortest rest is 4.5 % of the bar, more than its 83 m
  expect(short / sum(widths)).toBeCloseTo(0.045, 10);
  expect(short).toBeGreaterThan((60 * 5) / 3.6);
  expect(widths[1]).toBe(400);
});

it('goes by distance for reps, with their walks at their real length when that is wide enough', () => {
  const widths = workoutWidths(RECORDED.steps);
  expect(widths[0]).toBe(2000);
  expect(widths[1]).toBe(800);
  // 2:00 at 5 km/h are 167 m, only 2 % of the bar
  for (const share of sharesOf(RECORDED.steps, isTimedWalk)) expect(share).toBeCloseTo(0.045, 10);
  const long = [run(metres(3000)), walk(seconds(360)), run(metres(3000))];
  expect(workoutWidths(long)[1]).toBeCloseTo(500, 10);
});

it('gives many short rests at most 35 % of the bar, still in proportion', () => {
  const steps = [
    run(metres(2000)),
    ...times(20, run(metres(200), 16), walk(seconds(30))),
    run(metres(1000)),
  ];
  const shares = sharesOf(steps, isTimedWalk);
  expect(sum(shares)).toBeCloseTo(0.35, 10);
  expect(new Set(shares.map((share) => share.toFixed(12))).size).toBe(1);
  // Also when they are longer than that in fact
  const slow = times(8, run(metres(200), 16), walk(seconds(180)));
  expect(sum(sharesOf(slow, isTimedWalk))).toBeCloseTo(0.35, 10);
});

it('takes the metres of a walk with a distance', () => {
  const steps = times(2, run(metres(400), 15), walk(metres(200)));
  expect(workoutWidths(steps)).toEqual([400, 200, 400, 200]);
});

it('takes a run with a time at its planned speed beside others with a distance', () => {
  const steps = [run(metres(2000)), run(seconds(1200), 12), run(metres(1000))];
  expect(workoutWidths(steps)).toEqual([2000, 4000, 1000]);
});

it('keeps the proportions of a workout in miles', () => {
  const steps = [run(metres(1609.344)), run(metres(804.672), 14), walk(seconds(300))];
  const [mile, half = NaN] = workoutWidths(steps);
  expect(mile).toBe(2 * half);
});

it('gives a step without an end five minutes at its speed', () => {
  const steps = [run({ type: 'open' }, 12), run(metres(5000)), walk({ type: 'open' })];
  const [first, , last] = workoutWidths(steps);
  expect(first).toBeCloseTo(1000, 10);
  expect(last).toBeCloseTo((300 * 5) / 3.6, 10);
});

it('has one width for an easy run of one step', () => {
  expect(workoutWidths([run(metres(7500))])).toEqual([7500]);
  expect(workoutWidths([run({ type: 'open' })])).toHaveLength(1);
  expect(workoutWidths([run(seconds(1800))])).toEqual([1800]);
});
