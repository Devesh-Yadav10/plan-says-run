import {
  afterPlan,
  easyMessage,
  liveMessage,
  openMessage,
  RECORDED,
  walkMessage,
} from '../../test/liveRun';
import { liveView } from './liveView';

it('shows the speed to set, what is left and what comes next', () => {
  const view = liveView(RECORDED, 0, []);
  expect(view).toMatchObject({
    phase: 'running',
    isLost: false,
    unit: 'km',
    speed: { kph: 11.8, isLimit: false },
    backTo: 12.1,
    step: { step: 'run', effort: 5, rep: { n: 3, of: 6 } },
    // In tens of metres until the last hundred, as on the watch
    left: { kind: 'left', metres: 610, inMetres: true },
    next: { speed: { kph: 5, isLimit: false }, step: { step: 'walk', effort: 1 } },
    metres: 4120,
    movingS: 1500,
    heartRate: 166,
    pause: 'pause',
    canSkip: true,
    waiting: [],
  });
  expect(view.progress).toBeCloseTo(193.17 / 800, 3);
  expect(view.soonS).toBeUndefined();
});

it('names a limit until the runner changes the speed', () => {
  const easy = easyMessage();
  const view = liveView(easy, 0, []);
  expect(view.speed).toEqual({ kph: 10, isLimit: true });
  expect(view.left).toEqual({ kind: 'left', metres: 4950, inMetres: false });
  expect(view.backTo).toBeUndefined();
  expect(view.next).toBeUndefined();
  // Nothing to go on to: the only step ends by itself, or with Finish on the watch
  expect(view.canSkip).toBe(false);
  const slower = liveView({ ...easy, state: { ...easy.state, kph: 9.5 } }, 0, []);
  expect(slower.speed).toEqual({ kph: 9.5, isLimit: false });
  expect(slower.backTo).toBe(10);
});

it('knows the limit of the step that comes next', () => {
  const walk = walkMessage({ stepIndex: 12, next: { stepIndex: 13, kph: 10 } });
  expect(liveView(walk, 0, []).next?.speed).toEqual({ kph: 10, isLimit: true });
  const changed = walkMessage({ stepIndex: 12, next: { stepIndex: 13, kph: 9 } });
  expect(liveView(changed, 0, []).next?.speed).toEqual({ kph: 9, isLimit: false });
});

it('counts on between two messages, at most to the end of the step', () => {
  const later = liveView(walkMessage(), 1500, []);
  expect(later.left).toEqual({ kind: 'left', seconds: 83 });
  expect(later.movingS).toBe(1501);
  const metres = liveView(liveMessage({ state: { leftMetres: 50, stepMetres: 750 } }), 2000, []);
  // 2 s at 11.8 km/h are 6.6 m
  expect(metres.left).toEqual({ kind: 'left', metres: 44, inMetres: true });
  const over = liveView(walkMessage({ leftS: 1, stepS: 119, movingS: 1500 }), 2500, []);
  expect(over).toMatchObject({ left: { seconds: 0 }, movingS: 1501, soonS: 1, progress: 1 });
});

it('counts down the last ten seconds before another step', () => {
  expect(liveView(walkMessage({ leftS: 10.5, stepS: 109.5 }), 0, []).soonS).toBeUndefined();
  expect(liveView(walkMessage({ leftS: 10.5, stepS: 109.5 }), 500, []).soonS).toBe(10);
  // 26 m at 11.8 km/h
  expect(liveView(liveMessage({ state: { leftMetres: 26 } }), 0, []).soonS).toBe(8);
  const last = easyMessage();
  expect(
    liveView({ ...last, state: { ...last.state, leftMetres: 10 } }, 0, []).soonS,
  ).toBeUndefined();
});

it('stands still in a pause', () => {
  const view = liveView(liveMessage({ state: { phase: 'paused', leftMetres: 10 } }), 2000, []);
  expect(view).toMatchObject({
    phase: 'paused',
    left: { metres: 10 },
    movingS: 1500,
    pause: 'resume',
    canSkip: true,
  });
  expect(view.soonS).toBeUndefined();
});

it('says how long an open step has lasted, without a bar', () => {
  const steps = RECORDED.steps.map((step, i) =>
    i === 6 ? { ...step, goal: { type: 'open' as const } } : step,
  );
  const { leftS, ...state } = walkMessage().state;
  expect(leftS).toBe(84);
  const view = liveView({ ...RECORDED, steps, state }, 1000, []);
  expect(view.left).toEqual({ kind: 'soFar', seconds: 37 });
  expect(view.progress).toBeUndefined();
  expect(view.canSkip).toBe(true);
});

it('stands still when the plan is done, and shows the whole run', () => {
  const view = liveView(afterPlan('planDone'), 2500, []);
  expect(view).toMatchObject({ phase: 'planDone', metres: 8620, movingS: 3130 });
  expect(view.bars).toHaveLength(14);
  // 800 m at 12.1 km/h against a walk of 2:00
  expect(view.bars[1]).toEqual({ weight: (800 * 3.6) / 12.1, effort: 5, rest: false });
  expect(view.bars[2]).toEqual({ weight: 120, effort: 1, rest: true });
});

it('counts what is run after the plan', () => {
  const view = liveView(afterPlan('extra', { stepMetres: 400, stepS: 144 }), 0, []);
  expect(view).toMatchObject({
    phase: 'extra',
    left: { kind: 'more', metres: 400 },
    canSkip: false,
    pause: 'pause',
  });
  expect(view.speed.isLimit).toBe(false);
  expect(view.progress).toBeUndefined();
  const paused = liveView(afterPlan('paused', { stepMetres: 400 }), 0, []);
  expect(paused).toMatchObject({ phase: 'paused', left: { kind: 'more' }, pause: 'resume' });
});

it('loses the watch after 3 s: the numbers stand still and no button works', () => {
  expect(liveView(RECORDED, 2999, []).isLost).toBe(false);
  const lost = liveView(liveMessage({ state: { leftMetres: 30 } }), 3000, []);
  expect(lost.isLost).toBe(true);
  // A countdown would stand still too
  expect(lost.soonS).toBeUndefined();
  expect(liveView(RECORDED, 60_000, [])).toEqual(liveView(RECORDED, 3000, []));
  expect(liveView(RECORDED, 60_000, [{ key: 1, kind: 'faster' }]).waiting).toEqual([]);
});

it('waits for each press until the watch has answered it', () => {
  const presses = [
    { key: 1, kind: 'faster', id: 'A' },
    { key: 2, kind: 'faster', id: 'B' },
    { key: 3, kind: 'pause' },
  ] as const;
  expect(liveView(liveMessage({ answered: ['A'] }), 0, presses).waiting).toEqual([
    'faster',
    'pause',
  ]);
  expect(liveView(liveMessage({ answered: ['A', 'B'] }), 0, presses).waiting).toEqual(['pause']);
});

it('keeps the metres of a short rep in miles, and hundredths of a mile for the rest', () => {
  const rep = liveView(liveMessage({ unit: 'mi' }), 0, []);
  expect(rep.left).toEqual({ kind: 'left', metres: 610, inMetres: true });
  const easy = liveView({ ...easyMessage(), unit: 'mi' }, 0, []);
  // 3.0758 miles
  expect(easy.left).toMatchObject({ kind: 'left', inMetres: false });
  expect(easy.left && 'metres' in easy.left && easy.left.metres / 1609.344).toBeCloseTo(3.08, 6);
});

it('fills the workout up to where the runner is, also over skipped steps', () => {
  const { workout } = liveView(RECORDED, 0, []);
  expect(workout.steps).toHaveLength(14);
  expect(workout.steps.map(({ isWalk }) => isWalk).slice(0, 4)).toEqual([
    false,
    false,
    true,
    false,
  ]);
  const done = workout.steps.map((step) => step.done);
  // The watch tells no difference between a step that was run and one that was skipped
  expect(done.slice(0, 5)).toEqual([1, 1, 1, 1, 1]);
  expect(done[5]).toBeCloseTo(193.17 / 800, 3);
  expect(done.slice(6)).toEqual(Array(8).fill(0));
  const total = workout.steps.reduce((sum, { width }) => sum + width, 0);
  const passed = workout.steps.reduce((sum, { width, done: part }) => sum + width * part, 0);
  expect(workout.done).toBeCloseTo(passed / total, 10);
});

it('goes on with the workout between two messages, and stands still in a pause', () => {
  const doneAt = (ageMs: number, phase: 'running' | 'paused' = 'running') =>
    liveView(liveMessage({ state: { phase } }), ageMs, []).workout.done;
  expect(doneAt(1000)).toBeGreaterThan(doneAt(500));
  expect(doneAt(2000, 'paused')).toBe(doneAt(0, 'paused'));
});

it('keeps the widths of the workout when the speed changes', () => {
  const widths = (kph: number) =>
    liveView(liveMessage({ state: { kph } }), 1000, []).workout.steps.map(({ width }) => width);
  expect(widths(9)).toEqual(widths(12.1));
});

it('fills an open step only when it is over', () => {
  const open = openMessage();
  expect(liveView(open, 0, []).workout.steps[6]?.done).toBe(0);
  const over = { ...open, state: { ...liveMessage().state, stepIndex: 7 } };
  expect(liveView(over, 0, []).workout.steps[6]?.done).toBe(1);
});

it('has the whole workout done only after its last step', () => {
  const last = afterPlan('extra', { stepMetres: 999, stepS: 359, leftMetres: 1 });
  const { planDoneAt, ...state } = last.state;
  expect(planDoneAt).toBeDefined();
  const { workout } = liveView({ ...last, state: { ...state, phase: 'running' } }, 0, []);
  expect(workout.done).toBeLessThan(1);
  expect(workout.done).toBeGreaterThan(0.99);
  for (const phase of ['planDone', 'extra', 'paused'] as const)
    expect(liveView(afterPlan(phase), 0, []).workout.done).toBe(1);
});
