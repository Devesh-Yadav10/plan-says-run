import {
  InvalidRequestError,
  countsForPaceCheck,
  generatePlan,
  logFor,
  logSession,
  pacedReps,
  summarize,
  watchWorkout,
} from '@plansays/engine';
import type {
  ActivityRecord,
  IsoDate,
  Plan,
  RunRecord,
  RunSession,
  SentWorkout,
  SessionLog,
  WatchWorkout,
} from '@plansays/engine';
import { applyOperation, trackToStore } from './apply.js';
import { rebuildNext, withNext } from './chain.js';
import { checkDocument } from './check.js';
import { emptyDocument, linkedRunIds } from './document.js';
import type { TrainingDocument } from './document.js';
import { fitnessAfter } from './fitness.js';
import { makeOperation } from './operation.js';
import type { Operation, OperationBody } from './operation.js';
import { newChainState } from './plan.js';
import type { ChainState } from './plan.js';
import { fixturePlans, raceChain } from './plans.test-helpers.js';
import type { FoundRun, ImportInput, ImportOutcome } from './runImport.js';

const plan = fixturePlans.benchmark;
const runs = plan.weeks.flatMap((w) => w.sessions).filter((s): s is RunSession => s.kind === 'run');
const counted = runs.filter(countsForPaceCheck);
const [first, second, third] = counted as [RunSession, RunSession, RunSession];

const addDays = (d: IsoDate, n: number): IsoDate => {
  const date = new Date(`${d}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
};
const weekdayOf = (d: IsoDate) => new Date(`${d}T00:00:00Z`).getUTCDay();

const TODAY = addDays(third.date, 1);
const AT = `${TODAY}T18:00:00.000Z`;
// An easy run that is not the first day of its week, so it can move a day early
const midweek = runs.find(
  (s) => !countsForPaceCheck(s) && s.date < TODAY && weekdayOf(s.date) !== 1,
) as RunSession;

const docOf = (current: Plan, next?: Plan): TrainingDocument => {
  const chain = newChainState(current, 'p1');
  return {
    ...emptyDocument,
    chain: next ? { ...chain, next: { plan: next, lined: false, id: 'p2' } } : chain,
    unit: 'km',
  };
};
const chainOf = (doc: TrainingDocument): ChainState => {
  if (doc.chain === undefined) throw new Error('expected a plan');
  return doc.chain;
};

// Steps as the watch records them: paced reps at the planned speed, everything else at 6 km/h
function recorded(session: RunSession, workout: WatchWorkout) {
  const reps = pacedReps(session, 'km');
  let rep = 0;
  const steps = [
    ...(workout.warmup ? [workout.warmup] : []),
    ...workout.blocks.flatMap((b) => Array.from({ length: b.repeat }, () => b.steps).flat()),
    ...(workout.cooldown ? [workout.cooldown] : []),
  ];
  return steps.map((step) => {
    const mps = (step.speedAlert ? (reps[rep++]?.plannedKph ?? 0) : 6) / 3.6;
    if (step.goal.type === 'time') {
      return { durationS: step.goal.seconds, distanceM: mps * step.goal.seconds };
    }
    if (step.goal.type === 'distance') {
      return { durationS: step.goal.metres / mps, distanceM: step.goal.metres };
    }
    return { durationS: 300, distanceM: mps * 300 };
  });
}

type Found = {
  session: RunSession;
  workoutId: string;
  date?: IsoDate;
  workout?: WatchWorkout;
  native?: Partial<FoundRun>;
};

// The input the phone gathers for runs sent from `session` and found on `date`
function input(found: readonly Found[], over: Partial<ImportInput> = {}): ImportInput {
  const sent: Record<string, { plannedId: string; workout: WatchWorkout }> = {};
  const list = found.map(({ session, workoutId, date = session.date, workout, native }) => {
    const sentWorkout = workout ?? watchWorkout(session, 'outdoor', 'km');
    sent[`plan-${workoutId}`] = { plannedId: session.id, workout: sentWorkout };
    return {
      workoutId,
      planId: `plan-${workoutId}`,
      source: { bundleId: 'com.apple.health', name: 'Health' },
      start: `${date}T11:00:00.000Z`,
      end: `${date}T12:00:00.000Z`,
      indoor: false,
      distanceM: 5000,
      movingS: 1500,
      elapsedS: 1600,
      steps: recorded(session, sentWorkout),
      track: [],
      ...native,
      date,
    };
  });
  return {
    runs: list,
    unreadable: [],
    sent,
    recordOnly: false,
    fromWatch: [],
    treadmill: [],
    efforts: [],
    moveEntryId: 'm1',
    ...over,
  };
}

const make = (body: OperationBody): Operation => makeOperation(body, { today: TODAY, at: AT }, []);

function imported(
  doc: TrainingDocument,
  args: ImportInput,
): { doc: TrainingDocument; outcome: ImportOutcome } {
  const { doc: after, outcome } = applyOperation(doc, make({ op: 'importRuns', args }));
  if (outcome.kind !== 'import') throw new Error('expected an import outcome');
  return { doc: after, outcome };
}

const recordOf = (id: string, end: string): RunRecord => ({
  id,
  source: { bundleId: 'com.apple.health' },
  start: end,
  end,
  date: end.slice(0, 10),
  location: 'outdoor',
  distanceM: 5000,
  movingS: 1500,
  elapsedS: 1600,
  track: [],
});

const hike = (id: string, end: string): ActivityRecord => ({
  id,
  source: { bundleId: 'com.apple.health' },
  start: end,
  end,
  date: end.slice(0, 10),
  type: 'hike',
  durationS: 3600,
});

describe('applyOperation: importRuns', () => {
  it('logs a sent run and moves it to the day it was run, with an undo entry', () => {
    const early = addDays(midweek.date, -1);
    const doc = docOf(plan);
    const { doc: after, outcome } = imported(
      doc,
      input([{ session: midweek, workoutId: 'w1', date: early }]),
    );
    const slot = midweek.id.slice(`${midweek.date}-run-`.length);
    const movedId = `${early}-run-${slot}`;
    const { current } = chainOf(after);
    expect(outcome.moved).toEqual([{ sessionId: movedId, fromDate: midweek.date }]);
    expect(logFor(current.plan, movedId)).toMatchObject({ date: early, status: 'done' });
    expect(current.history).toEqual([
      {
        id: 'm1',
        note: {
          kind: 'movedToRunDay',
          session: midweek.nameId,
          fromDate: midweek.date,
          toDate: early,
        },
        appliedAt: AT,
        before: plan,
      },
    ]);
    expect(outcome.handledWorkoutIds).toEqual(['w1']);
    expect(outcome.handledPlanIds).toEqual(['plan-w1']);
    expect(outcome.state.fromWatch).toEqual([
      { plannedId: midweek.id, workoutId: 'w1', date: early, entry: logFor(current.plan, movedId) },
    ]);
  });

  it('handles every plan id the session was sent under', () => {
    const args = input([{ session: midweek, workoutId: 'w1' }]);
    const sent = args.sent === 'unreadable' ? {} : args.sent;
    const resent = { ...sent, 'plan-again': { ...(sent['plan-w1'] as SentWorkout) } };
    const { outcome } = imported(docOf(plan), { ...args, sent: resent });
    expect(outcome.handledPlanIds).toEqual(['plan-w1', 'plan-again']);
  });

  it('refuses a move whose undo entry id is already in the history', () => {
    const entry = { id: 'm1', note: { kind: 'goalTime', timeS: 3000 } as const };
    const doc = applyOperation(
      docOf(plan),
      make({ op: 'setGoalTime', args: { goalTimeS: 3000 }, entry }),
    ).doc;
    const early = addDays(midweek.date, -1);
    const args = input([{ session: midweek, workoutId: 'w1', date: early }]);
    expect(() => imported(doc, args)).toThrow(InvalidRequestError);
  });

  it('refuses a move whose undo entry id a change in the fitness log already has', () => {
    const date = addDays(TODAY, -1);
    const result = { distanceM: 5000, timeS: 1400, date, source: 'timeTrial' as const };
    const changed = applyOperation(
      docOf(plan),
      make({
        op: 'recalibrate',
        args: { result },
        entry: { id: 'm1', note: { kind: 'raceTime', distanceM: 5000, timeS: 1400 } },
      }),
    ).doc;
    const chain = chainOf(changed);
    // The entry has left the history, past the cap, while its fitness entry stays
    const doc = { ...changed, chain: { ...chain, current: { ...chain.current, history: [] } } };
    expect(doc.fitness.map((e) => e.cause)).toContainEqual(
      expect.objectContaining({ kind: 'change', changeId: 'm1' }),
    );
    const early = addDays(midweek.date, -1);
    const args = input([{ session: midweek, workoutId: 'w1', date: early }]);
    expect(() => imported(doc, args)).toThrow(InvalidRequestError);
  });

  it('logs a run without moving it, with no undo entry, and keeps its summary', () => {
    const { doc: after, outcome } = imported(
      docOf(plan),
      input([{ session: first, workoutId: 'w1' }]),
    );
    const { current } = chainOf(after);
    expect(outcome.moved).toEqual([]);
    expect(current.history).toEqual([]);
    expect(logFor(current.plan, first.id)).toMatchObject({ status: 'done', runId: 'w1' });
    expect(outcome.imported).toEqual([{ key: 'current', sessionId: first.id, date: first.date }]);
    expect(outcome.logged).toEqual([first.id]);
    expect(outcome.records.map((r) => r.id)).toEqual(['w1']);
    expect(after.runs).toEqual(outcome.records.map(summarize));
  });

  it('with recordOnly, records every run and logs none', () => {
    const doc = docOf(plan);
    const { doc: after, outcome } = imported(
      doc,
      input(
        [
          { session: first, workoutId: 'w1' },
          { session: midweek, workoutId: 'w2' },
        ],
        { recordOnly: true },
      ),
    );
    expect(after.chain).toBe(doc.chain);
    expect(outcome.records.map((r) => r.id)).toEqual(['w1', 'w2']);
    expect(outcome.records.every((r) => r.planned === undefined)).toBe(true);
    expect(outcome.logged).toEqual([]);
    expect(outcome.handledWorkoutIds).toEqual(['w1', 'w2']);
  });

  it("with sent: 'unreadable', waits and does not handle the run", () => {
    const doc = docOf(plan);
    const { doc: after, outcome } = imported(
      doc,
      input([{ session: first, workoutId: 'w1' }], { sent: 'unreadable' }),
    );
    expect(outcome.waiting).toBe(true);
    expect(outcome.handledWorkoutIds).toEqual([]);
    expect(outcome.records).toEqual([]);
    expect(after.chain).toBe(doc.chain);
  });

  it('a treadmill run waits in state.treadmill and in newTreadmill', () => {
    const doc = docOf(plan);
    const workout = watchWorkout(first, 'treadmill', 'km');
    const { doc: after, outcome } = imported(
      doc,
      input([{ session: first, workoutId: 'w1', workout, native: { effort: 6 } }]),
    );
    expect(after.chain).toBe(doc.chain);
    expect(outcome.state.treadmill).toEqual([
      { planId: 'p1', plannedId: first.id, date: first.date, workoutId: 'w1', effort: 6 },
    ]);
    expect(outcome.newTreadmill).toEqual([
      { key: 'current', sessionId: first.id, date: first.date },
    ]);
    expect(outcome.records[0]?.planned?.where).toBe('treadmill');
  });

  it('a Watch effort updates a log the Watch still owns', () => {
    const once = imported(docOf(plan), input([{ session: first, workoutId: 'w1' }]));
    expect(logFor(chainOf(once.doc).current.plan, first.id)).not.toHaveProperty('effort');
    const { doc: after, outcome } = imported(
      once.doc,
      input([], { ...once.outcome.state, efforts: [{ workoutId: 'w1', effort: 7 }] }),
    );
    const log = logFor(chainOf(after).current.plan, first.id);
    expect(log).toMatchObject({ effort: 7, runId: 'w1' });
    expect(outcome.logged).toEqual([first.id]);
    expect(outcome.state.fromWatch).toEqual([
      { plannedId: first.id, workoutId: 'w1', date: first.date, entry: log },
    ]);
  });

  it('leaves effort alone once the runner changed the log', () => {
    const once = imported(docOf(plan), input([{ session: first, workoutId: 'w1' }]));
    const chain = chainOf(once.doc);
    const entry = logFor(chain.current.plan, first.id);
    if (entry === undefined) throw new Error('expected a log');
    const changed = logSession(chain.current.plan, { ...entry, effort: 5 }, TODAY);
    const doc = { ...once.doc, chain: { ...chain, current: { ...chain.current, plan: changed } } };
    const { doc: after, outcome } = imported(
      doc,
      input([], { ...once.outcome.state, efforts: [{ workoutId: 'w1', effort: 8 }] }),
    );
    expect(logFor(chainOf(after).current.plan, first.id)?.effort).toBe(5);
    expect(outcome.state.fromWatch).toEqual([]);
  });

  it('rates a newly logged run alike whether the efforts fetched are a superset or not', () => {
    const doc = docOf(plan);
    const found = [{ session: first, workoutId: 'w1' }];
    const exact = imported(doc, input(found, { efforts: [{ workoutId: 'w1', effort: 7 }] }));
    const superset = imported(
      doc,
      input(found, {
        efforts: [
          { workoutId: 'w9', effort: 3 },
          { workoutId: 'w1', effort: 7 },
          { workoutId: 'w8' },
        ],
      }),
    );
    expect(logFor(chainOf(exact.doc).current.plan, first.id)?.effort).toBe(7);
    expect(superset).toEqual(exact);
  });

  it('links a hand-made log to its run without filling in the effort', () => {
    const hand = {
      sessionId: first.id,
      date: first.date,
      status: 'done' as const,
      where: 'outdoors' as const,
    };
    const doc = docOf(logSession(plan, hand, TODAY));
    const { doc: after, outcome } = imported(
      doc,
      input([{ session: first, workoutId: 'w1', native: { effort: 7 } }]),
    );
    expect(logFor(chainOf(after).current.plan, first.id)).toEqual({
      ...hand,
      runId: 'w1',
      runAttached: true,
    });
    expect(outcome.logged).toEqual([]);
    expect(outcome.state.fromWatch).toEqual([]);
  });

  it("logs a run on the follower's first day in the follower, kept as the import left it", () => {
    const { race, recovery } = raceChain();
    const followerFirst = recovery.weeks
      .flatMap((w) => w.sessions)
      .find((s): s is RunSession => s.kind === 'run') as RunSession;
    const doc = docOf(race, recovery);
    const op = make({
      op: 'importRuns',
      args: input([{ session: followerFirst, workoutId: 'w1' }]),
    });
    const { doc: after, outcome } = applyOperation(doc, { ...op, today: followerFirst.date });
    if (outcome.kind !== 'import') throw new Error('expected an import outcome');
    const chain = chainOf(after);
    expect(chain.current.plan).toBe(race);
    expect(outcome.followerChanged).toBe(true);
    expect(outcome.imported).toEqual([
      { key: 'next', sessionId: followerFirst.id, date: followerFirst.date },
    ]);
    expect(logFor(chain.next?.plan as Plan, followerFirst.id)).toMatchObject({ runId: 'w1' });
  });

  it('treats runs in the document as stored', () => {
    const doc = {
      ...docOf(plan),
      runs: [summarize(recordOf('w1', `${first.date}T12:00:00.000Z`))],
    };
    const { outcome } = imported(
      doc,
      input([{ session: first, workoutId: 'w1' }], { recordOnly: true }),
    );
    expect(outcome.handledWorkoutIds).toEqual(['w1']);
    expect(outcome.records).toEqual([]);
  });

  it('carries the warnings of a run kept without its steps', () => {
    const { outcome } = imported(
      docOf(plan),
      input([
        { session: first, workoutId: 'w1', native: { steps: [{ durationS: -1, distanceM: 0 }] } },
      ]),
    );
    expect(outcome.warnings).toEqual([
      expect.stringContaining('Skipping the run w1'),
      expect.stringContaining('Keeping the run w1 without its steps'),
    ]);
  });
});

describe('applyOperation: importRuns of runs from other apps', () => {
  type Run = ImportInput['runs'][number];
  const metres = first.estimatedDistanceM as number;
  // A run another app recorded, from 11:00 to 12:00, as long as `first`
  const from = (workoutId: string, date: IsoDate, over: Partial<Run> = {}): Run => ({
    workoutId,
    source: { bundleId: 'com.garmin.connect.mobile', name: 'Connect' },
    start: `${date}T11:00:00.000Z`,
    end: `${date}T12:00:00.000Z`,
    indoor: false,
    distanceM: metres,
    movingS: 3000,
    elapsedS: 3600,
    steps: [],
    track: [],
    date,
    ...over,
  });
  // Hours later than the run of `from`
  const evening = (date: IsoDate) => ({
    start: `${date}T17:00:00.000Z`,
    end: `${date}T18:00:00.000Z`,
  });
  const found = (list: readonly Run[], over: Partial<ImportInput> = {}): ImportInput => ({
    ...input([]),
    runs: list,
    ...over,
  });
  const withOurs = (ours: Found, others: readonly Run[], over: Partial<ImportInput> = {}) => {
    const args = input([ours], over);
    return { ...args, runs: [...args.runs, ...others] };
  };
  const unlink = (doc: TrainingDocument, runId: string) =>
    applyOperation(doc, make({ op: 'unlinkRun', args: { runId } })).doc;
  const planOf = (doc: TrainingDocument) => chainOf(doc).current.plan;
  const runIdOf = (doc: TrainingDocument, s: RunSession) => logFor(planOf(doc), s.id)?.runId;

  it('logs the planned run of the day as done, with the run linked', () => {
    const { doc, outcome } = imported(docOf(plan), found([from('g1', first.date, { effort: 6 })]));
    const log = logFor(planOf(doc), first.id);
    expect(log).toEqual({
      sessionId: first.id,
      date: first.date,
      status: 'done',
      where: 'outdoors',
      runId: 'g1',
      effort: 6,
    });
    expect(outcome.imported).toEqual([{ key: 'current', sessionId: first.id, date: first.date }]);
    expect(outcome.logged).toEqual([first.id]);
    expect(outcome.moved).toEqual([]);
    expect(outcome.handledWorkoutIds).toEqual(['g1']);
    expect(outcome.records).toHaveLength(1);
    expect(outcome.records[0]?.planned).toMatchObject({
      nameId: first.nameId,
      where: 'outdoors',
    });
    expect(doc.runs[0]?.planned?.shape?.length).toBeGreaterThan(0);
    expect(outcome.warnings).toEqual([]);
    expect(() => checkDocument(doc)).not.toThrow();
  });

  it('logs a planned run of the plan that follows', () => {
    const { race, recovery } = raceChain();
    const session = recovery.weeks
      .flatMap((w) => w.sessions)
      .find((s): s is RunSession => s.kind === 'run') as RunSession;
    const op = make({
      op: 'importRuns',
      args: found([from('g1', session.date, { distanceM: 20_000 })]),
    });
    const { doc, outcome } = applyOperation(docOf(race, recovery), { ...op, today: session.date });
    if (outcome.kind !== 'import') throw new Error('expected an import outcome');
    expect(planOf(doc)).toBe(race);
    expect(outcome.followerChanged).toBe(true);
    expect(outcome.imported).toEqual([{ key: 'next', sessionId: session.id, date: session.date }]);
    expect(logFor(chainOf(doc).next?.plan as Plan, session.id)).toMatchObject({ runId: 'g1' });
  });

  it('takes the rep paces from laps that fit the steps, and none from others', () => {
    const steps = recorded(first, watchWorkout(first, 'outdoor', 'km'));
    const logWith = (over: Partial<Run>) =>
      logFor(planOf(imported(docOf(plan), found([from('g1', first.date, over)])).doc), first.id);
    expect(logWith({ steps })?.repKph).toEqual(pacedReps(first, 'km').map((r) => r.plannedKph));
    const others = logWith({ steps: steps.slice(1) });
    expect(others).toMatchObject({ status: 'done', runId: 'g1' });
    expect(others).not.toHaveProperty('repKph');
  });

  it('logs a run whose day is still ahead on this phone, as after a run far to the east', () => {
    const op = make({ op: 'importRuns', args: found([from('g1', first.date)]) });
    const { doc, outcome } = applyOperation(docOf(plan), { ...op, today: addDays(first.date, -1) });
    expect(runIdOf(doc, first)).toBe('g1');
    expect(outcome).toMatchObject({ handledWorkoutIds: ['g1'], warnings: [] });
    expect(() => checkDocument(doc)).not.toThrow();
  });

  it('changes nothing with a run that is given again, and acknowledges it', () => {
    const once = imported(docOf(plan), found([from('g1', first.date)]));
    const again = imported(once.doc, found([from('g1', first.date)], once.outcome.state));
    expect(again.doc).toEqual(once.doc);
    expect(again.outcome).toMatchObject({ handledWorkoutIds: ['g1'], records: [], logged: [] });
  });

  it('links one of two copies of a run', () => {
    const copy = from('g2', first.date, { start: `${first.date}T11:01:00.000Z` });
    const { doc, outcome } = imported(docOf(plan), found([from('g1', first.date), copy]));
    expect(runIdOf(doc, first)).toBe('g1');
    expect(outcome.imported).toHaveLength(1);
    expect(outcome.records.map((r) => [r.id, r.planned?.nameId])).toEqual([
      ['g1', first.nameId],
      ['g2', undefined],
    ]);
  });

  it('leaves a session open that was unlinked, also when a second app saves the run later', () => {
    const once = imported(docOf(plan), found([from('g1', first.date)]));
    const open = unlink(once.doc, 'g1');
    const { state } = once.outcome;
    const again = imported(open, found([from('g1', first.date)], state));
    expect(again.doc).toEqual(open);
    const copied = imported(open, found([from('g2', first.date)], state));
    expect(planOf(copied.doc)).toEqual(plan);
    expect(copied.outcome.records.map((r) => r.id)).toEqual(['g2']);
  });

  it('links no copy of a run from our own workout', () => {
    // The run of the session of another day, so the session of this day stays open
    const ours = { session: second, workoutId: 'w1', date: first.date };
    const taken = logSession(
      plan,
      { sessionId: second.id, date: second.date, status: 'skipped', skipReason: 'ill' },
      TODAY,
    );
    const { doc } = imported(docOf(taken), withOurs(ours, [from('g1', first.date)]));
    expect(logFor(planOf(doc), first.id)).toBeUndefined();
  });

  it('gives the session to our own workout, whatever the order', () => {
    const args = withOurs({ session: first, workoutId: 'w1' }, [
      from('g1', first.date, evening(first.date)),
    ]);
    for (const list of [args.runs, [...args.runs].reverse()]) {
      const { doc, outcome } = imported(docOf(plan), { ...args, runs: list });
      expect(runIdOf(doc, first)).toBe('w1');
      expect(outcome.imported).toHaveLength(1);
    }
  });

  it('gives the session to our own workout when that comes in a later import', () => {
    const once = imported(docOf(plan), found([from('g1', first.date)]));
    const ours = input([{ session: first, workoutId: 'w1' }], once.outcome.state);
    const { doc, outcome } = imported(once.doc, ours);
    expect(logFor(planOf(doc), first.id)).toMatchObject({
      runId: 'w1',
      repKph: pacedReps(first, 'km').map((r) => r.plannedKph),
    });
    expect(outcome.imported).toHaveLength(1);
    expect(outcome.state.fromWatch.map((f) => f.workoutId)).toEqual(['w1']);
    expect(Object.fromEntries(doc.runs.map((r) => [r.id, r.planned?.nameId]))).toEqual({
      g1: undefined,
      w1: first.nameId,
    });
  });

  it('keeps a matched run whose log the runner changed when our own workout comes later', () => {
    const once = imported(docOf(plan), found([from('g1', first.date)]));
    const log = logFor(planOf(once.doc), first.id);
    if (log === undefined) throw new Error('expected a log');
    const edit = make({ op: 'logSession', args: { entry: { ...log, effort: 5 } } });
    const edited = applyOperation(once.doc, edit).doc;
    const ours = input([{ session: first, workoutId: 'w1' }], once.outcome.state);
    expect(runIdOf(imported(edited, ours).doc, first)).toBe('g1');
  });

  it('asks for the speeds of our own treadmill run in place of a matched one', () => {
    const indoor = from('g1', first.date, { indoor: true });
    const once = imported(docOf(plan), found([indoor]));
    const workout = watchWorkout(first, 'treadmill', 'km');
    const ours = input([{ session: first, workoutId: 'w1', workout }], once.outcome.state);
    const { doc, outcome } = imported(once.doc, ours);
    expect(outcome.state.treadmill.map((t) => t.workoutId)).toEqual(['w1']);
    expect(outcome.newTreadmill).toHaveLength(1);
    expect(doc.runs.find((r) => r.id === 'g1')).not.toHaveProperty('planned');
  });

  it('asks once for two of our own treadmill runs in place of a matched one', () => {
    const once = imported(docOf(plan), found([from('g1', first.date, { indoor: true })]));
    const workout = watchWorkout(first, 'treadmill', 'km');
    const ours = ['w1', 'w2'].map((workoutId) => ({ session: first, workoutId, workout }));
    const { outcome } = imported(once.doc, input(ours, once.outcome.state));
    expect(outcome.state.treadmill.map((t) => t.workoutId)).toEqual(['w1']);
    expect(outcome.newTreadmill).toHaveLength(1);
  });

  it('logs our own outdoor run in place of a matched treadmill run', () => {
    const once = imported(docOf(plan), found([from('g1', first.date, { indoor: true })]));
    const ours = input([{ session: first, workoutId: 'w1' }], once.outcome.state);
    const { doc, outcome } = imported(once.doc, ours);
    expect(runIdOf(doc, first)).toBe('w1');
    expect(outcome.state.treadmill).toEqual([]);
    expect(doc.runs.find((r) => r.id === 'g1')).not.toHaveProperty('planned');
  });

  it('lets a run that waits for its treadmill speeds be unlinked', () => {
    const indoor = from('g1', first.date, { indoor: true });
    const { doc } = imported(docOf(plan), found([indoor]));
    expect(() => unlink(doc, 'g1')).toThrow(InvalidRequestError);
    const op = make({ op: 'unlinkRun', args: { runId: 'g1' } });
    const open = applyOperation(doc, { ...op, waiting: [first.id] }).doc;
    expect(planOf(open)).toEqual(plan);
    expect(open.runs[0]).not.toHaveProperty('planned');
    expect(() => unlink(open, 'g1')).toThrow(InvalidRequestError);
  });

  it('matches no run on the day of a run held back for the sent record', () => {
    const other = runs.find((s) => s.date < TODAY && s.date !== first.date) as RunSession;
    const args = withOurs(
      { session: first, workoutId: 'w1' },
      [from('g1', first.date, evening(first.date)), from('g2', other.date, { distanceM: 30_000 })],
      { sent: 'unreadable' },
    );
    const { doc, outcome } = imported(docOf(plan), args);
    expect(outcome.waiting).toBe(true);
    expect(outcome.handledWorkoutIds).toEqual(['g1', 'g2']);
    expect(logFor(planOf(doc), first.id)).toBeUndefined();
    expect(runIdOf(doc, other)).toBe('g2');
  });

  it('asks for the speeds of an indoor run on a session with paced reps', () => {
    const doc = docOf(plan);
    const run = from('g1', first.date, { indoor: true, effort: 6 });
    const { doc: after, outcome } = imported(doc, found([run]));
    expect(after.chain).toBe(doc.chain);
    expect(outcome.state.treadmill).toEqual([
      { planId: 'p1', plannedId: first.id, date: first.date, workoutId: 'g1', effort: 6 },
    ]);
    expect(outcome.newTreadmill).toEqual([
      { key: 'current', sessionId: first.id, date: first.date },
    ]);
    expect(outcome.records[0]?.planned).toMatchObject({
      nameId: first.nameId,
      where: 'treadmill',
    });
    const later = from('g2', first.date, evening(first.date));
    expect(imported(after, found([later], outcome.state)).doc.chain).toBe(doc.chain);
  });

  it('logs an indoor run on a session without paced reps', () => {
    const run = from('g1', midweek.date, { indoor: true, distanceM: 30_000 });
    const { doc, outcome } = imported(docOf(plan), found([run]));
    expect(logFor(planOf(doc), midweek.id)).toMatchObject({ where: 'treadmill', runId: 'g1' });
    expect(outcome.newTreadmill).toEqual([]);
  });

  describe('found 20 days later, without laps', () => {
    const late = (session: RunSession, indoor = false) => {
      const run = from('g1', session.date, { indoor, distanceM: session.estimatedDistanceM ?? 0 });
      const op = make({ op: 'importRuns', args: found([run]) });
      const { doc, outcome } = applyOperation(docOf(plan), {
        ...op,
        today: addDays(session.date, 20),
      });
      if (outcome.kind !== 'import') throw new Error('expected an import outcome');
      return { doc, outcome };
    };

    it.each([
      ['easy', midweek],
      ['paced', first],
    ])('logs the open %s run of its day as done, without rep paces', (_, session) => {
      const { doc, outcome } = late(session);
      expect(logFor(planOf(doc), session.id)).toEqual({
        sessionId: session.id,
        date: session.date,
        status: 'done',
        where: 'outdoors',
        runId: 'g1',
      });
      expect(outcome.records[0]?.planned).toMatchObject({ nameId: session.nameId });
    });

    it('leaves a paced run done on a treadmill open, to be linked by hand', () => {
      const { doc, outcome } = late(first, true);
      expect(doc.runs.map((r) => r.id)).toEqual(['g1']);
      expect(logFor(planOf(doc), first.id)).toBeUndefined();
      // Too old to wait for its speeds
      expect(outcome.state.treadmill).toEqual([]);
      const repKph = pacedReps(first, 'km').map((r) => r.plannedKph);
      const args = {
        sessionId: first.id,
        runId: 'g1',
        moveEntryId: 'm1',
        treadmill: { repKph, effort: 6 },
      };
      const linked = applyOperation(doc, {
        ...make({ op: 'linkRun', args }),
        today: addDays(first.date, 20),
      }).doc;
      expect(logFor(planOf(linked), first.id)).toMatchObject({ runId: 'g1', where: 'treadmill' });
    });
  });

  it('with recordOnly, changes no log', () => {
    const doc = docOf(plan);
    const { doc: after, outcome } = imported(
      doc,
      found([from('g1', first.date)], { recordOnly: true }),
    );
    expect(after.chain).toBe(doc.chain);
    expect(outcome.records.map((r) => r.planned)).toEqual([undefined]);
  });

  it('fills a later effort rating into the log', () => {
    const once = imported(docOf(plan), found([from('g1', first.date)]));
    const efforts = [{ workoutId: 'g1', effort: 7 }];
    const { doc } = imported(once.doc, found([], { ...once.outcome.state, efforts }));
    expect(logFor(planOf(doc), first.id)).toMatchObject({ effort: 7, runId: 'g1' });
  });

  it('takes the first of two runs with one id', () => {
    const elsewhere = from('g1', addDays(first.date, 1), { distanceM: 20_000 });
    for (const list of [
      [elsewhere, from('g1', first.date)],
      [from('g1', first.date), elsewhere],
    ]) {
      const { doc, outcome } = imported(docOf(plan), found(list));
      expect(outcome.records.map((r) => r.date)).toEqual([list[0]?.date]);
      expect(doc.runs).toHaveLength(1);
      const log = planOf(doc).log?.find((l) => l.runId === 'g1');
      expect(log?.date).toBe(list[0]?.date === first.date ? first.date : undefined);
    }
  });

  it('matches no run a past plan holds, also once its record was deleted', () => {
    const args = found([from('g1', first.date)]);
    const once = imported(docOf(plan), args);
    const steps = [
      make({ op: 'startPlan', args: { request: plan.request, id: 'p9', unit: 'km' } }),
      make({ op: 'deleteRuns', args: { ids: ['g1'] } }),
    ];
    const restarted = steps.reduce((d, op) => applyOperation(d, op).doc, once.doc);
    expect([restarted.runs, [...linkedRunIds(restarted)]]).toEqual([[], ['g1']]);
    const { doc, outcome } = imported(restarted, args);
    expect(planOf(doc)).not.toHaveProperty('log');
    expect(outcome.records.map((r) => r.id)).toEqual(['g1']);
  });

  describe('a copy with laps', () => {
    const laps = recorded(first, watchWorkout(first, 'outdoor', 'km'));
    const repKph = pacedReps(first, 'km').map((r) => r.plannedKph);
    const health = from('g1', first.date, {
      source: { bundleId: 'com.apple.health.ABC', name: 'Watch' },
    });
    const lapped = from('i1', first.date, {
      start: `${first.date}T11:01:00.000Z`,
      steps: laps,
    });
    const log = {
      sessionId: first.id,
      date: first.date,
      status: 'done',
      where: 'outdoors',
      runId: 'i1',
      repKph,
    };
    const logOf = (doc: TrainingDocument) => logFor(planOf(doc), first.id);
    const plannedNames = (doc: TrainingDocument) =>
      Object.fromEntries(doc.runs.map((r) => [r.id, r.planned?.nameId]));
    // The second import, with what the first one left
    const then = (once: ReturnType<typeof imported>, list: readonly Run[]) =>
      imported(once.doc, found(list, once.outcome.state));

    it('takes the session over from a copy without, with its rep paces', () => {
      const once = imported(docOf(plan), found([health]));
      expect(logOf(once.doc)).toMatchObject({ runId: 'g1' });
      const { doc, outcome } = then(once, [lapped]);
      expect(logOf(doc)).toEqual(log);
      expect(plannedNames(doc)).toEqual({ g1: undefined, i1: first.nameId });
      expect(doc.runs.find((r) => r.id === 'i1')?.planned?.reps.map((r) => r.kph)).toEqual(repKph);
      expect(outcome.imported).toEqual([]);
      expect(outcome.logged).toEqual([first.id]);
      expect(outcome.moved).toEqual([]);
      expect(outcome.state.fromWatch.map((f) => [f.workoutId, f.entry])).toEqual([['i1', log]]);
      expect(outcome.warnings).toEqual([]);
      expect(() => checkDocument(doc)).not.toThrow();
    });

    it('keeps the session when the copy without comes later', () => {
      const once = imported(docOf(plan), found([lapped]));
      const { doc, outcome } = then(once, [health]);
      expect(logOf(doc)).toEqual(log);
      expect(plannedNames(doc)).toEqual({ g1: undefined, i1: first.nameId });
      expect(outcome.imported).toEqual([]);
      expect(outcome.logged).toEqual([]);
    });

    it('has the session when both come in one import, noted once', () => {
      for (const list of [
        [health, lapped],
        [lapped, health],
      ]) {
        const { doc, outcome } = imported(docOf(plan), found(list));
        expect(logOf(doc)).toEqual(log);
        expect(plannedNames(doc)).toEqual({ g1: undefined, i1: first.nameId });
        expect(outcome.imported).toHaveLength(1);
        expect(outcome.state.fromWatch.map((f) => f.workoutId)).toEqual(['i1']);
      }
    });

    it('takes over in the plan that follows', () => {
      const doc = docOf(fixturePlans.baseOpenEnded, plan);
      const once = imported(doc, found([health]));
      const { doc: after, outcome } = then(once, [lapped]);
      expect(outcome.followerChanged).toBe(true);
      expect(logFor(chainOf(after).next?.plan as Plan, first.id)).toEqual(log);
      expect(planOf(after)).toEqual(fixturePlans.baseOpenEnded);
    });

    it('leaves a log whose effort the runner changed', () => {
      const once = imported(docOf(plan), found([health]));
      const entry = { ...logOf(once.doc), effort: 5 } as SessionLog;
      const edited = applyOperation(once.doc, make({ op: 'logSession', args: { entry } })).doc;
      const { doc, outcome } = then({ ...once, doc: edited }, [lapped]);
      expect(logOf(doc)).toEqual(entry);
      expect(plannedNames(doc)).toEqual({ g1: first.nameId, i1: undefined });
      expect(outcome.logged).toEqual([]);
    });

    it('leaves a session open whose run the runner unlinked', () => {
      const once = imported(docOf(plan), found([health]));
      const { doc } = then({ ...once, doc: unlink(once.doc, 'g1') }, [lapped]);
      expect(planOf(doc)).toEqual(plan);
      expect(plannedNames(doc)).toEqual({ g1: undefined, i1: undefined });
    });

    it.each([
      [
        'one-kilometre laps',
        Array.from({ length: 40 }, () => ({ durationS: 300, distanceM: 1000 })),
      ],
      ['a stray last lap', [...laps, { durationS: 4, distanceM: 10 }]],
    ])('takes nothing over with %s', (_what, steps) => {
      const once = imported(docOf(plan), found([health]));
      const { doc, outcome } = then(once, [{ ...lapped, steps }]);
      expect(logOf(doc)).toEqual(logOf(once.doc));
      expect(plannedNames(doc)).toEqual({ g1: first.nameId, i1: undefined });
      expect(outcome.warnings).toEqual([]);
    });

    it('leaves a treadmill run that waits for its speeds', () => {
      const once = imported(docOf(plan), found([{ ...health, indoor: true }]));
      const { doc, outcome } = then(once, [lapped]);
      expect(logOf(doc)).toBeUndefined();
      expect(outcome.state.treadmill.map((t) => t.workoutId)).toEqual(['g1']);
      expect(plannedNames(doc)).toEqual({ g1: first.nameId, i1: undefined });
    });

    it('leaves the session to our own workout, before and after', () => {
      const ours = input([{ session: first, workoutId: 'w1' }]);
      const before = then(imported(docOf(plan), ours), [lapped]);
      expect(runIdOf(before.doc, first)).toBe('w1');
      const taken = then(imported(docOf(plan), found([health])), [lapped]);
      const { doc, outcome } = imported(taken.doc, { ...ours, ...taken.outcome.state });
      expect(logOf(doc)).toEqual({ ...log, runId: 'w1' });
      expect(outcome.state.fromWatch.map((f) => f.workoutId)).toEqual(['w1']);
      expect(plannedNames(doc)).toEqual({ g1: undefined, i1: undefined, w1: first.nameId });
    });

    it('takes nothing over from our own workout whose laps do not fit', () => {
      const native = { steps: [{ durationS: 300, distanceM: 1000 }] };
      const once = imported(docOf(plan), input([{ session: first, workoutId: 'w1', native }]));
      expect(logOf(once.doc)).not.toHaveProperty('repKph');
      const { doc } = then(once, [lapped]);
      expect(logOf(doc)).toEqual(logOf(once.doc));
    });

    it('takes nothing over from our own workout that came without steps', () => {
      const ours = input([{ session: first, workoutId: 'w1', native: { steps: [] } }]);
      const once = imported(docOf(plan), ours);
      expect(logOf(once.doc)).toMatchObject({ runId: 'w1' });
      expect(once.outcome.state.fromWatch[0]).not.toHaveProperty('matched');
      const { doc } = then(once, [lapped]);
      expect(logOf(doc)).toEqual(logOf(once.doc));
      expect(plannedNames(doc)).toEqual({ w1: first.nameId, i1: undefined });
      const both = imported(docOf(plan), { ...ours, runs: [...ours.runs, lapped] });
      expect(runIdOf(both.doc, first)).toBe('w1');
    });

    it('takes nothing over from our own workout that replaced a run of another app', () => {
      const ours = { session: first, workoutId: 'w1', native: { steps: [] } };
      const matched = imported(docOf(plan), found([health]));
      const once = imported(matched.doc, input([ours], matched.outcome.state));
      expect(once.outcome.state.fromWatch[0]).not.toHaveProperty('matched');
      expect(runIdOf(then(once, [lapped]).doc, first)).toBe('w1');
    });

    it('takes nothing over from a log an older version wrote', () => {
      const once = imported(docOf(plan), found([health]));
      const fromWatch = once.outcome.state.fromWatch.map(
        ({ plannedId, workoutId, date, entry }) => ({ plannedId, workoutId, date, entry }),
      );
      const { doc } = imported(once.doc, found([lapped], { ...once.outcome.state, fromWatch }));
      expect(logOf(doc)).toEqual(logOf(once.doc));
    });

    it('marks the runs of other apps, also after a rating and a takeover', () => {
      const once = imported(docOf(plan), found([health]));
      const efforts = [{ workoutId: 'g1', effort: 7 }];
      const rated = imported(once.doc, found([], { ...once.outcome.state, efforts }));
      const taken = then(rated, [lapped]);
      for (const { outcome } of [once, rated, taken]) {
        expect(outcome.state.fromWatch.map((f) => f.matched)).toEqual([true]);
      }
    });

    it('takes nothing over from another run of the day', () => {
      const once = imported(docOf(plan), found([health]));
      const { doc } = then(once, [{ ...lapped, ...evening(first.date) }]);
      expect(logOf(doc)).toEqual(logOf(once.doc));
    });

    it('takes nothing over on the day of a run held back for the sent record', () => {
      const once = imported(docOf(plan), found([health]));
      const held = withOurs({ session: first, workoutId: 'w1' }, [lapped], {
        ...once.outcome.state,
        sent: 'unreadable',
      });
      const { doc, outcome } = imported(once.doc, held);
      expect(outcome.waiting).toBe(true);
      expect(logOf(doc)).toEqual(logOf(once.doc));
    });

    it('takes nothing over with recordOnly', () => {
      const once = imported(docOf(plan), found([health]));
      const args = found([lapped], { ...once.outcome.state, recordOnly: true });
      expect(imported(once.doc, args).doc.chain).toBe(once.doc.chain);
    });

    it('keeps the effort Health gave the first copy', () => {
      const once = imported(docOf(plan), found([health]));
      const efforts = [{ workoutId: 'g1', effort: 7 }];
      const rated = imported(once.doc, found([], { ...once.outcome.state, efforts }));
      expect(logOf(rated.doc)).toMatchObject({ runId: 'g1', effort: 7 });
      expect(logOf(then(rated, [lapped]).doc)).toEqual({ ...log, effort: 7 });
    });
  });

  it('matches no run whose record cannot be kept', () => {
    const doc = docOf(plan);
    const { doc: after, outcome } = imported(doc, found([from('g1', first.date, { movingS: -1 })]));
    expect(after.chain).toBe(doc.chain);
    expect(outcome.records).toEqual([]);
    expect(outcome.handledWorkoutIds).toEqual(['g1']);
  });
});

describe('a run done on the treadmill that waits for its speeds', () => {
  const [waits, later] = plan.weeks
    .map((w) => w.sessions.filter((s): s is RunSession => s.kind === 'run'))
    .find((list) => list.length > 1 && list.every((s) => s.date <= TODAY)) as [
    RunSession,
    RunSession,
  ];
  const item = { planId: 'p1', plannedId: waits.id, date: waits.date, workoutId: 'w0' };

  it('keeps its day when another run of the week was done on it', () => {
    const { doc, outcome } = imported(
      docOf(plan),
      input([{ session: later, workoutId: 'w1', date: waits.date }], { treadmill: [item] }),
    );
    expect(outcome.moved).toEqual([]);
    expect(outcome.state.treadmill).toEqual([item]);
    expect(chainOf(doc).current.plan.weeks).toEqual(plan.weeks);
    expect(logFor(chainOf(doc).current.plan, later.id)).toMatchObject({ runId: 'w1' });
  });

  it('keeps its day when another run is linked to its day', () => {
    const records = [recordOf('r1', `${waits.date}T12:00:00.000Z`)];
    const doc = applyOperation(docOf(plan), make({ op: 'recordRuns', args: { records } })).doc;
    const link = make({
      op: 'linkRun',
      args: { runId: 'r1', sessionId: later.id, moveEntryId: 'm1' },
    });
    const after = applyOperation(doc, { ...link, waiting: [waits.id] }).doc;
    expect(chainOf(after).current.plan.weeks).toEqual(plan.weeks);
    expect(logFor(chainOf(after).current.plan, later.id)).toMatchObject({ runId: 'r1' });
  });

  it('takes its speeds before its planned day, as any run done early', () => {
    const today = addDays(waits.date, -1);
    const entry = {
      sessionId: waits.id,
      date: waits.date,
      status: 'done' as const,
      where: 'treadmill' as const,
      effort: 5,
      ...(countsForPaceCheck(waits) && {
        repKph: pacedReps(waits, 'km').map((r) => r.plannedKph),
      }),
    };
    const log = { ...make({ op: 'logSession', args: { entry } }), today };
    const { doc } = applyOperation(docOf(plan), { ...log, waiting: [waits.id] });
    expect(logFor(chainOf(doc).current.plan, waits.id)).toEqual(entry);
    expect(() => applyOperation(docOf(plan), log)).toThrow(InvalidRequestError);
  });
});

describe('a treadmill run that needs no speeds', () => {
  const planOf = (doc: TrainingDocument) => chainOf(doc).current.plan;
  const workout = watchWorkout(midweek, 'treadmill', 'km');
  const waitingOn = (date: IsoDate) => ({
    planId: 'p1',
    plannedId: midweek.id,
    date,
    workoutId: 'w1',
  });
  // As an import from before 0.8.14 left it: recorded with its planned run, but not logged
  const recordedOnly = (date: IsoDate = midweek.date): TrainingDocument => {
    const planned = { nameId: midweek.nameId, where: 'treadmill' as const, reps: [] };
    const run = {
      ...recordOf('w1', `${date}T12:00:00.000Z`),
      start: `${date}T11:30:00.000Z`,
      location: 'indoor' as const,
    };
    const op = make({ op: 'recordRuns', args: { records: [{ ...run, planned }] } });
    return applyOperation(docOf(plan), op).doc;
  };

  it('is logged as done when it comes in, and takes a later effort rating', () => {
    const args = input([{ session: midweek, workoutId: 'w1', workout, native: { indoor: true } }]);
    const { doc, outcome } = imported(docOf(plan), args);
    const log = logFor(planOf(doc), midweek.id);
    expect(log).toMatchObject({ status: 'done', where: 'treadmill', runId: 'w1' });
    expect(outcome).toMatchObject({ newTreadmill: [], state: { treadmill: [] } });
    expect(outcome.records[0]?.planned?.where).toBe('treadmill');
    const rated = input([], { ...outcome.state, efforts: [{ workoutId: 'w1', effort: 4 }] });
    expect(logFor(planOf(imported(doc, rated).doc), midweek.id)?.effort).toBe(4);
  });

  it('is logged when it already waits, without telling the runner about it', () => {
    const before = recordedOnly();
    const item = { ...waitingOn(midweek.date), effort: 3 };
    const { doc, outcome } = imported(before, input([], { treadmill: [item] }));
    const entry = {
      sessionId: midweek.id,
      date: midweek.date,
      status: 'done',
      where: 'treadmill',
      runId: 'w1',
      effort: 3,
    };
    expect(logFor(planOf(doc), midweek.id)).toEqual(entry);
    expect(doc.runs).toEqual(before.runs);
    expect(outcome).toMatchObject({ imported: [], newTreadmill: [], logged: [midweek.id] });
    expect(outcome.state).toEqual({
      treadmill: [],
      fromWatch: [{ plannedId: midweek.id, workoutId: 'w1', date: midweek.date, entry }],
    });
    // The next import finds nothing left to do
    expect(imported(doc, input([], outcome.state)).doc).toEqual(doc);
  });

  it('takes the effort rating Health has by now when it already waits, and later ones', () => {
    const rated = (effort: number) => ({ efforts: [{ workoutId: 'w1', effort }] });
    const once = imported(
      recordedOnly(),
      input([], { treadmill: [waitingOn(midweek.date)], ...rated(3) }),
    );
    expect(logFor(planOf(once.doc), midweek.id)?.effort).toBe(3);
    const again = imported(once.doc, input([], { ...once.outcome.state, ...rated(5) }));
    expect(logFor(planOf(again.doc), midweek.id)?.effort).toBe(5);
  });

  it('that already waits moves its session to the day of the run, which can be undone', () => {
    const day = addDays(midweek.date, -1);
    const { doc, outcome } = imported(
      recordedOnly(day),
      input([], { treadmill: [waitingOn(day)] }),
    );
    const [moved] = outcome.moved;
    expect(moved?.fromDate).toBe(midweek.date);
    expect(logFor(planOf(doc), moved?.sessionId ?? '')).toMatchObject({ date: day, runId: 'w1' });
    expect(chainOf(doc).current.history[0]?.note).toMatchObject({ kind: 'movedToRunDay' });
    const undone = applyOperation(doc, make({ op: 'undo', args: { entryId: 'm1' } })).doc;
    expect(planOf(undone).weeks).toEqual(plan.weeks);
    expect(logFor(planOf(undone), midweek.id)).toMatchObject({ status: 'done', runId: 'w1' });
    const later = imported(undone, input([], { ...outcome.state, moveEntryId: 'm2' }));
    expect(later.doc).toEqual(undone);
  });

  it('that was unlinked by hand stays open, whether it was logged or still waited', () => {
    const treadmill = [waitingOn(midweek.date)];
    const unlink = make({ op: 'unlinkRun', args: { runId: 'w1' } });
    const waiting = { ...unlink, waiting: [midweek.id] };
    // The server can take the unlink of another device before an import that still names the run
    const open = applyOperation(recordedOnly(), waiting).doc;
    expect(logFor(planOf(imported(open, input([], { treadmill })).doc), midweek.id)).toBe(
      undefined,
    );
    const once = imported(recordedOnly(), input([], { treadmill }));
    const reopened = applyOperation(once.doc, unlink).doc;
    const again = imported(reopened, input([], once.outcome.state));
    expect(logFor(planOf(again.doc), midweek.id)).toBeUndefined();
    expect(again.outcome.state).toEqual({ fromWatch: [], treadmill: [] });
  });

  it('is not logged in record-only mode, for another plan, or once its run is gone', () => {
    const item = waitingOn(midweek.date);
    const left = (doc: TrainingDocument, args: Partial<ImportInput>) => {
      const after = imported(doc, input([], { treadmill: [item], ...args }));
      expect(logFor(planOf(after.doc), midweek.id)).toBeUndefined();
      return after.outcome.state.treadmill;
    };
    expect(left(recordedOnly(), { recordOnly: true })).toEqual([item]);
    const elsewhere = { ...item, planId: 'old' };
    expect(left(recordedOnly(), { treadmill: [elsewhere] })).toEqual([elsewhere]);
    expect(left(docOf(plan), {})).toEqual([item]);
  });

  it('is not logged when a copy of its run is linked to another session', () => {
    const other = runs.find((s) => s.date < TODAY && s.date !== midweek.date) as RunSession;
    const before = recordedOnly(other.date);
    const [run] = before.runs;
    if (run === undefined) throw new Error('expected a run');
    const copy = { ...recordOf('g1', run.end), start: run.start };
    const linked = [
      make({ op: 'recordRuns', args: { records: [{ ...copy, location: 'indoor' }] } }),
      make({
        op: 'logSession',
        args: {
          entry: {
            sessionId: other.id,
            date: other.date,
            status: 'done',
            where: 'outdoors',
            runId: 'g1',
          },
        },
      }),
    ].reduce((doc, op) => applyOperation(doc, op).doc, before);
    const item = waitingOn(other.date);
    const { doc, outcome } = imported(linked, input([], { treadmill: [item] }));
    expect(logFor(planOf(doc), midweek.id)).toBeUndefined();
    expect(outcome.state.treadmill).toEqual([item]);
  });

  it('keeps asking when the speeds of the waiting run count', () => {
    const args = input([
      { session: first, workoutId: 'w2', workout: watchWorkout(first, 'treadmill', 'km') },
    ]);
    const once = imported(docOf(plan), args);
    const again = imported(once.doc, input([], once.outcome.state));
    expect(again.doc.chain).toBe(once.doc.chain);
    expect(again.outcome.state).toEqual(once.outcome.state);
  });
});

describe('applyOperation: linkRun and unlinkRun', () => {
  const run = (id: string, date: IsoDate, over: Partial<RunRecord> = {}): RunRecord => ({
    ...recordOf(id, `${date}T12:00:00.000Z`),
    ...over,
  });
  const holding = (doc: TrainingDocument, ...records: RunRecord[]): TrainingDocument =>
    applyOperation(doc, make({ op: 'recordRuns', args: { records } })).doc;
  const start = (current: Plan = plan): TrainingDocument => ({
    ...docOf(current),
    chain: rebuildNext(newChainState(current, 'p1'), 'km'),
    fitness: fitnessAfter([], current, { kind: 'plan', planKind: current.request.kind }, TODAY),
  });
  type LinkArgs = Extract<OperationBody, { op: 'linkRun' }>['args'];
  const link = (sessionId: string, over: Partial<LinkArgs> = {}) =>
    make({ op: 'linkRun', args: { runId: 'r1', sessionId, moveEntryId: 'm1', ...over } });
  const unlink = (runId = 'r1') => make({ op: 'unlinkRun', args: { runId } });
  const applied = (doc: TrainingDocument, ...ops: Operation[]): TrainingDocument =>
    ops.reduce((d, op) => applyOperation(d, op).doc, doc);
  const planOf = (doc: TrainingDocument) => chainOf(doc).current.plan;
  const early = addDays(midweek.date, -1);
  const byHand = {
    sessionId: first.id,
    date: first.date,
    status: 'done' as const,
    where: 'outdoors' as const,
    effort: 4,
  };
  const refused = (field: string, doc: TrainingDocument, op: Operation): void => {
    let error: unknown;
    try {
      applyOperation(doc, op);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(InvalidRequestError);
    expect((error as InvalidRequestError).field).toBe(field);
  };

  it('logs the session and gives the run its planned name and shape', () => {
    const doc = holding(start(), run('r1', first.date, { effort: 6 }), run('r2', first.date));
    const { doc: after, outcome } = applyOperation(doc, link(first.id));
    expect(outcome).toEqual({ kind: 'none' });
    expect(logFor(planOf(after), first.id)).toEqual({ ...byHand, effort: 6, runId: 'r1' });
    expect(chainOf(after).current.history).toEqual([]);
    const [linked, other] = ['r1', 'r2'].map((id) => after.runs.find((r) => r.id === id));
    expect(linked?.planned).toMatchObject({ nameId: first.nameId, where: 'outdoors' });
    expect(linked?.planned?.shape?.length).toBeGreaterThan(0);
    expect(other).not.toHaveProperty('planned');
    expect(() => checkDocument(after)).not.toThrow();
  });

  it('gives the original document when an unmoved run is linked and unlinked', () => {
    const doc = holding(start(), run('r1', first.date));
    expect(applied(doc, link(first.id), unlink())).toEqual(doc);
  });

  it('keeps the typed treadmill speeds in the log and in the run', () => {
    const doc = holding(start(), run('r1', first.date, { location: 'indoor' }));
    const repKph = pacedReps(first, 'mi').map((r) => r.plannedKph);
    const after = applied(doc, link(first.id, { treadmill: { effort: 8, repKph, repUnit: 'mi' } }));
    expect(logFor(planOf(after), first.id)).toMatchObject({ effort: 8, repKph, repUnit: 'mi' });
    const planned = after.runs[0]?.planned;
    expect(planned).toMatchObject({ where: 'treadmill', repUnit: 'mi' });
    expect(planned?.reps.map((r) => r.kph)).toEqual(repKph);
  });

  it('moves the session to the day of the run, with an undo entry and its fitness cause', () => {
    const doc = { ...holding(start(), run('r1', early)), fitness: [] };
    const after = applied(doc, link(midweek.id));
    const note = {
      kind: 'movedToRunDay',
      session: midweek.nameId,
      fromDate: midweek.date,
      toDate: early,
    };
    expect(chainOf(after).current.history).toEqual([
      { id: 'm1', note, appliedAt: AT, before: plan },
    ]);
    expect(planOf(after).log).toEqual([
      expect.objectContaining({ date: early, status: 'done', runId: 'r1' }),
    ]);
    expect(after.runs[0]?.planned?.nameId).toBe(midweek.nameId);
    expect(after.fitness.map((e) => e.cause)).toEqual([{ kind: 'change', note, changeId: 'm1' }]);
  });

  it('keeps a session on its day when the run was done after the next plan took over', () => {
    const base = fixturePlans.baseOpenEnded;
    const takeover = '2026-12-28';
    const next = generatePlan({ ...base.request, startDate: takeover });
    const last = base.weeks
      .flatMap((w) => w.sessions)
      .find((s) => s.kind === 'run' && s.date === addDays(takeover, -1)) as RunSession;
    const doc = holding(docOf(base, next), run('r1', addDays(takeover, 1)));
    const after = applied(doc, link(last.id));
    expect(planOf(after).weeks).toEqual(base.weeks);
    expect(logFor(planOf(after), last.id)).toMatchObject({ date: last.date, runId: 'r1' });
    expect(chainOf(after).current.history).toEqual([]);
  });

  it('leaves a moved session on its new day after unlinking, until the move is undone', () => {
    const doc = holding(start(), run('r1', early));
    const open = applied(doc, link(midweek.id), unlink());
    expect(planOf(open)).not.toHaveProperty('log');
    expect(planOf(open).weeks).not.toEqual(plan.weeks);
    expect(open.runs).toEqual(doc.runs);
    const undone = applied(open, make({ op: 'undo', args: { entryId: 'm1' } }));
    expect(planOf(undone)).toEqual(plan);
  });

  it('refuses a move whose undo entry id is taken, and ignores the id without a move', () => {
    const goal = make({
      op: 'setGoalTime',
      args: { goalTimeS: 3000 },
      entry: { id: 'm1', note: { kind: 'goalTime', timeS: 3000 } },
    });
    const doc = applied(holding(start(), run('r1', early), run('r2', midweek.date)), goal);
    refused('moveEntryId', doc, link(midweek.id));
    const after = applied(doc, link(midweek.id, { runId: 'r2' }));
    expect(chainOf(after).current.history.map((e) => e.id)).toEqual(['m1']);
  });

  it('attaches the run to a hand-made log, which stays when unlinked', () => {
    const doc = holding(start(logSession(plan, byHand, TODAY)), run('r1', first.date));
    const after = applied(doc, link(first.id));
    expect(logFor(planOf(after), first.id)).toEqual({ ...byHand, runId: 'r1', runAttached: true });
    expect(after.runs[0]?.planned?.nameId).toBe(first.nameId);
    expect(applied(after, unlink())).toEqual(doc);
  });

  it('keeps a hand-made log whose effort was edited while a run was attached', () => {
    const doc = holding(start(logSession(plan, byHand, TODAY)), run('r1', first.date));
    const linked = applied(doc, link(first.id));
    const log = logFor(planOf(linked), first.id);
    if (log === undefined) throw new Error('expected a log');
    const edit = make({ op: 'logSession', args: { entry: { ...log, effort: 9 } } });
    const after = applied(linked, edit, unlink());
    expect(logFor(planOf(after), first.id)).toEqual({ ...byHand, effort: 9 });
  });

  it('drops the run and its marker from a hand-made log when the run is deleted', () => {
    const doc = holding(start(logSession(plan, byHand, TODAY)), run('r1', first.date));
    const remove = make({ op: 'deleteRuns', args: { ids: ['r1'] } });
    const after = applied(doc, link(first.id), remove);
    expect(logFor(planOf(after), first.id)).toEqual(byHand);
    expect(after.runs).toEqual([]);
  });

  it('keeps a hand-made log when the run the import attached to it is unlinked', () => {
    const doc = start(logSession(plan, byHand, TODAY));
    const { doc: attached } = imported(doc, input([{ session: first, workoutId: 'w1' }]));
    const after = applied(attached, unlink('w1'));
    expect(logFor(planOf(after), first.id)).toEqual(byHand);
    expect(after.runs[0]).not.toHaveProperty('planned');
  });

  it('opens the session of a run imported from the watch, which no later import logs again', () => {
    const args = input([{ session: first, workoutId: 'w1' }]);
    const once = imported(start(), args);
    const open = applied(once.doc, unlink('w1'));
    expect(planOf(open)).toEqual(plan);
    expect(open.runs.map((r) => [r.id, r.planned])).toEqual([['w1', undefined]]);
    // The phone forgets the sent workout once its run is handled
    const again = imported(open, {
      ...args,
      sent: {},
      ...once.outcome.state,
      efforts: [{ workoutId: 'w1', effort: 7 }],
    });
    expect(again.doc).toEqual(open);
    expect(again.outcome).toMatchObject({ logged: [], unlogged: [], handledWorkoutIds: ['w1'] });
    expect(again.outcome.state.fromWatch).toEqual([]);
  });

  it('refuses a run already linked in the current plan and leaves the document as it was', () => {
    const doc = applied(holding(start(), run('r1', first.date)), link(first.id));
    const copy = structuredClone(doc);
    refused('runId', doc, link(third.id, { moveEntryId: 'm2' }));
    expect(doc).toEqual(copy);
  });

  it('refuses a run linked in the plan a new one replaced', () => {
    const restarted = applied(
      holding(start(), run('r1', first.date)),
      link(first.id),
      make({ op: 'startPlan', args: { request: plan.request, id: 'p9', unit: 'km' } }),
    );
    expect(planOf(restarted)).not.toHaveProperty('log');
    expect(restarted.pastPlans).toHaveLength(1);
    expect([...linkedRunIds(restarted)]).toEqual(['r1']);
    refused('runId', restarted, link(first.id));
  });

  it('refuses a run linked in the plan that follows', () => {
    const next = logSession(plan, { ...byHand, runId: 'r1' }, TODAY);
    const doc = holding(docOf(plan, next), run('r1', first.date));
    expect([...linkedRunIds(doc)]).toEqual(['r1']);
    refused('runId', doc, link(first.id));
  });

  it('refuses a copy of a linked run, until that run is unlinked', () => {
    const from = { start: `${first.date}T11:30:00.000Z` };
    const doc = applied(
      holding(start(), run('r1', first.date, from), run('r2', first.date, from)),
      link(first.id),
    );
    const copy = link(second.id, { runId: 'r2', moveEntryId: 'm2' });
    refused('runId', doc, copy);
    expect(() => applyOperation(doc, copy)).toThrow('is a copy of a run linked to a session');
    const swapped = applied(doc, unlink(), link(first.id, { runId: 'r2' }));
    expect(logFor(planOf(swapped), first.id)).toMatchObject({ runId: 'r2' });
  });

  it('takes the planned name from the copies of an unlinked run too', () => {
    const doc = holding(start(), run('r1', first.date, { start: `${first.date}T11:00:00.000Z` }));
    const args = input([{ session: first, workoutId: 'w1' }]);
    const { doc: both } = imported(applied(doc, link(first.id)), args);
    expect(both.runs.map((r) => r.planned?.nameId)).toEqual([first.nameId, first.nameId]);
    const after = applied(both, unlink());
    expect(after.runs.map((r) => r.id).sort()).toEqual(['r1', 'w1']);
    for (const r of after.runs) expect(r).not.toHaveProperty('planned');
  });

  it('keeps the planned name of a copy that a past plan’s log names', () => {
    const from = { start: `${first.date}T11:00:00.000Z` };
    const restarted = applied(
      holding(start(), run('r1', first.date, from)),
      link(first.id),
      make({ op: 'startPlan', args: { request: plan.request, id: 'p9', unit: 'km' } }),
    );
    const args = input([{ session: first, workoutId: 'w1' }]);
    const { doc: both } = imported(restarted, args);
    expect(logFor(planOf(both), first.id)).toMatchObject({ runId: 'w1' });
    const names = applied(both, unlink('w1')).runs.map((r) => [r.id, r.planned?.nameId]);
    expect(Object.fromEntries(names)).toEqual({ r1: first.nameId, w1: undefined });
  });

  it('refuses to link a run the document does not hold', () => {
    refused('runId', start(), link(first.id));
  });

  it('refuses to link to a session waiting for its treadmill speeds', () => {
    const doc = holding(start(), run('r1', first.date));
    refused('sessionId', doc, { ...link(first.id), waiting: [first.id] });
  });

  it('refuses to unlink a run no log of the current plan points at', () => {
    refused('runId', holding(start(), run('r1', first.date)), unlink());
    refused('runId', start(), unlink('gone'));
  });
});

describe('applyOperation: runs and activities', () => {
  it('keeps the last record of a run sent twice in one request', () => {
    const one = recordOf('r1', '2026-12-08T07:30:00.000Z');
    const two = { ...one, distanceM: 6000 };
    const after = applyOperation(
      docOf(plan),
      make({ op: 'recordRuns', args: { records: [one, two] } }),
    ).doc;
    expect(after.runs.map((r) => [r.id, r.distanceM])).toEqual([['r1', 6000]]);
    expect(() => checkDocument(after)).not.toThrow();
  });

  it.each([
    [
      'twice in the found runs',
      (r: ImportInput['runs'][number]) => ({ runs: [r, r], unreadable: [] }),
    ],
    [
      'twice in the unreadable runs',
      (r: ImportInput['runs'][number]) => ({ runs: [], unreadable: [r, r] }),
    ],
    [
      'in the found and the unreadable runs',
      (r: ImportInput['runs'][number]) => ({ runs: [r], unreadable: [r] }),
    ],
  ])('imports a run %s as one run', (_name, lists) => {
    const [found] = input([{ session: first, workoutId: 'w1' }]).runs;
    if (found === undefined) throw new Error('expected a run');
    const args = input([], { recordOnly: true, ...lists(found) });
    const { doc: after } = imported(docOf(plan), args);
    expect(after.runs.map((r) => r.id)).toEqual(['w1']);
    expect(() => checkDocument(after)).not.toThrow();
  });

  it('records runs as summaries, newest end first, replacing equal ids', () => {
    const doc = {
      ...emptyDocument,
      runs: [
        summarize(recordOf('a', '2026-12-03T10:00:00.000Z')),
        summarize(recordOf('b', '2026-12-01T10:00:00.000Z')),
      ],
    };
    const newer = {
      ...recordOf('b', '2026-12-05T10:00:00.000Z'),
      distanceM: 8000,
      track: [{ t: 60, d: 200 }],
    };
    const after = applyOperation(
      doc,
      make({
        op: 'recordRuns',
        args: { records: [recordOf('c', '2026-12-02T10:00:00.000Z'), newer] },
      }),
    );
    expect(after.outcome).toEqual({ kind: 'none' });
    expect(after.doc.runs.map((r) => [r.id, r.distanceM])).toEqual([
      ['b', 8000],
      ['a', 5000],
      ['c', 5000],
    ]);
  });

  it('deleteRuns unlinks the runs in both plans and drops their summaries', () => {
    const { race, recovery } = raceChain();
    const raceRun = race.weeks.flatMap((w) => w.sessions).find((s) => s.kind === 'run');
    const recoveryRun = recovery.weeks.flatMap((w) => w.sessions).find((s) => s.kind === 'run');
    if (raceRun === undefined || recoveryRun === undefined) throw new Error('expected runs');
    const done = (sessionId: string, date: IsoDate, runId: string) => ({
      sessionId,
      date,
      status: 'done' as const,
      where: 'outdoors' as const,
      runId,
    });
    const built = rebuildNext(newChainState(race, 'p1'), 'km');
    const next = built.next?.plan as Plan;
    const chain = withNext(
      {
        ...built,
        current: {
          ...built.current,
          plan: logSession(race, done(raceRun.id, raceRun.date, 'w1'), raceRun.date),
        },
      },
      logSession(next, done(recoveryRun.id, recoveryRun.date, 'w2'), recoveryRun.date),
    );
    const doc: TrainingDocument = {
      ...emptyDocument,
      chain,
      unit: 'km',
      runs: ['w3', 'w2', 'w1'].map((id) => summarize(recordOf(id, '2026-12-01T10:00:00.000Z'))),
    };
    const { doc: after } = applyOperation(
      doc,
      make({ op: 'deleteRuns', args: { ids: ['w1', 'w2', 'w9'] } }),
    );
    const afterChain = chainOf(after);
    expect(logFor(afterChain.current.plan, raceRun.id)).toEqual({
      sessionId: raceRun.id,
      date: raceRun.date,
      status: 'done',
      where: 'outdoors',
    });
    expect(logFor(afterChain.next?.plan as Plan, recoveryRun.id)).not.toHaveProperty('runId');
    expect(after.runs.map((r) => r.id)).toEqual(['w3']);
  });

  it('deleteRuns of runs the document does not hold changes nothing', () => {
    const doc = docOf(plan);
    expect(applyOperation(doc, make({ op: 'deleteRuns', args: { ids: ['w9'] } })).doc).toBe(doc);
  });

  it('deleteRuns without a plan drops the summaries', () => {
    const doc = { ...emptyDocument, runs: [summarize(recordOf('w1', AT))] };
    const { doc: after } = applyOperation(doc, make({ op: 'deleteRuns', args: { ids: ['w1'] } }));
    expect(after).toEqual(emptyDocument);
  });

  describe('addRunDetails', () => {
    const track = [
      { t: 0, d: 0, hr: 120 },
      { t: 300, d: 1000, hr: 150 },
      { t: 540, d: 2000, hr: 160 },
    ];
    const steps = [
      { durationS: 300, distanceM: 1000 },
      { durationS: 240, distanceM: 1000 },
    ];
    const planned = {
      nameId: first.nameId,
      where: 'outdoors' as const,
      reps: [{ band: { minKph: 10, maxKph: 12 } }],
    };
    const listed: RunRecord = { ...recordOf('w1', AT), avgHr: 148, effort: 6, planned };
    const holding = (record: RunRecord): TrainingDocument => ({
      ...docOf(plan),
      runs: [summarize(recordOf('w2', AT)), summarize(record)],
    });
    const added = (
      doc: TrainingDocument,
      over: Partial<Extract<OperationBody, { op: 'addRunDetails' }>['args']> = {},
    ) =>
      applyOperation(
        doc,
        make({ op: 'addRunDetails', args: { runId: 'w1', steps, track, ...over } }),
      ).doc;

    it('gives a run its track, bests and steps, and keeps the rest', () => {
      const doc = holding(listed);
      const after = added(doc);
      expect(after.runs).toEqual([doc.runs[0], summarize({ ...listed, steps, track })]);
      expect(after.runs[1]).toMatchObject({
        planned,
        avgHr: 148,
        effort: 6,
        hasTrack: true,
        bests: [
          { distanceM: 1000, timeS: 240 },
          { distanceM: 1609.344, timeS: expect.any(Number) },
        ],
      });
      expect(after.chain).toBe(doc.chain);
      expect(() => checkDocument(after)).not.toThrow();
    });

    it('changes nothing when the run is gone or has a track', () => {
      const gone = docOf(plan);
      expect(added(gone)).toBe(gone);
      const tracked = holding({ ...listed, track: [{ t: 60, d: 200 }] });
      expect(added(tracked)).toBe(tracked);
    });

    it('keeps the steps the run has', () => {
      const own = [{ durationS: 540, distanceM: 2000 }];
      expect(added(holding({ ...listed, steps: own })).runs[1]).toMatchObject({
        steps: own,
        hasTrack: true,
      });
    });

    it('adds no steps from an empty list', () => {
      const run = added(holding(listed), { steps: [] }).runs[1];
      expect(run).toHaveProperty('hasTrack', true);
      expect(run).not.toHaveProperty('steps');
    });

    it('adds the steps of a run without curves, and nothing when it brings nothing new', () => {
      const doc = holding(listed);
      const withSteps = added(doc, { track: [] });
      expect(withSteps.runs[1]).toMatchObject({ steps, hasTrack: false, bests: [] });
      expect(added(withSteps, { track: [] })).toBe(withSteps);
      expect(added(doc, { steps: [], track: [] })).toBe(doc);
    });

    it('stay when another device lists the run again, in either order', () => {
      const list = make({ op: 'recordRuns', args: { records: [recordOf('w1', AT)] } });
      const detailed = added(holding(listed));
      expect(applyOperation(detailed, list).doc).toBe(detailed);
      const listedTwice = applyOperation(holding(listed), list).doc;
      expect(added(listedTwice).runs).toEqual(detailed.runs);
    });

    it('stay when a list with the run also has a new one', () => {
      const detailed = added(holding(listed));
      const records = [recordOf('w1', AT), recordOf('w3', AT)];
      const after = applyOperation(detailed, make({ op: 'recordRuns', args: { records } })).doc;
      expect(after.runs.find((r) => r.id === 'w1')).toBe(detailed.runs[1]);
      expect(after.runs.map((r) => r.id).sort()).toEqual(['w1', 'w2', 'w3']);
    });

    const withoutHr = track.map(({ t, d }) => ({ t, d }));

    it('fills the distance of a run that came without', () => {
      const run = added(holding({ ...listed, distanceM: 0 }), { track: [], distanceM: 2010 })
        .runs[1];
      expect(run).toMatchObject({ distanceM: 2010, steps, hasTrack: false, bests: [] });
    });

    it('keeps a distance the run has', () => {
      const doc = holding(listed);
      expect(added(doc, { steps: [], track: [], distanceM: 2010 })).toBe(doc);
    });

    it('fills no distance with 0', () => {
      const doc = holding({ ...listed, distanceM: 0 });
      expect(added(doc, { steps: [], track: [], distanceM: 0 })).toBe(doc);
    });

    it('fills the climb and the average heart rate only when the run has none', () => {
      const bare = holding(recordOf('w1', AT));
      const figures = { steps: [], track: [], ascentM: 40, avgHr: 150 };
      const filled = added(bare, figures);
      expect(filled.runs[1]).toEqual({ ...bare.runs[1], ascentM: 40, avgHr: 150 });
      expect(added(filled, { ...figures, ascentM: 50, avgHr: 160 })).toBe(filled);
    });

    it('fills what a run with a curve came without, and keeps its curve and bests', () => {
      const doc = holding({ ...recordOf('w1', AT), track: withoutHr });
      const faster = [
        { t: 0, d: 0 },
        { t: 200, d: 2000 },
      ];
      expect(added(doc, { track: faster, avgHr: 150 }).runs[1]).toEqual({
        ...doc.runs[1],
        steps,
        avgHr: 150,
      });
    });

    it('puts a curve with heart rate in place of one without', () => {
      const old = [
        { t: 0, d: 0 },
        { t: 400, d: 1000 },
      ];
      const doc = holding({ ...listed, steps, track: old });
      const args = { steps: [], track, replacesTrack: true } as const;
      const after = added(doc, args);
      expect(after.runs).toEqual([doc.runs[0], summarize({ ...listed, steps, track })]);
      expect(after.runs[1]?.bests).not.toEqual(doc.runs[1]?.bests);
      expect(trackToStore(doc, { runId: 'w1', ...args })).toBe(track);
    });

    it('keeps the curve without `replacesTrack`', () => {
      const doc = holding({ ...listed, track: withoutHr });
      const args = { steps: [], track, avgHr: 150 };
      expect(added(doc, args)).toBe(doc);
      expect(trackToStore(doc, { runId: 'w1', ...args })).toEqual([]);
    });

    it('keeps the curve when the one to replace it is empty', () => {
      const doc = holding({ ...listed, track: withoutHr });
      expect(added(doc, { steps: [], track: [], replacesTrack: true })).toBe(doc);
    });

    it('leaves the log, the link and an unlinked session alone', () => {
      const log = { date: first.date, status: 'done', where: 'outdoors' } as const;
      const linked = logSession(plan, { ...log, sessionId: first.id, runId: 'w1' }, TODAY);
      const record = { ...listed, distanceM: 0, track: withoutHr };
      for (const start of [linked, plan]) {
        const doc = { ...docOf(start), runs: [summarize(record)] };
        const before = structuredClone(doc);
        const after = added(doc, { distanceM: 2010, ascentM: 40, replacesTrack: true });
        expect(after.runs).toEqual([
          summarize({ ...record, distanceM: 2010, ascentM: 40, steps, track }),
        ]);
        expect(after.runs[0]?.planned).toEqual(planned);
        expect({ ...after, runs: before.runs }).toEqual(before);
      }
    });

    it('brings no deleted run back', () => {
      const doc = applyOperation(
        holding(listed),
        make({ op: 'deleteRuns', args: { ids: ['w1'] } }),
      ).doc;
      const args = { distanceM: 2010, ascentM: 40, avgHr: 150, replacesTrack: true } as const;
      expect(added(doc, args)).toBe(doc);
      expect(trackToStore(doc, { runId: 'w1', steps, track, ...args })).toEqual([]);
    });

    it('works out no bests for an indoor run', () => {
      const run = added(holding({ ...listed, location: 'indoor' })).runs[1];
      expect(run).toMatchObject({ hasTrack: true, bests: [] });
    });
  });

  it('records activities merged by id, newest first, and deletes them by id', () => {
    const doc = { ...emptyDocument, activities: [hike('a', '2026-12-03T10:00:00.000Z')] };
    const added = applyOperation(
      doc,
      make({
        op: 'recordActivities',
        args: {
          records: [hike('b', '2026-12-04T10:00:00.000Z'), hike('a', '2026-12-01T10:00:00.000Z')],
        },
      }),
    ).doc;
    expect(added.activities.map((a) => [a.id, a.end])).toEqual([
      ['b', '2026-12-04T10:00:00.000Z'],
      ['a', '2026-12-01T10:00:00.000Z'],
    ]);
    const removed = applyOperation(
      added,
      make({ op: 'deleteActivities', args: { ids: ['b', 'x'] } }),
    ).doc;
    expect(removed.activities.map((a) => a.id)).toEqual(['a']);
  });

  const withRun = {
    ...docOf(
      logSession(
        plan,
        { sessionId: first.id, date: first.date, status: 'done', where: 'outdoors', runId: 'w1' },
        TODAY,
      ),
    ),
    runs: [summarize(recordOf('w1', AT))],
    activities: [hike('a', AT)],
  };
  const openRun = {
    ...docOf(plan),
    runs: [summarize(recordOf('w1', `${first.date}T12:00:00.000Z`))],
  };
  const kinds: [string, TrainingDocument, OperationBody][] = [
    ['recordRuns', withRun, { op: 'recordRuns', args: { records: [recordOf('w2', AT)] } }],
    ['deleteRuns', withRun, { op: 'deleteRuns', args: { ids: ['w1'] } }],
    [
      'addRunDetails',
      withRun,
      { op: 'addRunDetails', args: { runId: 'w1', steps: [], track: [{ t: 60, d: 200 }] } },
    ],
    ['recordActivities', withRun, { op: 'recordActivities', args: { records: [hike('b', AT)] } }],
    ['deleteActivities', withRun, { op: 'deleteActivities', args: { ids: ['a'] } }],
    [
      'linkRun',
      openRun,
      { op: 'linkRun', args: { runId: 'w1', sessionId: first.id, moveEntryId: 'm1' } },
    ],
    ['unlinkRun', withRun, { op: 'unlinkRun', args: { runId: 'w1' } }],
    [
      'importRuns',
      docOf(plan),
      {
        op: 'importRuns',
        args: input([{ session: midweek, workoutId: 'w1', date: addDays(midweek.date, -1) }]),
      },
    ],
  ];

  it.each(kinds)('gives the same document twice for %s', (_name, start, body) => {
    const op = make(body);
    const once = applyOperation(start, op);
    expect(once.doc).not.toEqual(start);
    expect(once).toEqual(applyOperation(start, op));
    expect(applyOperation(start, JSON.parse(JSON.stringify(op)))).toEqual(once);
  });
});
