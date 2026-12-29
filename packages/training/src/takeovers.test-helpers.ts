import type {
  ActivityRecord,
  IsoDate,
  PlanRequest,
  RunRecord,
  TakenKind,
  TakenWorkout,
  TakeoverInput,
} from '@plansays/engine';
import { applyOperation } from './apply.js';
import { emptyDocument } from './document.js';
import type { TrainingDocument } from './document.js';
import { makeOperation } from './operation.js';
import type { Operation, OperationBody } from './operation.js';
import { fixturePlans } from './plans.test-helpers.js';

type RaceRequest = Extract<PlanRequest, { kind: 'race' }>;

// Tuesday of week 6 of a plan that started on Monday 23 November; every value is invented
export const TODAY: IsoDate = '2026-12-29';
export const benchmark = fixturePlans.benchmark.request as RaceRequest;

export const addDays = (d: IsoDate, n: number): IsoDate =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const RUNNA = { bundleId: 'com.runbuddy.prod', app: 'Runna' };
export const HEALTH = { bundleId: 'com.apple.health' };
export const TRACK = [
  { t: 0, d: 0, hr: 120 },
  { t: 1200, d: 4000, hr: 140 },
  { t: 2400, d: 8000, hr: 150 },
];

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
// The same run as another app wrote it, a few seconds apart
export const copyOn = (date: IsoDate, over: Partial<RunRecord> = {}): RunRecord =>
  runOn(date, {
    id: `health-${date}`,
    source: HEALTH,
    start: `${date}T06:00:05.000Z`,
    end: `${date}T06:40:02.000Z`,
    track: TRACK,
    ...over,
  });
export const strengthOn = (date: IsoDate, over: Partial<ActivityRecord> = {}): ActivityRecord => ({
  id: `runna-s-${date}`,
  source: RUNNA,
  start: `${date}T17:00:00.000Z`,
  end: `${date}T17:45:00.000Z`,
  date,
  type: 'strength',
  durationS: 2700,
  ...over,
});

const KINDS: Record<number, TakenKind> = { 0: 'long', 1: 'easy', 3: 'intervals', 5: 'easy' };
export const DAYS: readonly IsoDate[] = Array.from({ length: 36 }, (_, i) => i)
  .filter((i) => KINDS[i % 7] !== undefined)
  .map((i) => addDays('2026-11-23', i));
export const RUNS: readonly RunRecord[] = DAYS.map((d) => runOn(d));

export const workoutOf = ({ id, date, distanceM, movingS }: RunRecord): TakenWorkout => ({
  runId: id,
  date,
  kind: KINDS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7] ?? 'easy',
  distanceM,
  movingS,
  indoor: false,
});

export function inputOf(
  runs: readonly RunRecord[] = RUNS,
  over: Partial<TakeoverInput> = {},
): TakeoverInput {
  return {
    request: { ...benchmark, unit: 'km' },
    sourceId: 'plan-w',
    workouts: runs.map(workoutOf),
    done: runs.map(({ date, distanceM, movingS }) => ({ date, distanceM, movingS })),
    doneStrength: [],
    easeBack: false,
    ...over,
  };
}

export const made = (
  body: OperationBody,
  today: IsoDate = TODAY,
  waiting: readonly string[] = [],
): Operation => makeOperation(body, { today, at: `${today}T10:00:00.000Z` }, waiting);

export const after = (
  doc: TrainingDocument,
  body: OperationBody,
  today?: IsoDate,
  waiting?: readonly string[],
): TrainingDocument => applyOperation(doc, made(body, today, waiting)).doc;

export const takeOverBody = (
  input: TakeoverInput = inputOf(),
  over: { id?: string; entryId?: string; unit?: 'km' | 'mi' } = {},
) =>
  ({
    op: 'takeOver',
    args: { input, id: 'taken-1', unit: 'km', entryId: 'entry-1', ...over },
  }) as const;

export const withRunna = after(emptyDocument, { op: 'recordRuns', args: { records: RUNS } });
export const takenOver = after(withRunna, takeOverBody());
