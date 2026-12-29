import { textFor } from '@plansays/text';
import { applyOperation, emptyDocument, makeOperation } from '@plansays/training';
import type { Takeover, TakeoverPlan, TrainingDocument } from '@plansays/training';
import type { ActivityRecord, IsoDate, RunRecord, TakenKind, TakenWorkout } from '@plansays/engine';
import { addDays } from '../lib/dates';
import { takeoverDraft } from '../lib/takeover/draft';
import { reviewTakeover } from '../lib/takeover/review';

// Tuesday of week 6 of a plan that started on Monday 23 November; every value is invented
export const TODAY: IsoDate = '2026-12-29';

const RUNNA = { bundleId: 'com.runbuddy.prod', app: 'Runna' };

// A run from 6:00 on the day. Runna's own has no curve, as in its export
export const runOn = (date: IsoDate, over: Partial<RunRecord> = {}): RunRecord => ({
  id: `runna-${date}`,
  source: RUNNA,
  start: `${date}T06:00:00.000Z`,
  end: `${date}T06:40:00.000Z`,
  date,
  location: 'outdoor',
  distanceM: 8000,
  movingS: 2400,
  elapsedS: 2400,
  track: [],
  ...over,
});

export const TRACK = [
  { t: 0, d: 0, hr: 120 },
  { t: 1200, d: 4000, hr: 140 },
  { t: 2400, d: 8000, hr: 150 },
];

export const strengthOn = (date: IsoDate): ActivityRecord => ({
  id: `runna-s-${date}`,
  source: RUNNA,
  start: `${date}T17:00:00.000Z`,
  end: `${date}T17:45:00.000Z`,
  date,
  type: 'strength',
  durationS: 2700,
});

const KINDS: Record<number, TakenKind> = { 0: 'long', 1: 'easy', 3: 'intervals', 5: 'easy' };
const DAYS = Array.from({ length: 36 }, (_, i) => i).filter((i) => KINDS[i % 7] !== undefined);
export const RUNS: readonly RunRecord[] = DAYS.map((i) => runOn(addDays('2026-11-23', i)));

const WORKOUTS: readonly TakenWorkout[] = RUNS.map(({ id, date, distanceM, movingS }, i) => ({
  runId: id,
  date,
  kind: KINDS[(DAYS[i] ?? 0) % 7] ?? 'easy',
  distanceM,
  movingS,
  indoor: false,
}));

// An invented runner in week 6 of 9, on Tuesday 29 December
export const RACE_DATE: IsoDate = '2027-01-24';

export const planOf = (over: Partial<TakeoverPlan> = {}): TakeoverPlan => ({
  sourceId: 'order-1',
  start: '2026-11-23',
  status: 'running',
  race: { date: RACE_DATE, distance: '10k', name: 'Harbour Loop', elevation: 'flat' },
  level: 3,
  runsPerWeek: 4,
  availableDays: ['mon', 'tue', 'thu', 'sat'],
  longRunDay: 'sat',
  weeklyVolumeKm: 22,
  longestRunKm: 9,
  strength: { enabled: false },
  results: [
    { distanceM: 5000, timeS: 1500, date: '2026-12-19' },
    { distanceM: 10_000, timeS: 3000, date: '2026-10-04' },
  ],
  workouts: WORKOUTS,
  ...over,
});

export const takeoverOf = (
  plan: Partial<TakeoverPlan> | null = {},
  over: Partial<Takeover> = {},
): Takeover => ({
  ...(plan && { plan: planOf(plan) }),
  runs: RUNS,
  activities: [strengthOn('2026-12-15')],
  birthDate: '1990-02-03',
  unit: 'km',
  left: { strava: 0, unreadable: 0, textNotUnderstood: 0, tracks: 0 },
  ...over,
});

export const docWith = (over: Partial<TrainingDocument> = {}): TrainingDocument => ({
  ...emptyDocument,
  ...over,
});

// The plan of a file that lacks these answers
export const planWithout = (keys: readonly (keyof TakeoverPlan)[], plan = planOf()) =>
  Object.fromEntries(
    Object.entries(plan).filter(([key]) => !(keys as readonly string[]).includes(key)),
  ) as unknown as TakeoverPlan;

// The plan of the file once it was taken over, with its runs
export function takenDoc(): TrainingDocument {
  const takeover = takeoverOf();
  if (!takeover.plan) throw new Error('No plan');
  const draft = {
    ...takeoverDraft(takeover.plan, 'first'),
    you: { level: 3, injuryHistory: false },
  } as const;
  const review = reviewTakeover(takeover, draft, docWith(), {
    unit: 'km',
    today: TODAY,
    waiting: [],
    text: textFor('en'),
  });
  if (review.kind !== 'ok') throw new Error(review.kind);
  const now = { today: TODAY, at: `${TODAY}T10:00:00.000Z` };
  const op = makeOperation(
    { op: 'takeOver', args: { input: review.input, id: 'a', entryId: 'b', unit: 'km' } },
    now,
    [],
  );
  const runs = makeOperation({ op: 'recordRuns', args: { records: takeover.runs } }, now, []);
  return applyOperation(applyOperation(docWith(), runs).doc, op).doc;
}
