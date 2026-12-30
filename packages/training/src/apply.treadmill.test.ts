import {
  countsForPaceCheck,
  logFor,
  logSession,
  pacedReps,
  plannedSteps,
  watchWorkout,
} from '@plansays/engine';
import type { IsoDate, Plan, RunSession, SessionLog, TreadmillResult } from '@plansays/engine';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { TrainingDocument } from './document.js';
import { makeOperation } from './operation.js';
import type { OperationBody } from './operation.js';
import { parseOperation } from './parse.js';
import { newChainState } from './plan.js';
import { fixturePlans } from './plans.test-helpers.js';
import type { FoundRun, ImportInput, ImportOutcome } from './runImport.js';

const plan = fixturePlans.benchmark;
const runs = plan.weeks.flatMap((w) => w.sessions).filter((s): s is RunSession => s.kind === 'run');
const intervals = runs.find(
  (s) => countsForPaceCheck(s) && pacedReps(s, 'km').length > 2,
) as RunSession;
const planned = pacedReps(intervals, 'km').map((r) => r.plannedKph);
const easy = runs.find(
  (s) => !countsForPaceCheck(s) && new Date(`${s.date}T00:00:00Z`).getUTCDay() !== 1,
) as RunSession;
const TODAY = (intervals.date > easy.date ? intervals : easy).date;
const AT = `${TODAY}T18:00:00.000Z`;

const dayBefore = (d: IsoDate): IsoDate => {
  const date = new Date(`${d}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

// The steps as our watch app ends them, with every rep at `kph`. reps: how many of them were run
function resultOf(session: RunSession, kph = 11.8, reps = Infinity): TreadmillResult {
  const steps: { durationS: number; distanceM: number }[] = [];
  let rep = 0;
  for (const step of plannedSteps(session)) {
    const isPaced = step.kind === 'run' && step.target.pace !== undefined;
    if (isPaced && ++rep > reps) break;
    const mps = (isPaced ? kph : 6) / 3.6;
    const { goal } = step;
    const distanceM =
      goal.type === 'distance' ? goal.metres : goal.type === 'time' ? goal.seconds * mps : 1000;
    steps.push({ durationS: distanceM / mps, distanceM });
  }
  return { plannedId: session.id, unit: 'km', steps, isComplete: reps === Infinity };
}

const foundRun = (
  session: RunSession,
  over: Partial<FoundRun & { date: IsoDate }> = {},
): FoundRun & { date: IsoDate } => {
  const date = over.date ?? session.date;
  return {
    workoutId: 'w1',
    source: { bundleId: 'run.plansays.watch', name: 'Plan Says Run' },
    start: `${date}T11:00:00.000Z`,
    end: `${date}T12:00:00.000Z`,
    indoor: true,
    distanceM: 8000,
    movingS: 2500,
    elapsedS: 2600,
    steps: [],
    track: [],
    treadmill: resultOf(session),
    ...over,
    date,
  };
};

const input = (found: ImportInput['runs'], over: Partial<ImportInput> = {}): ImportInput => ({
  runs: found,
  unreadable: [],
  sent: {},
  recordOnly: false,
  fromWatch: [],
  treadmill: [],
  efforts: [],
  moveEntryId: 'm1',
  ...over,
});

const docOf = (current: Plan): TrainingDocument => ({
  ...emptyDocument,
  chain: newChainState(current, 'p1'),
  unit: 'km',
});
const doc = docOf(plan);
const planOf = (d: TrainingDocument): Plan => {
  if (d.chain === undefined) throw new Error('expected a plan');
  return d.chain.current.plan;
};
const applied = (d: TrainingDocument, body: OperationBody) =>
  applyOperation(d, makeOperation(body, { today: TODAY, at: AT }, [])).doc;

// As the server takes it: read from JSON, with the same result as on the phone
function imported(
  before: TrainingDocument,
  args: ImportInput,
): { doc: TrainingDocument; outcome: ImportOutcome } {
  const op = makeOperation({ op: 'importRuns', args }, { today: TODAY, at: AT }, []);
  const { doc: after, outcome } = applyOperation(before, op);
  if (outcome.kind !== 'import') throw new Error('expected an import outcome');
  const onServer = applyOperation(
    before,
    parseOperation(JSON.parse(JSON.stringify(op)) as unknown, TODAY),
  );
  expect(onServer.doc).toEqual(after);
  expect(() => checkDocument(JSON.parse(JSON.stringify(after)))).not.toThrow();
  return { doc: after, outcome };
}
const rated = (outcome: ImportOutcome, effort: number) =>
  input([], { ...outcome.state, efforts: [{ workoutId: 'w1', effort }] });

const speeds = { repKph: planned.map(() => 11.8), isComplete: true };
const waitingItem = {
  planId: 'p1',
  plannedId: intervals.id,
  date: intervals.date,
  workoutId: 'w1',
};
const doneOnTreadmill = {
  sessionId: intervals.id,
  date: intervals.date,
  status: 'done',
  where: 'treadmill',
  runId: 'w1',
  effort: 7,
  repKph: speeds.repKph,
};

describe('a run of our watch app', () => {
  it('logs an easy run by its session, with no sent workout, and its record says so', () => {
    const { doc: after, outcome } = imported(doc, input([foundRun(easy)]));
    expect(logFor(planOf(after), easy.id)).toEqual({
      sessionId: easy.id,
      date: easy.date,
      status: 'done',
      where: 'treadmill',
      runId: 'w1',
    });
    expect(outcome.handledWorkoutIds).toEqual(['w1']);
    expect(after.runs[0]).toMatchObject({
      distanceFrom: 'speed',
      location: 'indoor',
      steps: resultOf(easy).steps,
      planned: { nameId: easy.nameId, where: 'treadmill' },
    });
    expect(logFor(planOf(imported(after, rated(outcome, 3)).doc), easy.id)?.effort).toBe(3);
  });

  it('logs intervals with an effort with their speeds, also in the run', () => {
    const { doc: after, outcome } = imported(doc, input([foundRun(intervals, { effort: 7 })]));
    expect(logFor(planOf(after), intervals.id)).toEqual(doneOnTreadmill);
    expect(after.runs[0]?.planned?.reps.map((r) => r.kph)).toEqual(speeds.repKph);
    expect(outcome.newTreadmill).toEqual([]);
  });

  it('takes the effort from the ratings when the run came without it', () => {
    const efforts = [{ workoutId: 'w1', effort: 7 }];
    const { doc: after, outcome } = imported(doc, input([foundRun(intervals)], { efforts }));
    expect(logFor(planOf(after), intervals.id)).toEqual(doneOnTreadmill);
    expect(outcome.newTreadmill).toEqual([]);
  });

  it('waits with its speeds for the effort, and is logged when that comes', () => {
    const once = imported(doc, input([foundRun(intervals)]));
    expect(logFor(planOf(once.doc), intervals.id)).toBeUndefined();
    expect(once.outcome.state.treadmill).toEqual([{ ...waitingItem, speeds }]);
    expect(once.outcome.newTreadmill).toHaveLength(1);

    const still = imported(once.doc, input([], once.outcome.state));
    expect(still.outcome.state).toEqual(once.outcome.state);
    expect(still.doc.chain).toBe(once.doc.chain);

    const { doc: after, outcome } = imported(once.doc, rated(once.outcome, 7));
    expect(logFor(planOf(after), intervals.id)).toEqual(doneOnTreadmill);
    expect(outcome.state.treadmill).toEqual([]);
    expect(outcome.imported).toEqual([]);
    expect(after.runs[0]?.planned?.reps.map((r) => r.kph)).toEqual(speeds.repKph);
    // A rating changed later still counts
    expect(logFor(planOf(imported(after, rated(outcome, 5)).doc), intervals.id)?.effort).toBe(5);
  });

  it('keeps waiting when a rep was not run, also with an effort', () => {
    const treadmill = resultOf(intervals, 11.8, 2);
    const once = imported(doc, input([foundRun(intervals, { treadmill })]));
    const [item] = once.outcome.state.treadmill;
    expect(item?.speeds).toEqual({
      repKph: [11.8, 11.8, ...planned.slice(2)],
      isComplete: false,
    });
    const after = imported(once.doc, rated(once.outcome, 7));
    expect(logFor(planOf(after.doc), intervals.id)).toBeUndefined();
    expect(after.outcome.state.treadmill).toEqual([{ ...item, effort: 7 }]);
  });

  it('waits without speeds when its steps are not those of the session', () => {
    const treadmill = { ...resultOf(easy), plannedId: intervals.id };
    const { outcome } = imported(doc, input([foundRun(intervals, { treadmill, effort: 7 })]));
    expect(outcome.state.treadmill).toEqual([{ ...waitingItem, effort: 7 }]);
  });

  it('leaves an item that waited before without speeds as it is', () => {
    const records = imported(doc, input([foundRun(intervals)])).doc;
    const treadmill = [{ ...waitingItem, effort: 6 }];
    const { doc: after, outcome } = imported(records, input([], { treadmill }));
    expect(outcome.state.treadmill).toEqual(treadmill);
    expect(after.chain).toBe(records.chain);
  });

  it('keeps waiting when the effort comes but its speeds do not fit the session', () => {
    const { doc: records } = imported(doc, input([foundRun(intervals)]));
    const waits = (repKph: number[]) =>
      input([], {
        treadmill: [{ ...waitingItem, speeds: { repKph, isComplete: true } }],
        efforts: [{ workoutId: 'w1', effort: 7 }],
      });
    // The session got another number of reps since
    const changed = imported(records, waits([11.8]));
    expect(changed.doc.chain).toBe(records.chain);
    expect(changed.outcome.state.treadmill).toHaveLength(1);
    expect(changed.outcome.warnings).toEqual([]);
    // Speeds no log takes
    const refused = imported(records, waits(planned.map(() => 99)));
    expect(refused.doc.chain).toBe(records.chain);
    expect(refused.outcome.state.treadmill).toHaveLength(1);
    expect(refused.outcome.warnings).toEqual([expect.stringContaining('w1')]);
  });

  it('lets no copy from another app take another session when its own is gone', () => {
    const treadmill = { ...resultOf(easy), plannedId: '2020-01-01-run-0' };
    const copy = {
      ...foundRun(easy, {
        workoutId: 'g1',
        source: { bundleId: 'icu.intervals.garmin_connect', name: 'Garmin' },
        distanceM: easy.estimatedDistanceM ?? 8000,
      }),
    };
    delete (copy as { treadmill?: TreadmillResult }).treadmill;
    const { doc: after } = imported(doc, input([copy, foundRun(easy, { treadmill })]));
    expect(planOf(after).log ?? []).toEqual([]);
  });

  it('is only linked to a session logged by hand before', () => {
    const byHand: SessionLog = {
      sessionId: easy.id,
      date: easy.date,
      status: 'done',
      where: 'outdoors',
      effort: 2,
    };
    const { doc: after } = imported(
      docOf(logSession(plan, byHand, TODAY)),
      input([foundRun(easy, { effort: 7 })]),
    );
    expect(logFor(planOf(after), easy.id)).toEqual({ ...byHand, runId: 'w1', runAttached: true });
  });

  it('is recorded and not logged when its session is gone', () => {
    const treadmill = { ...resultOf(easy), plannedId: '2020-01-01-run-0' };
    const { doc: after, outcome } = imported(doc, input([foundRun(easy, { treadmill })]));
    expect(after.chain).toBe(doc.chain);
    expect(outcome.unlogged).toEqual([{ workoutId: 'w1', date: easy.date }]);
    expect(after.runs[0]).toMatchObject({ id: 'w1', distanceFrom: 'speed' });
    expect(after.runs[0]).not.toHaveProperty('planned');
  });

  it('changes nothing when it is read again, also after it was unlinked', () => {
    const args = input([foundRun(easy)]);
    const once = imported(doc, args);
    const again = imported(once.doc, args);
    expect(again.doc).toEqual(once.doc);
    expect(again.outcome).toMatchObject({ handledWorkoutIds: ['w1'], imported: [], records: [] });

    const open = applied(once.doc, { op: 'unlinkRun', args: { runId: 'w1' } });
    const reread = imported(open, args);
    expect(logFor(planOf(reread.doc), easy.id)).toBeUndefined();
    expect(reread.outcome.handledWorkoutIds).toEqual(['w1']);
  });

  it('waits on every phone that reads it, until one of them logs it', () => {
    const args = input([foundRun(intervals)]);
    const onPhone = imported(doc, args);
    const onPad = imported(onPhone.doc, args);
    expect(onPad.outcome.state).toEqual(onPhone.outcome.state);
    expect(onPad.doc).toEqual(onPhone.doc);

    const rated = { ...onPhone.outcome.state, efforts: [{ workoutId: 'w1', effort: 7 }] };
    const logged = imported(onPhone.doc, input([], rated)).doc;
    const later = imported(logged, input([], onPad.outcome.state));
    expect(later.doc).toEqual(logged);
    expect(imported(logged, args).outcome.state.treadmill).toEqual([]);
  });

  it('moves its session to the day of the run, which can be undone', () => {
    const date = dayBefore(easy.date);
    const { doc: after, outcome } = imported(doc, input([foundRun(easy, { date })]));
    expect(outcome.moved).toMatchObject([{ fromDate: easy.date }]);
    expect(planOf(after).log).toMatchObject([{ date, runId: 'w1' }]);
    const undone = applied(after, { op: 'undo', args: { entryId: 'm1' } });
    expect(planOf(undone).weeks).toEqual(plan.weeks);
    expect(logFor(planOf(undone), easy.id)).toMatchObject({ runId: 'w1', where: 'treadmill' });
  });

  describe('done twice for one session', () => {
    // Ended by mistake after 20 s
    const falseStart = (session: RunSession, workoutId = 'w0') => {
      const [step] = resultOf(session).steps;
      return foundRun(session, {
        workoutId,
        start: `${session.date}T10:00:00.000Z`,
        end: `${session.date}T10:00:20.000Z`,
        distanceM: 40,
        movingS: 20,
        elapsedS: 20,
        treadmill: {
          ...resultOf(session),
          steps: [{ ...step, durationS: 20, distanceM: 40 }],
          isComplete: false,
        },
      });
    };

    it('keeps the whole run when a false start comes later', () => {
      const once = imported(doc, input([foundRun(intervals, { effort: 7 })]));
      const later = imported(once.doc, input([falseStart(intervals)], once.outcome.state));
      expect(logFor(planOf(later.doc), intervals.id)).toEqual(doneOnTreadmill);
      expect(later.outcome.state.treadmill).toEqual([]);
      expect(later.doc.runs.map((r) => r.id).sort()).toEqual(['w0', 'w1']);

      const easyOnce = imported(doc, input([foundRun(easy, { effort: 3 })]));
      const easyLater = imported(easyOnce.doc, input([falseStart(easy)], easyOnce.outcome.state));
      expect(logFor(planOf(easyLater.doc), easy.id)).toMatchObject({ runId: 'w1', effort: 3 });
    });

    it('keeps the whole run waiting when a false start comes later', () => {
      const once = imported(doc, input([foundRun(intervals)]));
      const later = imported(once.doc, input([falseStart(intervals)], once.outcome.state));
      expect(later.outcome.state).toEqual(once.outcome.state);
    });

    it('takes the whole run in place of an earlier false start', () => {
      const waits = imported(doc, input([falseStart(intervals)]));
      const whole = input([foundRun(intervals)], waits.outcome.state);
      expect(imported(waits.doc, whole).outcome.state.treadmill).toEqual([
        { ...waitingItem, speeds },
      ]);

      const done = imported(doc, input([falseStart(easy)]));
      expect(logFor(planOf(done.doc), easy.id)?.runId).toBe('w0');
      const after = imported(done.doc, input([foundRun(easy)], done.outcome.state)).doc;
      expect(logFor(planOf(after), easy.id)?.runId).toBe('w1');
      expect(after.runs.find((r) => r.id === 'w0')).not.toHaveProperty('planned');
    });

    it('takes the whole run when both come in at once, in either order', () => {
      for (const flip of [false, true]) {
        const both = (session: RunSession) => {
          const pair = [falseStart(session), foundRun(session)];
          return imported(doc, input(flip ? pair.reverse() : pair));
        };
        expect(both(intervals).outcome.state.treadmill).toEqual([{ ...waitingItem, speeds }]);
        const { doc: after, outcome } = both(easy);
        expect(logFor(planOf(after), easy.id)?.runId).toBe('w1');
        expect([...outcome.handledWorkoutIds].sort()).toEqual(['w0', 'w1']);
      }
    });

    it('leaves a session logged with the Workout app to its longer run', () => {
      const sent = { p9: { plannedId: easy.id, workout: watchWorkout(easy, 'outdoor', 'km') } };
      const run = { ...foundRun(easy, { workoutId: 'o1', indoor: false }), planId: 'p9' };
      delete (run as { treadmill?: TreadmillResult }).treadmill;
      const once = imported(doc, input([run], { sent }));
      const later = imported(once.doc, input([falseStart(easy)], once.outcome.state));
      expect(logFor(planOf(later.doc), easy.id)?.runId).toBe('o1');
    });
  });

  it('needs no sent record, and forgets the workout sent for the same session', () => {
    const unreadable = imported(doc, input([foundRun(easy)], { sent: 'unreadable' }));
    expect(logFor(planOf(unreadable.doc), easy.id)).toMatchObject({ runId: 'w1' });
    expect(unreadable.outcome.waiting).toBe(false);
    const sent = { p9: { plannedId: easy.id, workout: watchWorkout(easy, 'outdoor', 'km') } };
    expect(imported(doc, input([foundRun(easy)], { sent })).outcome.handledPlanIds).toEqual(['p9']);
  });

  it('is only recorded in record-only mode', () => {
    const { doc: after, outcome } = imported(doc, input([foundRun(easy)], { recordOnly: true }));
    expect(after.chain).toBe(doc.chain);
    expect(after.runs[0]).toMatchObject({ id: 'w1', distanceFrom: 'speed' });
    expect(outcome.unlogged).toEqual([]);
  });

  it('is logged in place of its copy from another app, in either order', () => {
    const { treadmill, ...copy } = foundRun(easy, {
      workoutId: 'g1',
      source: { bundleId: 'icu.intervals.garmin_connect', name: 'Garmin' },
      distanceM: easy.estimatedDistanceM ?? 8000,
    });
    expect(treadmill).toBeDefined();
    const together = imported(doc, input([copy, foundRun(easy)]));
    expect(planOf(together.doc).log).toMatchObject([{ runId: 'w1' }]);
    const before = imported(doc, input([copy]));
    expect(planOf(before.doc).log).toMatchObject([{ runId: 'g1' }]);
    const after = imported(before.doc, input([foundRun(easy)], before.outcome.state));
    expect(planOf(after.doc).log).toMatchObject([{ runId: 'w1' }]);
    expect(after.doc.runs.find((r) => r.id === 'g1')).not.toHaveProperty('planned');
  });

  it('keeps its record when Health calls it an outdoor run, or a step was skipped', () => {
    const result = resultOf(easy);
    const treadmill = {
      ...result,
      steps: [...result.steps, { durationS: 0, distanceM: 0 }],
      isComplete: false,
    };
    const { doc: after } = imported(doc, input([foundRun(easy, { indoor: false, treadmill })]));
    expect(after.runs[0]).toMatchObject({ location: 'indoor', steps: result.steps });
    expect(after.runs[0]).toHaveProperty('planned');
  });
});
