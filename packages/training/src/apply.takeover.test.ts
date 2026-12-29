import { InvalidRequestError, isTakenOver, logFor } from '@plansays/engine';
import type { IsoDate, Plan, PlanRequest, RunSession } from '@plansays/engine';
import { applyOperation } from './apply.js';
import { checkDocument } from './check.js';
import { emptyDocument } from './document.js';
import type { TrainingDocument } from './document.js';
import { fingerprint } from './fingerprint.js';
import type { ChainState } from './plan.js';
import { doneFor, previewTakeover } from './takeover.js';
import {
  DAYS,
  RUNS,
  TODAY,
  addDays,
  after,
  benchmark,
  copyOn,
  inputOf,
  made,
  runOn,
  strengthOn,
  takeOverBody,
  takenOver,
  withRunna,
} from './takeovers.test-helpers.js';

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const chainOf = (d: TrainingDocument): ChainState => {
  if (d.chain === undefined) throw new Error('expected a plan');
  return d.chain;
};
const planOf = (d: TrainingDocument): Plan => chainOf(d).current.plan;
const runsOf = (p: Plan): RunSession[] =>
  p.weeks.flatMap((w) => w.sessions).filter((s): s is RunSession => s.kind === 'run');
const own = (p: Plan) => runsOf(p).filter((s) => !isTakenOver(s));
const checked = (d: TrainingDocument) => {
  expect(checkDocument(json(d))).toEqual(json(d));
  return d;
};
// A run of ours done on its day, recorded by Health
function ranOurs(doc: TrainingDocument, s: RunSession): TrainingDocument {
  const record = copyOn(s.date);
  const recorded = after(doc, { op: 'recordRuns', args: { records: [record] } }, s.date);
  const args = { runId: record.id, sessionId: s.id, moveEntryId: `move-${s.date}` };
  return after(recorded, { op: 'linkRun', args }, s.date);
}

const start = (request: PlanRequest, id: string) =>
  ({ op: 'startPlan', args: { request, id, unit: 'km' } }) as const;
const other = after(emptyDocument, start(benchmark, 'own-1'));

describe('takeOver without a plan', () => {
  it('starts the plan with the finished workouts done, and its recovery behind it', () => {
    checked(takenOver);
    const { current, currentId, next } = chainOf(takenOver);
    expect(currentId).toBe('taken-1');
    expect(current.history).toEqual([]);
    expect(current.plan.takeover?.source).toBe('plan-w');
    expect(current.plan.log?.map((l) => [l.date, l.status, l.runId])).toEqual(
      RUNS.map((r) => [r.date, 'done', r.id]),
    );
    expect(next?.plan.request.kind).toBe('recovery');
    expect(takenOver.unit).toBe('km');
    expect(takenOver.fitness.at(-1)?.cause).toEqual({ kind: 'plan', planKind: 'race' });
  });

  it('gives its runs their name in the plan', () => {
    const long = takenOver.runs.find((r) => r.id === RUNS[0]?.id);
    expect(long?.planned).toMatchObject({ where: 'outdoors' });
    expect(takenOver.runs.every((r) => r.planned !== undefined)).toBe(true);
  });

  it('gives the same document on the phone and the server', () => {
    const op = json(made(takeOverBody()));
    expect(applyOperation(json(withRunna), op).doc).toEqual(takenOver);
  });

  it('refuses a plan the engine refuses, and an id that is taken', () => {
    const over = inputOf(RUNS, {
      request: { ...benchmark, race: { ...benchmark.race, date: '2026-12-20' } },
    });
    expect(() => after(withRunna, takeOverBody(over))).toThrow(InvalidRequestError);
    expect(() => after(other, takeOverBody(inputOf(), { id: 'own-1' }))).toThrow(
      'is already the id of a plan',
    );
  });
});

describe('takeOver in place of another plan', () => {
  it('archives that plan with everything done in it', () => {
    const [first] = own(planOf(other)) as [RunSession];
    const ran = ranOurs(other, first);
    const doc = checked(
      after(after(ran, { op: 'recordRuns', args: { records: RUNS } }), takeOverBody()),
    );
    expect(doc.pastPlans).toHaveLength(1);
    expect(doc.pastPlans[0]).toMatchObject({ id: 'own-1', outcome: 'abandoned' });
    expect(doc.pastPlans[0]?.plan).toEqual(planOf(ran));
    expect(chainOf(doc).currentId).toBe('taken-1');
  });

  it('keeps a lined-up plan that starts after the race, and no other', () => {
    const lined = (startDate: IsoDate) =>
      after(other, {
        op: 'lineUp',
        args: {
          request: { ...benchmark, startDate, race: { ...benchmark.race, date: '2027-05-30' } },
        },
      });
    const later = lined('2027-03-01');
    expect(chainOf(after(later, takeOverBody())).lined).toEqual(chainOf(later).lined);
    checked(after(later, takeOverBody()));
    expect(chainOf(after(lined('2027-01-18'), takeOverBody())).lined).toBeUndefined();
  });

  it('leaves the plan as it is when only the runs are added', () => {
    const added = after(after(other, { op: 'recordRuns', args: { records: RUNS } }), {
      op: 'recordActivities',
      args: { records: [strengthOn('2026-12-02')] },
    });
    expect(added.chain).toEqual(other.chain);
    expect(fingerprint(added)).toBe(fingerprint(other));
    expect(added.pastPlans).toEqual([]);
    expect(added.runs).toHaveLength(RUNS.length);
  });
});

describe('takeOver of the same plan again', () => {
  const [a, b] = own(planOf(takenOver)).filter((s) => s.date > TODAY) as [RunSession, RunSession];
  const here = ranOurs(ranOurs(takenOver, a), b);
  const later = addDays(b.date, 2);
  const free = addDays(b.date, 1);
  const newer = [...RUNS, runOn(a.date), runOn(free)];
  const again = (doc = here, runs = newer, entryId = 'entry-2') =>
    after(
      after(doc, { op: 'recordRuns', args: { records: runs } }, later),
      takeOverBody(inputOf(runs), { id: 'taken-2', entryId }),
      later,
    );

  it('changes nothing with the same file on the same day', () => {
    const twice = after(
      after(takenOver, { op: 'recordRuns', args: { records: RUNS } }),
      takeOverBody(inputOf(), { id: 'taken-2', entryId: 'entry-2' }),
    );
    expect(twice).toEqual(takenOver);
  });

  it('keeps what was done here, adds what the file has more, and is no second plan', () => {
    const doc = checked(again());
    const { current, currentId } = chainOf(doc);
    expect(currentId).toBe('taken-1');
    expect(doc.pastPlans).toEqual([]);
    expect(current.history.map((e) => [e.id, e.note])).toEqual([
      ['entry-2', { kind: 'takeOver' }],
      ...chainOf(here).current.history.map((e) => [e.id, e.note]),
    ]);
    for (const s of [a, b]) {
      expect(logFor(current.plan, s.id)?.runId).toBe(`health-${s.date}`);
      expect(runsOf(current.plan).filter((r) => r.date === s.date)).toHaveLength(1);
    }
    expect(current.plan.log?.find((l) => l.date === free)?.runId).toBe(`runna-${free}`);
    expect(again(doc, newer, 'entry-3')).toEqual(doc);
  });

  it('can be undone, and its runs lose the name the plan gave them', () => {
    const doc = again();
    expect(doc.runs.find((r) => r.id === `runna-${free}`)?.planned).toBeDefined();
    const undone = checked(after(doc, { op: 'undo', args: { entryId: 'entry-2' } }, later));
    expect(chainOf(undone).current).toEqual(chainOf(here).current);
    expect(undone.runs.find((r) => r.id === `runna-${free}`)?.planned).toBeUndefined();
    expect(undone.runs.find((r) => r.id === `health-${a.date}`)?.planned).toBeDefined();
  });

  it('keeps a treadmill run that waits for its speeds', () => {
    const doc = after(takenOver, takeOverBody(inputOf([...RUNS, runOn(b.date)])), later, [a.id]);
    expect(runsOf(planOf(doc))).toContainEqual(a);
  });

  it('takes no second session from a treadmill run that waits, done on another day than planned', () => {
    const day = addDays(a.date, -1);
    const run = runOn(day);
    const planned = { nameId: a.nameId, where: 'treadmill', reps: [] } as const;
    const waits = copyOn(day, { location: 'indoor', planned });
    const records = [run, waits];
    const stored = after(takenOver, { op: 'recordRuns', args: { records } }, a.date);
    const doc = after(stored, takeOverBody(inputOf([...RUNS, run])), a.date, [a.id]);
    expect(runsOf(planOf(doc)).filter((s) => s.date === day)).toEqual([]);
    expect(runsOf(planOf(doc))).toContainEqual(a);
  });

  it('refuses the id of a change made before', () => {
    expect(() => again(again(), [...newer, runOn(later)])).toThrow('is already in the history');
  });

  it('shows what will come before it is applied', () => {
    const recorded = after(here, { op: 'recordRuns', args: { records: newer } }, later);
    const preview = previewTakeover(recorded, inputOf(newer), later, []);
    expect(preview.isAgain).toBe(true);
    expect(preview.plan.weeks).toEqual(planOf(again()).weeks);
    expect(previewTakeover(emptyDocument, inputOf(), TODAY, []).isAgain).toBe(false);
  });
});

describe('what is done, for a takeover', () => {
  it('counts a run once whichever app brings it, with the ones to come', () => {
    const [day] = DAYS as [IsoDate];
    const extra = copyOn('2026-12-25');
    const doc = after(emptyDocument, {
      op: 'recordRuns',
      args: { records: [copyOn(day), extra] },
    });
    const { done, doneStrength } = doneFor(
      { ...doc, activities: [strengthOn('2026-12-02', { id: 'health-s' })] },
      { runs: RUNS, activities: [strengthOn('2026-12-02'), strengthOn('2026-12-03')] },
    );
    expect(done.map((r) => r.date).sort()).toEqual([...DAYS, extra.date].sort());
    expect([...doneStrength].sort()).toEqual(['2026-12-02', '2026-12-03']);
  });
});
