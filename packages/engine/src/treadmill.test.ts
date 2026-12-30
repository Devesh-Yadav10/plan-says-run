import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { InvalidRequestError } from './errors.js';
import { benchmarkRequest } from './fixtures/requests.js';
import { RUNNERS } from './fixtures/runners.js';
import { generatePlan } from './generate.js';
import { LIBRARY } from './library.js';
import { pacedReps, plannedSteps } from './log.js';
import { buildProfile } from './profile.js';
import { runWalkSession } from './runwalk.js';
import { buildRunSession } from './steps.js';
import { treadmillRun, watchRuns } from './treadmill.js';
import { watchWorkout } from './watch.js';
import type {
  DistanceUnit,
  Level,
  Plan,
  PlanRequest,
  Profile,
  RaceResult,
  RunSession,
  SessionLog,
  Step,
} from './types.js';
import { MILE_M, kphPer } from './units.js';

const { profile } = buildProfile(benchmarkRequest());
const effort = 2 as const;
const run = (target: Partial<Step['target']> = {}, over: Partial<Step> = {}): Step => ({
  kind: 'run',
  goal: { type: 'distance', metres: 7500 },
  target: { effort, ...target },
  ...over,
});
const session = (over: Partial<RunSession>): RunSession => ({
  kind: 'run',
  id: '2026-12-15-run-0',
  date: '2026-12-15',
  templateId: 'easy',
  nameId: 'easy',
  purpose: 'aerobic',
  quality: false,
  effort,
  why: [],
  estimatedDurationS: 2700,
  blocks: [],
  ...over,
});
const one = (step: Step): RunSession => session({ blocks: [{ repeat: 1, steps: [step] }] });

// Centred on 12.1 km/h
const band = { fast: 3600 / 12.3, slow: 3600 / 11.9 };
const rep = run({ effort: 5, pace: band }, { goal: { type: 'distance', metres: 800 } });
const rest = run({ effort: 1 }, { kind: 'recover', goal: { type: 'time', seconds: 120 } });
const intervals = session({
  warmup: run({ paceCeiling: 360 }, { goal: { type: 'distance', metres: 2000 } }),
  blocks: [{ repeat: 6, steps: [rep, rest] }],
  cooldown: run({ paceCeiling: 360 }, { goal: { type: 'distance', metres: 1000 } }),
});

const isOnGrid = (kph: number, unit: DistanceUnit): boolean => {
  const tenths = (kph / kphPer(unit)) * 10;
  return Math.abs(tenths - Math.round(tenths)) < 1e-9;
};

describe('treadmillRun', () => {
  it('starts an easy run at its limit', () => {
    expect(treadmillRun(one(run({ paceCeiling: 360 })), profile, 'km')).toStrictEqual({
      plannedId: '2026-12-15-run-0',
      sessionId: '2026-12-15-run-0',
      date: '2026-12-15',
      nameId: 'easy',
      unit: 'km',
      steps: [
        {
          step: 'run',
          goal: { type: 'distance', metres: 7500 },
          kph: 10,
          isLimit: true,
          effort: 2,
        },
      ],
    });
  });

  it.each([
    [367, 'km', 9.8],
    [364, 'km', 9.8],
    [367, 'mi', 6 * 1.609344],
  ] as const)('rounds a limit of %i s/km down in %s', (paceCeiling, unit, kph) => {
    const [step] = treadmillRun(one(run({ paceCeiling })), profile, unit).steps;
    expect(step?.kph).toBeCloseTo(kph, 9);
  });

  it('never rounds a limit down that is on the grid already', () => {
    for (const unit of ['km', 'mi'] as const) {
      for (let tenths = 30; tenths <= 250; tenths++) {
        const kph = (tenths / 10) * kphPer(unit);
        const [step] = treadmillRun(one(run({ paceCeiling: 3600 / kph })), profile, unit).steps;
        expect(step?.kph).toBeCloseTo(kph, 9);
      }
    }
  });

  it('counts the reps, with walks without a speed between them', () => {
    const { steps } = treadmillRun(intervals, profile, 'km');
    expect(steps.map((s) => s.step)).toEqual([
      'warmup',
      ...Array.from({ length: 6 }, () => ['run', 'walk']).flat(),
      'cooldown',
    ]);
    const runs = steps.filter((s) => s.step === 'run');
    expect(runs.map((s) => s.kph)).toEqual([12.1, 12.1, 12.1, 12.1, 12.1, 12.1]);
    expect(runs.map((s) => s.rep)).toEqual([1, 2, 3, 4, 5, 6].map((n) => ({ n, of: 6 })));
    expect(runs.every((s) => s.isLimit === undefined)).toBe(true);
    const walks = steps.filter((s) => s.step === 'walk');
    expect(walks.every((s) => !('kph' in s))).toBe(true);
    expect(walks.map((s) => s.rep?.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(steps[0]?.rep).toBeUndefined();
  });

  it('gives the planned speeds of the app in miles', () => {
    const { unit, steps } = treadmillRun(intervals, profile, 'mi');
    expect(unit).toBe('mi');
    expect(steps.filter((s) => s.step === 'run').map((s) => s.kph)).toEqual(
      pacedReps(intervals, 'mi').map((r) => r.plannedKph),
    );
    expect(steps.every((s) => s.kph === undefined || isOnGrid(s.kph, 'mi'))).toBe(true);
  });

  it('marks goals of whole half miles in miles only', () => {
    const mile = one(run({}, { goal: { type: 'distance', metres: 1.5 * MILE_M } }));
    expect(treadmillRun(mile, profile, 'mi').steps[0]?.goalUnit).toBe('mi');
    expect(treadmillRun(mile, profile, 'km').steps[0]?.goalUnit).toBeUndefined();
    expect(treadmillRun(one(run()), profile, 'mi').steps[0]?.goalUnit).toBeUndefined();
  });

  it('runs by effort at the pace of the time estimate, which is no limit', () => {
    const byEffort = one(run({ effort: 4 }, { goal: { type: 'time', seconds: 600 } }));
    const noPaces: Profile = { vdotEstimated: false, planBy: 'time' };
    const kphOf = (p: Profile) => treadmillRun(byEffort, p, 'km').steps[0];
    expect(kphOf(noPaces)).toMatchObject({ kph: 8.6 }); // 420 s/km is 8.57
    expect(kphOf(noPaces)).not.toHaveProperty('isLimit');
    expect(kphOf({ ...noPaces, conversionPace: 400 })?.kph).toBe(9);
  });

  it('keeps a walked warm-up and cool-down without a speed', () => {
    const s = runWalkSession({
      weekIndex: 0,
      date: '2026-12-15',
      slot: 0,
      longer: false,
      profile: { vdotEstimated: false, planBy: 'time' },
    });
    const { steps } = treadmillRun(s, { vdotEstimated: false, planBy: 'time' }, 'km');
    expect(steps.at(0)?.step).toBe('warmup');
    expect(steps.at(-1)?.step).toBe('cooldown');
    expect(steps.at(0)).not.toHaveProperty('kph');
    expect(steps.at(-1)).not.toHaveProperty('kph');
    expect(steps.filter((x) => x.step === 'run').every((x) => x.kph !== undefined)).toBe(true);
  });

  it('keeps the planned id of a moved run', () => {
    const moved = session({
      ...one(run()),
      id: '2026-12-17-run-0',
      date: '2026-12-17',
      movedFrom: '2026-12-15',
    });
    expect(treadmillRun(moved, profile, 'km')).toMatchObject({
      plannedId: '2026-12-15-run-0',
      sessionId: '2026-12-17-run-0',
      date: '2026-12-17',
    });
  });

  it('refuses a session without steps or with an impossible goal', () => {
    expect(() => treadmillRun(session({}), profile, 'km')).toThrow(InvalidRequestError);
    const zero = one(run({}, { goal: { type: 'time', seconds: 0 } }));
    expect(() => treadmillRun(zero, profile, 'km')).toThrow(InvalidRequestError);
  });
});

function expectUsable(s: RunSession, p: Profile, unit: DistanceUnit): void {
  const planned = plannedSteps(s);
  const { steps } = treadmillRun(s, p, unit);
  expect(steps.map((x) => x.goal)).toEqual(planned.map((x) => x.goal));
  steps.forEach((step, i) => {
    if (planned[i]?.kind !== 'run') {
      expect(step.kph).toBeUndefined();
      return;
    }
    expect(step.kph).toBeGreaterThanOrEqual(1);
    expect(step.kph).toBeLessThanOrEqual(25);
    expect(isOnGrid(step.kph as number, unit)).toBe(true);
  });
}

describe('treadmillRun of what the engine makes', () => {
  const results: Record<string, RaceResult> = {
    slowest: { distanceM: 5000, timeS: 2700, date: '2026-12-01' },
    average: { distanceM: 10000, timeS: 3300, date: '2026-12-01' },
    elite: { distanceM: 5000, timeS: 780, date: '2026-12-01' },
  };
  const base = benchmarkRequest();

  it.each(Object.keys(results))('has a speed for every template: %s', (name) => {
    const fitness = { ...base.fitness, results: [results[name] as RaceResult] };
    const built = buildProfile({ ...base, fitness } as PlanRequest).profile;
    // Some templates can only be planned by distance
    const p: Profile = { ...built, planBy: 'distance' };
    for (const template of LIBRARY.filter((t) => t.id !== 'run-walk')) {
      for (const unit of ['km', 'mi'] as const) {
        const s = buildRunSession({
          template,
          date: '2026-12-15',
          slot: 0,
          targetS: 3600,
          progress: 1,
          isCutback: false,
          profile: p,
          why: [],
          unit,
        });
        expectUsable(s, p, unit);
      }
    }
  });

  it.each([1, 2, 3, 4, 5] as Level[])(
    'has a speed for every run of a plan at level %i',
    (level) => {
      for (const unit of ['km', 'mi'] as const) {
        const plan = generatePlan({
          ...base,
          unit,
          runner: { ...base.runner, level },
        } as PlanRequest);
        for (const s of plan.weeks.flatMap((w) => w.sessions)) {
          if (s.kind === 'run') expectUsable(s, plan.profile, unit);
        }
      }
    },
  );

  it.each(Object.keys(RUNNERS))('has a speed for every run of the runner %s', (name) => {
    const plan = generatePlan(RUNNERS[name] as PlanRequest);
    for (const s of plan.weeks.flatMap((w) => w.sessions)) {
      if (s.kind === 'run') expectUsable(s, plan.profile, 'km');
    }
  });
});

it('makes the plan the watch reads', () => {
  const fixture = new URL('../../treadmill-run/fixtures/plan.json', import.meta.url);
  const plan: unknown = JSON.parse(readFileSync(fixture, 'utf8'));
  const session800: RunSession = {
    ...intervals,
    templateId: 'intervals-800',
    nameId: 'intervals-800',
  };
  expect({ ...treadmillRun(session800, profile, 'km'), name: 'Intervals 6 × 800 m' }).toStrictEqual(
    plan,
  );
});

describe('watchRuns', () => {
  const plan = generatePlan(benchmarkRequest());
  const today = '2026-12-15';
  const planOf = (sessions: RunSession[], log: SessionLog[] = []): Plan => ({
    ...plan,
    weeks: [{ ...(plan.weeks[0] as Plan['weeks'][number]), sessions }],
    log,
  });
  const next = { ...intervals, id: 'next', date: '2026-12-21' };

  it('has each run of the next days for the treadmill and for outdoors', () => {
    const late = { ...intervals, id: 'late', date: '2026-12-22' };
    expect(watchRuns([planOf([next, late, intervals])], today, 'mi')).toEqual(
      [intervals, next].map((s) => ({
        treadmill: treadmillRun(s, plan.profile, 'mi'),
        outdoor: watchWorkout(s, 'outdoor', 'mi'),
      })),
    );
  });

  it('leaves out runs that are logged', () => {
    const log: SessionLog[] = [{ sessionId: intervals.id, date: today, status: 'done' }];
    const runs = watchRuns([planOf([intervals, next], log)], today, 'km');
    expect(runs.map((r) => r.outdoor.sessionId)).toEqual(['next']);
  });
});
