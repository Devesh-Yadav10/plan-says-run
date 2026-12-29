import { activitySuggestion, countedRuns, isTakenOver, logFor } from '@plansays/engine';
import type { ActivityRecord, IsoDate, Plan, RunRecord, RunSession } from '@plansays/engine';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument, linkedRunIds } from './document.js';
import type { TrainingDocument } from './document.js';
import {
  DAYS,
  HEALTH,
  RUNS,
  TODAY,
  TRACK,
  after,
  copyOn,
  inputOf,
  made,
  runOn,
  strengthOn,
  takeOverBody,
  takenOver,
} from './takeovers.test-helpers.js';
import type { ImportInput, ImportOutcome } from './runImport.js';

const planOf = (d: TrainingDocument): Plan => {
  if (d.chain === undefined) throw new Error('expected a plan');
  return d.chain.current.plan;
};
const DAY = '2026-12-10';
const loggedRun = (d: TrainingDocument) => planOf(d).log?.find((l) => l.date === DAY);
const record = (doc: TrainingDocument, records: readonly RunRecord[]) =>
  after(doc, { op: 'recordRuns', args: { records } });

// Run and copy as each source writes them: with a curve, or only the figures of a list
const SOURCES = [
  ['Apple Health', copyOn(DAY)],
  [
    'Health Connect',
    copyOn(DAY, { source: { bundleId: 'com.example.watch', app: 'A watch app' } }),
  ],
  [
    'intervals.icu',
    copyOn(DAY, {
      id: 'intervals-1',
      source: { bundleId: 'icu.intervals', app: 'intervals.icu' },
      start: `${DAY}T06:00:00.000Z`,
      end: `${DAY}T06:41:00.000Z`,
    }),
  ],
] as const;

const importOf = (run: RunRecord): ImportInput => {
  const found: ImportInput['runs'][number] = {
    workoutId: run.id,
    source: { bundleId: run.source.bundleId, name: 'app' in run.source ? run.source.app : 'x' },
    start: run.start,
    end: run.end,
    indoor: false,
    distanceM: run.distanceM,
    movingS: run.movingS,
    elapsedS: run.elapsedS,
    steps: [],
    track: run.track,
    date: run.date,
  };
  return {
    runs: [found],
    unreadable: [],
    sent: {},
    recordOnly: false,
    fromWatch: [],
    treadmill: [],
    efforts: [],
    moveEntryId: 'm1',
  };
};

describe.each(SOURCES)('a run that %s has too', (_, copy) => {
  const isOnce = (doc: TrainingDocument, best: string) => {
    expect(countedRuns(doc.runs).filter((r) => r.date === DAY)).toEqual([
      expect.objectContaining({ id: best }),
    ]);
    expect(loggedRun(doc)).toMatchObject({ status: 'done', runId: best });
    const named = doc.runs.filter((r) => r.date === DAY && r.planned !== undefined);
    expect(named.map((r) => r.id)).toEqual([best]);
  };

  it('is one run when it was there before the import', () => {
    const before = record(emptyDocument, [copy]);
    isOnce(after(record(before, RUNS), takeOverBody()), copy.id);
  });

  it('is one run when it comes after the import', () => {
    isOnce(record(takenOver, [copy]), copy.id);
  });

  it('is one run when the import of the phone brings it, and says nothing about it', () => {
    const op = made({ op: 'importRuns', args: importOf(copy) });
    const { doc, outcome } = applyOperation(takenOver, op);
    isOnce(doc, copy.id);
    const { imported, unlogged, newTreadmill } = outcome as ImportOutcome;
    expect([imported, unlogged, newTreadmill]).toEqual([[], [], []]);
  });

  it('is one run when its curve comes later', () => {
    const listed = record(takenOver, [{ ...copy, track: [] }]);
    isOnce(listed, `runna-${DAY}`);
    const args = { runId: copy.id, steps: [], track: TRACK };
    isOnce(after(listed, { op: 'addRunDetails', args }), copy.id);
  });

  it('leaves the session done with the other one when one is deleted', () => {
    const both = record(takenOver, [copy]);
    const without = (doc: TrainingDocument, id: string) =>
      after(doc, { op: 'deleteRuns', args: { ids: [id] } });
    isOnce(without(both, copy.id), `runna-${DAY}`);
    isOnce(without(both, `runna-${DAY}`), copy.id);
    const neither = without(without(both, copy.id), `runna-${DAY}`);
    expect(loggedRun(neither)).toMatchObject({ status: 'done' });
    expect(loggedRun(neither)?.runId).toBeUndefined();
  });

  it('comes back to its session when a deleted run is imported again', () => {
    const gone = after(takenOver, { op: 'deleteRuns', args: { ids: [`runna-${DAY}`] } });
    const doc = after(record(gone, RUNS), takeOverBody(inputOf(), { entryId: 'e2' }));
    isOnce(doc, `runna-${DAY}`);
    expect(planOf(doc).weeks).toEqual(planOf(takenOver).weeks);
  });
});

it('takes a workout over once when its run is linked to a session of ours', () => {
  const ours = planOf(takenOver)
    .weeks.flatMap((w) => w.sessions)
    .find((s): s is RunSession => s.kind === 'run' && !isTakenOver(s) && s.date > TODAY);
  if (ours === undefined) throw new Error('no run ahead');
  const copy = copyOn(ours.date);
  const ran = after(
    record(takenOver, [copy]),
    {
      op: 'linkRun',
      args: { runId: copy.id, sessionId: ours.id, moveEntryId: 'm1' },
    },
    ours.date,
  );
  // Runna dates it to the day before, as it ended around midnight there
  const file = [...RUNS, { ...runOn(ours.date), date: TODAY }];
  const doc = after(
    after(ran, { op: 'recordRuns', args: { records: file } }, ours.date),
    takeOverBody(inputOf(file), { entryId: 'e2' }),
    ours.date,
  );
  const logs = planOf(doc).log?.filter((l) => l.date >= TODAY);
  expect(logs).toEqual([expect.objectContaining({ sessionId: ours.id, runId: copy.id })]);
});

it('may link a run that a past plan holds', () => {
  const doc = after(
    record(takenOver, RUNS),
    takeOverBody(inputOf(RUNS, { sourceId: 'w-2' }), { id: 't-2' }),
  );
  expect(doc.pastPlans.map((p) => p.id)).toEqual(['taken-1']);
  expect(planOf(doc).log).toEqual(planOf(takenOver).log);
  expect(linkedRunIds(doc).size).toBe(RUNS.length);
});

it('is the run planned for its day also when the file brought it first', () => {
  const [session] = planOf(takenOver)
    .weeks.flatMap((w) => w.sessions)
    .filter((s): s is RunSession => s.kind === 'run' && !isTakenOver(s));
  if (session === undefined) throw new Error('no run');
  const length = {
    distanceM: session.estimatedDistanceM ?? 8000,
    movingS: session.estimatedDurationS,
  };
  const copy = copyOn(session.date, { ...length, track: [] });
  const fromFile = record(takenOver, [runOn(session.date, length)]);
  const doc = after(fromFile, { op: 'importRuns', args: importOf(copy) }, session.date);
  expect(logFor(planOf(doc), session.id)).toMatchObject({ status: 'done', runId: copy.id });
});

it('links a session of ours to the copy that is left, too', () => {
  const [session] = planOf(takenOver)
    .weeks.flatMap((w) => w.sessions)
    .filter((s): s is RunSession => s.kind === 'run' && !isTakenOver(s));
  if (session === undefined) throw new Error('no run');
  const [first, second] = [copyOn(session.date), copyOn(session.date, { id: 'copy-2' })];
  const linked = after(
    record(takenOver, [first, second]),
    {
      op: 'linkRun',
      args: { runId: first.id, sessionId: session.id, moveEntryId: 'm1' },
    },
    session.date,
  );
  const doc = after(linked, { op: 'deleteRuns', args: { ids: [first.id] } }, session.date);
  expect(logFor(planOf(doc), session.id)).toMatchObject({ runId: 'copy-2', status: 'done' });
  expect(doc.runs.find((r) => r.id === 'copy-2')?.planned).toBeDefined();
});

describe('another workout that two apps bring', () => {
  const imported = strengthOn(DAY);
  const health = strengthOn(DAY, {
    id: 'health-s',
    source: HEALTH,
    start: `${DAY}T17:01:00.000Z`,
    end: `${DAY}T17:44:00.000Z`,
    avgHr: 110,
  });
  const recorded = (...batches: readonly (readonly ActivityRecord[])[]) =>
    batches.reduce(
      (doc, records) => after(doc, { op: 'recordActivities', args: { records } }),
      emptyDocument,
    ).activities;

  it('is there once, as Health has it, in both orders and in one go', () => {
    expect(recorded([imported], [health])).toEqual([health]);
    expect(recorded([health], [imported])).toEqual([health]);
    expect(recorded([imported, health])).toEqual([health]);
    expect(recorded([health, imported])).toEqual([health]);
  });

  it('leaves workouts of Health and those at another time alone', () => {
    const second = { ...health, id: 'health-2' };
    expect(recorded([health], [second])).toHaveLength(2);
    const evening = strengthOn(DAY, { start: `${DAY}T19:00:00.000Z`, end: `${DAY}T19:45:00.000Z` });
    expect(recorded([health], [evening])).toHaveLength(2);
    expect(recorded([imported], [imported])).toEqual([imported]);
  });

  it('gives no advice for the run beside it', () => {
    const plan = planOf(takenOver);
    const day = plan.weeks
      .flatMap((w) => w.sessions)
      .find((s) => s.date > TODAY && s.kind === 'run');
    if (day === undefined) throw new Error('no run ahead');
    const long = { ...strengthOn(day.date), type: 'hike' as const, durationS: 6 * 3600 };
    const suggest = (a: ActivityRecord) => activitySuggestion(plan, [a], {}, day.date, []);
    expect(suggest({ ...long, id: 'health-3', source: HEALTH })).toBeDefined();
    expect(suggest(long)).toBeUndefined();
  });
});

// One recording of two workouts, or copies that each have a session
describe('two sessions of one run', () => {
  const day = DAYS.at(-1) as IsoDate;
  const at = (id: string, from: string, to: string) =>
    runOn(day, {
      id,
      start: `${day}T${from}:00.000Z`,
      end: `${day}T${to}:00.000Z`,
      distanceM: 4000,
      movingS: 1200,
      elapsedS: 1200,
    });
  const parts = [at('runna-a', '06:00', '06:20'), at('runna-b', '06:20', '06:40')];
  const recorded = after(emptyDocument, { op: 'recordRuns', args: { records: parts } });
  const both = after(recorded, takeOverBody(inputOf(parts)));
  const linkedIds = (doc: TrainingDocument) =>
    (doc.chain?.current.plan.log ?? []).flatMap((l) => l.runId ?? []);
  const whole = copyOn(day);

  it('never name the same run', () => {
    expect(linkedIds(both)).toHaveLength(2);
    const doc = after(both, { op: 'recordRuns', args: { records: [whole] } });
    expect(new Set(linkedIds(doc)).size).toBe(2);
    expect(checkDocument(doc)).toEqual(doc);
  });

  it('never name the same run after the others are deleted', () => {
    const doc = after(both, { op: 'recordRuns', args: { records: [whole] } });
    const ids = ['runna-a', 'runna-b'];
    const left = after(doc, { op: 'deleteRuns', args: { ids } });
    expect(linkedIds(left)).toEqual([whole.id]);
    expect(checkDocument(left)).toEqual(left);
  });
});
