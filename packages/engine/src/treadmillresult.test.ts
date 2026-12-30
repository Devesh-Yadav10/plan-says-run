import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkRunRecord, checkRunSummary, summarize } from './activity.js';
import { addDays } from './dates.js';
import { InvalidRequestError } from './errors.js';
import { benchmarkRequest } from './fixtures/requests.js';
import { generatePlan } from './generate.js';
import {
  countsForPaceCheck,
  logFor,
  logSession,
  pacedReps,
  plannedSteps,
  stepPace,
} from './log.js';
import { plannedId } from './operations.js';
import { checkTreadmillResult, treadmillSpeeds } from './recording.js';
import { importTreadmill } from './runimport.js';
import { personalRecords } from './runrecords.js';
import type {
  FoundRun,
  Plan,
  RecordedStep,
  RunImport,
  RunRecord,
  RunSession,
  Step,
  TreadmillResult,
} from './types.js';
import { MILE_M } from './units.js';

const plan = generatePlan(benchmarkRequest());
const runs = plan.weeks.flatMap((w) => w.sessions).filter((s): s is RunSession => s.kind === 'run');
const paces = (s: RunSession) => pacedReps(s, 'km').length;
// Six or so reps with a distance
const intervals = runs.find(
  (s) =>
    countsForPaceCheck(s) &&
    paces(s) >= 4 &&
    pacedReps(s, 'km').every((r) => r.goal.type === 'distance'),
) as RunSession;
const other = runs.find(
  (s) => countsForPaceCheck(s) && plannedSteps(s).length !== plannedSteps(intervals).length,
) as RunSession;
const easy = runs.find((s) => !countsForPaceCheck(s)) as RunSession;
const today = '2027-12-31';
const count = paces(intervals);
const isPaced = plannedSteps(intervals).map((s) => stepPace(s) !== undefined);
// The place of rep n (from 1) in the list of steps
const placeOf = (n: number) => isPaced.flatMap((paced, i) => (paced ? [i] : []))[n - 1] as number;

// Exactly as long as planned, as the watch ends a step by itself
function ran(step: Step, kph: number): RecordedStep {
  const mps = kph / 3.6;
  const { goal } = step;
  if (goal.type === 'time') return { durationS: goal.seconds, distanceM: goal.seconds * mps };
  const distanceM = goal.type === 'distance' ? goal.metres : 1000;
  return { durationS: distanceM / mps, distanceM };
}

// kphOf: the speed of rep n, from 1
function resultOf(
  session: RunSession,
  kphOf: (n: number) => number,
  over: Partial<TreadmillResult> = {},
): TreadmillResult {
  let n = 0;
  return {
    plannedId: plannedId(session),
    unit: 'km',
    steps: plannedSteps(session).map((step) => ran(step, stepPace(step) ? kphOf(++n) : 5)),
    isComplete: true,
    ...over,
  };
}
const slower = (n: number) => (n === 1 ? 12.1 : 11.8);
const speedsOf = (session: RunSession): number[] =>
  pacedReps(session, 'km').map((_, i) => slower(i + 1));

const withStep = (result: TreadmillResult, at: number, step: RecordedStep): TreadmillResult => ({
  ...result,
  steps: result.steps.map((s, i) => (i === at ? step : s)),
});
// Ended in step `at`, which has run for `part` of it
function endedIn(result: TreadmillResult, at: number, part: number): TreadmillResult {
  const { durationS, distanceM } = result.steps[at] as RecordedStep;
  return {
    ...result,
    steps: [
      ...result.steps.slice(0, at),
      { durationS: durationS * part, distanceM: distanceM * part },
    ],
    isComplete: false,
  };
}
const planned = pacedReps(intervals, 'km').map((r) => r.plannedKph);

describe('treadmillSpeeds', () => {
  it('gives the average of each rep, to 0.1 km/h', () => {
    const result = resultOf(intervals, slower);
    const at = placeOf(1);
    // 12.1, with a third of the time at 11.5
    const { durationS, distanceM } = result.steps[at] as RecordedStep;
    const mixed = { durationS: durationS * 1.0168, distanceM };
    expect(treadmillSpeeds(intervals, result)).toEqual({
      repKph: speedsOf(intervals),
      isComplete: true,
    });
    expect(treadmillSpeeds(intervals, withStep(result, at, mixed))?.repKph[0]).toBe(11.9);
  });

  it('gives them on the mph grid when the runner runs in miles', () => {
    const mph = 7.4;
    const kph = mph * (MILE_M / 1000);
    const speeds = treadmillSpeeds(
      intervals,
      resultOf(intervals, () => kph, { unit: 'mi' }),
    );
    expect(speeds).toEqual({ repKph: planned.map(() => kph), repUnit: 'mi', isComplete: true });
  });

  it('starts from the planned speed for a rep that was stopped or not reached', () => {
    const stopped = endedIn(resultOf(intervals, slower), placeOf(3), 0.9);
    expect(treadmillSpeeds(intervals, stopped)).toEqual({
      repKph: [12.1, 11.8, ...planned.slice(2)],
      isComplete: false,
    });
  });

  it('has every speed when the run ended after the last rep', () => {
    const stopped = endedIn(resultOf(intervals, slower), placeOf(count) + 1, 0.2);
    expect(treadmillSpeeds(intervals, stopped)).toEqual({
      repKph: speedsOf(intervals),
      isComplete: true,
    });
    const atItsEnd = endedIn(resultOf(intervals, slower), placeOf(count), 1);
    expect(treadmillSpeeds(intervals, atItsEnd)?.isComplete).toBe(true);
  });

  it('takes a rep ended a little early, and not one that was skipped', () => {
    const result = resultOf(intervals, slower);
    const cut = (part: number) => {
      const { durationS, distanceM } = result.steps[placeOf(2)] as RecordedStep;
      const step = { durationS: durationS * part, distanceM: distanceM * part };
      return treadmillSpeeds(intervals, withStep(result, placeOf(2), step));
    };
    expect(cut(0.8)).toEqual({ repKph: speedsOf(intervals), isComplete: true });
    for (const part of [0.2, 0]) {
      expect(cut(part)).toEqual({
        repKph: [12.1, planned[1], ...speedsOf(intervals).slice(2)],
        isComplete: false,
      });
    }
  });

  it('keeps the speed of a finished rep when all the others were skipped', () => {
    const { steps, ...result } = resultOf(intervals, slower);
    const skipped = steps.map((step, i) =>
      i > placeOf(1) ? { durationS: 0, distanceM: 0 } : step,
    );
    expect(treadmillSpeeds(intervals, { ...result, steps: skipped })).toEqual({
      repKph: [12.1, ...planned.slice(1)],
      isComplete: false,
    });
  });

  it('counts a rep given in time by how long it was run', () => {
    const timed: RunSession = {
      ...intervals,
      blocks: intervals.blocks.map((b) => ({
        ...b,
        steps: b.steps.map((s) =>
          stepPace(s) ? { ...s, goal: { type: 'time', seconds: 180 } } : s,
        ),
      })),
    };
    const result = resultOf(timed, slower);
    const cut = (part: number) => {
      const { durationS, distanceM } = result.steps[placeOf(2)] as RecordedStep;
      const step = { durationS: durationS * part, distanceM: distanceM * part };
      return treadmillSpeeds(timed, withStep(result, placeOf(2), step));
    };
    expect(cut(0.8)).toEqual({ repKph: speedsOf(timed), isComplete: true });
    expect(cut(0.1)).toMatchObject({ isComplete: false });
  });

  it('starts from the planned speed when the only rep was cut short', () => {
    const single = runs.find((s) => countsForPaceCheck(s) && paces(s) === 1) as RunSession;
    const at = plannedSteps(single).findIndex((s) => stepPace(s));
    const result = resultOf(single, slower);
    const { durationS, distanceM } = result.steps[at] as RecordedStep;
    const step = { durationS: durationS * 0.2, distanceM: distanceM * 0.2 };
    expect(treadmillSpeeds(single, withStep(result, at, step))).toEqual({
      repKph: pacedReps(single, 'km').map((r) => r.plannedKph),
      isComplete: false,
    });
  });

  it('starts from the planned speed for a rep slower than a log takes', () => {
    const speeds = treadmillSpeeds(
      intervals,
      resultOf(intervals, (n) => (n === 1 ? 2 : 12)),
    );
    expect(speeds).toMatchObject({ isComplete: false });
    expect(speeds?.repKph[0]).toBe(planned[0]);
  });

  it('gives nothing for the steps of another session', () => {
    expect(treadmillSpeeds(other, resultOf(intervals, slower))).toBeUndefined();
    expect(treadmillSpeeds(easy, resultOf(intervals, slower))).toBeUndefined();
    // Complete, but with a step too few
    const { steps } = resultOf(intervals, slower);
    const short = resultOf(intervals, slower, { steps: steps.slice(0, -1) });
    expect(treadmillSpeeds(intervals, short)).toBeUndefined();
  });

  it('gives nothing when the reps are longer or shorter now', () => {
    const scaled = (part: number): RunSession => ({
      ...intervals,
      blocks: intervals.blocks.map((b) => ({
        ...b,
        steps: b.steps.map((s) =>
          stepPace(s) && s.goal.type === 'distance'
            ? { ...s, goal: { type: 'distance', metres: s.goal.metres * part } }
            : s,
        ),
      })),
    });
    expect(treadmillSpeeds(scaled(0.8), resultOf(intervals, slower))).toBeUndefined();
    expect(treadmillSpeeds(scaled(1.25), resultOf(intervals, slower))).toBeUndefined();
  });

  it('gives no speeds when the run ended before its first step', () => {
    const none = resultOf(intervals, slower, { steps: [], isComplete: false });
    expect(treadmillSpeeds(intervals, none)).toEqual({ repKph: planned, isComplete: false });
  });
});

describe('importTreadmill', () => {
  const run = (over: Partial<FoundRun> = {}) => ({
    runId: 'W1',
    date: intervals.date,
    ...over,
  });
  const logged = (result: RunImport) => {
    if (result.kind !== 'logged') throw new Error(`not logged: ${result.kind}`);
    return logFor(result.plan, result.sessionId);
  };

  it('logs an easy run as done, also one that was ended early', () => {
    const result = resultOf(easy, () => 9);
    const found = run({ date: easy.date });
    const entry = {
      sessionId: easy.id,
      date: easy.date,
      status: 'done',
      where: 'treadmill',
      runId: 'W1',
    };
    expect(logged(importTreadmill(plan, result, found, today))).toEqual(entry);
    const early = endedIn(result, 0, 0.5);
    expect(logged(importTreadmill(plan, early, found, today))).toEqual(entry);
  });

  it('logs intervals with the speeds they were run at and the effort', () => {
    const result = importTreadmill(plan, resultOf(intervals, slower), run({ effort: 7 }), today);
    expect(logged(result)).toEqual({
      sessionId: intervals.id,
      date: intervals.date,
      status: 'done',
      where: 'treadmill',
      runId: 'W1',
      effort: 7,
      repKph: speedsOf(intervals),
    });
  });

  it('logs speeds in mph as such', () => {
    const kph = 7.4 * (MILE_M / 1000);
    const inMiles = resultOf(intervals, () => kph, { unit: 'mi' });
    expect(logged(importTreadmill(plan, inMiles, run({ effort: 7 }), today))).toMatchObject({
      repKph: planned.map(() => kph),
      repUnit: 'mi',
    });
  });

  it('waits for the effort with the speeds it has', () => {
    expect(importTreadmill(plan, resultOf(intervals, slower), run(), today)).toEqual({
      kind: 'treadmill',
      sessionId: intervals.id,
      date: intervals.date,
      speeds: { repKph: speedsOf(intervals), isComplete: true },
    });
  });

  it('waits, also with an effort, when a rep was not run', () => {
    const stopped = endedIn(resultOf(intervals, slower), placeOf(4), 0.5);
    expect(importTreadmill(plan, stopped, run({ effort: 7 }), today)).toMatchObject({
      kind: 'treadmill',
      speeds: { isComplete: false },
    });
  });

  it('waits without speeds when the session became another workout', () => {
    const result = { ...resultOf(other, slower), plannedId: plannedId(intervals) };
    const imported = importTreadmill(plan, result, run({ effort: 7 }), today);
    expect(imported).toMatchObject({ kind: 'treadmill', sessionId: intervals.id });
    expect(imported).not.toHaveProperty('speeds');
  });

  it('logs by what was run when the paces of the session changed since', () => {
    const weeks = plan.weeks.map((w) => ({
      ...w,
      sessions: w.sessions.map((s) =>
        s.id !== intervals.id || s.kind !== 'run'
          ? s
          : {
              ...s,
              blocks: s.blocks.map((b) => ({
                ...b,
                steps: b.steps.map((step): Step => {
                  const pace = stepPace(step);
                  if (step.kind !== 'run' || !pace) return step;
                  const faster = { fast: pace.fast - 20, slow: pace.slow - 20 };
                  return { ...step, target: { ...step.target, pace: faster } };
                }),
              })),
            },
      ),
    }));
    const changed: Plan = { ...plan, weeks };
    const result = importTreadmill(changed, resultOf(intervals, slower), run({ effort: 7 }), today);
    expect(logged(result)?.repKph).toEqual(speedsOf(intervals));
  });

  it('moves the session to the day it was run', () => {
    const day = addDays(intervals.date, 1);
    const moved = importTreadmill(
      plan,
      resultOf(intervals, slower),
      run({ effort: 7, date: day }),
      today,
    );
    if (moved.kind !== 'logged') throw new Error('not logged');
    expect(moved.movedFrom).toEqual({ sessionId: intervals.id, date: intervals.date });
    expect(logged(moved)).toMatchObject({ date: day, repKph: speedsOf(intervals) });
  });

  it('skips a session that is gone or logged already', () => {
    const result = resultOf(intervals, slower);
    const gone = { ...result, plannedId: '2020-01-01-run-0' };
    expect(importTreadmill(plan, gone, run(), today)).toEqual({ kind: 'skipped', reason: 'gone' });
    const entry = {
      sessionId: intervals.id,
      date: intervals.date,
      status: 'skipped' as const,
      skipReason: 'ill' as const,
    };
    expect(importTreadmill(logSession(plan, entry, today), result, run(), today)).toEqual({
      kind: 'skipped',
      reason: 'alreadyLogged',
    });
  });
});

describe('checkTreadmillResult', () => {
  // Written by the watch app's own code
  const link = JSON.parse(
    readFileSync(new URL('../../treadmill-run/fixtures/link.json', import.meta.url), 'utf8'),
  ) as Record<string, unknown>;

  it('takes the link of a run, and leaves out what it does not know', () => {
    const { plannedId, unit, steps, isComplete } = link;
    expect(checkTreadmillResult(link)).toEqual({ plannedId, unit, steps, isComplete });
  });

  it('takes a step that was skipped in a pause', () => {
    const steps = [{ durationS: 0, distanceM: 0 }];
    expect(checkTreadmillResult({ ...link, steps }).steps).toEqual(steps);
  });

  const step = { durationS: 60, distanceM: 200 };
  it.each([
    ['no object', 'x'],
    ['no planned run', { ...link, plannedId: '' }],
    ['a long planned run', { ...link, plannedId: 'x'.repeat(101) }],
    ['another unit', { ...link, unit: 'm' }],
    ['no word on its end', { ...link, isComplete: 1 }],
    ['no steps', { ...link, steps: undefined }],
    ['too many steps', { ...link, steps: Array.from({ length: 201 }, () => step) }],
    ['a negative time', { ...link, steps: [{ ...step, durationS: -1 }] }],
    ['a step of days', { ...link, steps: [{ ...step, durationS: 86_401 }] }],
    ['a distance out of reach', { ...link, steps: [{ ...step, distanceM: 1_000_001 }] }],
    ['a distance that is no number', { ...link, steps: [{ ...step, distanceM: NaN }] }],
  ])('refuses %s', (_, value) => {
    expect(() => checkTreadmillResult(value)).toThrow(InvalidRequestError);
  });
});

describe('a run whose distance comes from the speed set', () => {
  const record: RunRecord = {
    id: 'W1',
    source: { bundleId: 'run.plansays.watch', app: 'Plan Says Run' },
    start: '2026-12-15T17:00:00.000Z',
    end: '2026-12-15T17:30:00.000Z',
    date: '2026-12-15',
    location: 'indoor',
    distanceM: 5000,
    movingS: 1500,
    elapsedS: 1800,
    distanceFrom: 'speed',
    track: [],
  };

  it('keeps that in its record and its summary', () => {
    expect(checkRunRecord(record)).toEqual(record);
    const summary = summarize(record);
    expect(summary.distanceFrom).toBe('speed');
    expect(checkRunSummary(summary)).toEqual(summary);
  });

  it('is indoors, and says nothing else about its distance', () => {
    expect(() => checkRunRecord({ ...record, location: 'outdoor' })).toThrow(InvalidRequestError);
    expect(() => checkRunRecord({ ...record, distanceFrom: 'wrist' })).toThrow(InvalidRequestError);
  });

  it('is never a record over a distance', () => {
    const { distances } = personalRecords([summarize(record)]);
    expect(distances.every((d) => d.best === undefined)).toBe(true);
  });
});
