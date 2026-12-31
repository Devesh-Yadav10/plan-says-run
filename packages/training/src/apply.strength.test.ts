import { ENGINE_VERSION, plannedId, watchWorkout } from '@plansays/engine';
import type { ActivityRecord, IsoDate, Plan, RunRecord, RunSession } from '@plansays/engine';
import { applyOperation } from './apply.js';
import { emptyDocument } from './document.js';
import type { TrainingDocument } from './document.js';
import { changeNote } from './note.js';
import { makeOperation, proposalOf } from './operation.js';
import type { Operation, OperationBody, PlanChangeBody } from './operation.js';
import { newChainState } from './plan.js';
import { fixturePlans } from './plans.test-helpers.js';
import type { ImportInput } from './runImport.js';

// A tempo and leg strength on Thursday; nothing on Friday
const THURSDAY: IsoDate = '2026-12-10';
const FRIDAY: IsoDate = '2026-12-11';
const BEFORE = '0.8.17';
const plan = fixturePlans.benchmark;
const source = { bundleId: 'com.apple.health' };
const sessionsOf = (p: Plan) => p.weeks.flatMap((w) => w.sessions);
const run = sessionsOf(plan).find(
  (s): s is RunSession => s.kind === 'run' && s.date === THURSDAY,
) as RunSession;
const legs = `${THURSDAY}-strength-1`;

const strength = (date: IsoDate): ActivityRecord => ({
  id: `strength-${date}`,
  source,
  start: `${date}T12:00:00.000Z`,
  end: `${date}T13:00:00.000Z`,
  date,
  type: 'strength',
  durationS: 3600,
});
const found: RunRecord = {
  id: 'r1',
  source,
  start: `${FRIDAY}T11:00:00.000Z`,
  end: `${FRIDAY}T12:00:00.000Z`,
  date: FRIDAY,
  location: 'outdoor',
  distanceM: 8000,
  movingS: 2800,
  elapsedS: 2900,
  track: [],
};
const docWith = (activities: readonly ActivityRecord[]): TrainingDocument => ({
  ...emptyDocument,
  chain: newChainState(plan, 'p1'),
  unit: 'km',
  activities,
});
const done = docWith([strength(THURSDAY)]);

const make = (body: OperationBody, engineVersion = ENGINE_VERSION): Operation => ({
  ...makeOperation(body, { today: FRIDAY, at: `${FRIDAY}T18:00:00.000Z` }, []),
  engineVersion,
});
const after = (doc: TrainingDocument, ...ops: Operation[]) =>
  ops.reduce((d, op) => applyOperation(d, op).doc, doc);
const planOf = (doc: TrainingDocument): Plan => {
  if (!doc.chain) throw new Error('no plan');
  return doc.chain.current.plan;
};
const dayOf = (p: Plan, id: string) => sessionsOf(p).find((s) => plannedId(s) === id)?.date;

const input: ImportInput = {
  runs: [
    {
      workoutId: 'w1',
      planId: 'sent-1',
      source: { ...source, name: 'Health' },
      start: found.start,
      end: found.end,
      date: FRIDAY,
      indoor: false,
      distanceM: found.distanceM,
      movingS: found.movingS,
      elapsedS: found.elapsedS,
      steps: [],
      track: [],
    },
  ],
  unreadable: [],
  sent: { 'sent-1': { plannedId: run.id, workout: watchWorkout(run, 'outdoor', 'km') } },
  recordOnly: false,
  fromWatch: [],
  treadmill: [],
  efforts: [],
  moveEntryId: 'm1',
};

const byHand: PlanChangeBody = { op: 'moveSession', args: { sessionId: run.id, toDate: FRIDAY } };
const moves: Record<string, (engineVersion?: string) => Operation[]> = {
  'moved by hand': (v) => [
    make({ ...byHand, entry: { id: 'e1', note: changeNote(byHand, plan, 'km') } }, v),
  ],
  linked: (v) => [
    make({ op: 'recordRuns', args: { records: [found] } }, v),
    make({ op: 'linkRun', args: { runId: 'r1', sessionId: run.id, moveEntryId: 'm1' } }, v),
  ],
  imported: (v) => [
    make(
      {
        op: 'importRuns',
        args: input,
      },
      v,
    ),
  ],
};

describe.each(Object.entries(moves))('a run %s to another day', (_, ops) => {
  it('leaves strength that is done on its day', () => {
    const moved = planOf(after(done, ...ops()));
    expect(dayOf(moved, run.id)).toBe(FRIDAY);
    expect(dayOf(moved, legs)).toBe(THURSDAY);
  });

  it('takes strength that is not done along', () => {
    for (const activities of [[], [strength(FRIDAY)], [{ ...strength(THURSDAY), type: 'yoga' }]]) {
      const moved = planOf(after(docWith(activities as ActivityRecord[]), ...ops()));
      expect(dayOf(moved, run.id)).toBe(FRIDAY);
      expect(dayOf(moved, legs)).toBe(FRIDAY);
    }
  });

  it('gives what it gave before when an older version made the operation', () => {
    const replayed = after(done, ...ops(BEFORE));
    expect(dayOf(planOf(replayed), legs)).toBe(FRIDAY);
    const without = after(docWith([]), ...ops(BEFORE));
    expect(planOf(replayed)).toEqual(planOf(without));
  });
});

describe('the preview of a move', () => {
  const at = { today: FRIDAY };

  it('is what applying gives', () => {
    const { proposed } = proposalOf(done, byHand, at, []);
    expect(dayOf(proposed, legs)).toBe(THURSDAY);
    expect(proposed).toEqual(planOf(after(done, ...(moves['moved by hand']?.() ?? []))));
  });

  it('refuses to move strength that is done', () => {
    const body: PlanChangeBody = { op: 'moveSession', args: { sessionId: legs, toDate: FRIDAY } };
    expect(() => proposalOf(done, body, at, [])).toThrow('a logged session cannot move');
    expect(() => proposalOf(docWith([]), body, at, [])).not.toThrow();
  });
});

it('a run moved for a new activity leaves strength that is done on its day', () => {
  const body: PlanChangeBody = {
    op: 'addActivity',
    args: { activity: { date: FRIDAY, type: 'hike', minutes: 240 } },
  };
  const moved = (doc: TrainingDocument) => proposalOf(doc, body, { today: THURSDAY }, []).proposed;
  expect(dayOf(moved(docWith([])), run.id)).not.toBe(THURSDAY);
  expect(dayOf(moved(docWith([])), legs)).not.toBe(THURSDAY);
  expect(dayOf(moved(done), run.id)).toBe(dayOf(moved(docWith([])), run.id));
  expect(dayOf(moved(done), legs)).toBe(THURSDAY);
});
