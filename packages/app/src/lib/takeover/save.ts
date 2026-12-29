import type { DistanceUnit, RunRecord, TakeoverInput } from '@plansays/engine';
import type { Text } from '@plansays/text';
import { previewTakeover, recordsToStore } from '@plansays/training';
import type { Operation, OperationBody, Takeover, TrainingDocument } from '@plansays/training';
import { newId } from '../planStore';
import { trackJson } from '../trainingStore';
import type { Saved, TrainingStore } from '../trainingStore';

export const RUNS_IN_PORTION = 50;
// A server takes up to 8 MB at once, and other changes can go with a portion
const CHARS_IN_PORTION = 1_000_000;
const ACTIVITIES_IN_PORTION = 500;
// What a stored run holds beyond its record: its best efforts, and the workout it was
const CHARS_OF_SUMMARY = 700;
// For what is stored beside it, such as a key's name and the fitness log
const CHARS_TO_SPARE = 100_000;

type Kept = Pick<Saved, 'saved'>;

export type SaveDeps = {
  readonly doc: () => TrainingDocument;
  // Before the first try with this file, for the count: a try that failed can have brought some
  readonly since?: TrainingDocument;
  readonly dispatch: (op: Operation) => Kept;
  readonly dispatchRuns: (op: Parameters<TrainingStore['dispatchRuns']>[0]) => Promise<Kept>;
  // Also writes what a failed save left
  readonly saveAll: () => Promise<Kept>;
  readonly operation: <B extends OperationBody>(
    body: B,
    now: Date,
  ) => B & Omit<Operation, keyof OperationBody>;
  readonly hasRoomFor: (chars: number) => boolean;
};

// runs, activities: those that are new here. tracksLeftOut: for want of room
export type TakeoverSaved =
  | {
      readonly kind: 'saved';
      readonly runs: number;
      readonly activities: number;
      readonly tracksLeftOut: number;
    }
  | { readonly kind: 'noRoom' }
  // Some of it can be stored; saving again goes on from there
  | { readonly kind: 'failed' };

export type PlanToSave = { readonly input: TakeoverInput; readonly unit: DistanceUnit };

const sizeOf = (value: unknown): number => JSON.stringify(value)?.length ?? 0;
const trackSize = (run: RunRecord): number => trackJson([run]).get(run.id)?.length ?? 0;
const withoutTrack = (run: RunRecord): RunRecord => ({ ...run, track: [] });

// The runs as they fit. The tracks of the plan's own runs go last, then the newest ones.
// undefined: they don't fit even without any track
function fitted(
  runs: readonly RunRecord[],
  planRuns: ReadonlySet<string>,
  otherChars: number,
  hasRoomFor: SaveDeps['hasRoomFor'],
): { runs: readonly RunRecord[]; tracksLeftOut: number } | undefined {
  const bare =
    otherChars + runs.reduce((n, r) => n + sizeOf(withoutTrack(r)) + CHARS_OF_SUMMARY, 0);
  const tracked = runs
    .filter((r) => r.track.length > 0)
    .sort(
      (a, b) =>
        Number(planRuns.has(b.id)) - Number(planRuns.has(a.id)) || b.start.localeCompare(a.start),
    );
  const upTo = [bare];
  for (const run of tracked) upTo.push((upTo.at(-1) ?? 0) + trackSize(run));
  const fits = (tracks: number) => hasRoomFor(upTo[tracks] ?? Infinity);
  if (fits(tracked.length)) return { runs, tracksLeftOut: 0 };
  if (!fits(0)) return undefined;
  let most = 0;
  let tooMany = tracked.length;
  while (tooMany - most > 1) {
    const middle = Math.floor((most + tooMany) / 2);
    if (fits(middle)) most = middle;
    else tooMany = middle;
  }
  const left = new Set(tracked.slice(most).map((r) => r.id));
  return {
    runs: runs.map((r) => (left.has(r.id) ? withoutTrack(r) : r)),
    tracksLeftOut: left.size,
  };
}

function runPortions(runs: readonly RunRecord[]): RunRecord[][] {
  const portions: RunRecord[][] = [];
  let chars = 0;
  for (const run of runs) {
    const size = trackSize(run);
    const last = portions.at(-1);
    if (last && last.length < RUNS_IN_PORTION && chars + size <= CHARS_IN_PORTION) {
      last.push(run);
      chars += size;
    } else {
      portions.push([run]);
      chars = size;
    }
  }
  return portions;
}

// Stores what a file from another app brought. The plan goes last, so closing the app halfway leaves
// runs and never a plan that lacks some; done again, it goes on without doubles. Throws the engine's
// refusal of the plan, with nothing stored
export async function saveTakeover(
  takeover: Takeover,
  plan: PlanToSave | undefined,
  { doc, since = doc(), dispatch, dispatchRuns, saveAll, operation, hasRoomFor }: SaveDeps,
  now: Date,
  onProgress?: (done: number, of: number) => void,
): Promise<TakeoverSaved> {
  // The store shows a change before it is written, so what a failed try left goes to disk first
  if (!(await saveAll()).saved) return { kind: 'failed' };
  const before = doc();
  const takeOver =
    plan &&
    operation({ op: 'takeOver', args: { ...plan, id: newId(now), entryId: newId(now) } }, now);
  const made =
    takeOver && previewTakeover(before, takeOver.args.input, takeOver.today, takeOver.waiting);

  const brought = new Set(takeover.runs.map((r) => r.id));
  const held = new Map(before.runs.map((r) => [r.id, r]));
  const heldActivities = new Set(before.activities.map((a) => a.id));
  const activities = takeover.activities.filter((a) => !heldActivities.has(a.id));
  const missing = recordsToStore(before, takeover.runs).filter((r) => !held.get(r.id)?.hasTrack);
  // Once as the plan here and once for its undo, or beside the one that goes to the past plans
  const planChars = made ? 2 * sizeOf(made.plan) : 0;
  const fit = fitted(
    missing,
    new Set(takeover.plan?.workouts.map((w) => w.runId)),
    planChars + sizeOf(activities) + CHARS_TO_SPARE,
    hasRoomFor,
  );
  if (fit === undefined) return { kind: 'noRoom' };

  for (let i = 0; i < activities.length; i += ACTIVITIES_IN_PORTION) {
    const records = activities.slice(i, i + ACTIVITIES_IN_PORTION);
    const op = operation({ op: 'recordActivities', args: { records } }, now);
    if (!dispatch(op).saved) return { kind: 'failed' };
  }
  let done = 0;
  for (const records of runPortions(fit.runs)) {
    const { saved } = await dispatchRuns(operation({ op: 'recordRuns', args: { records } }, now));
    if (!saved) return { kind: 'failed' };
    done += records.length;
    onProgress?.(done, fit.runs.length);
  }
  if (takeOver && !dispatch(takeOver).saved) return { kind: 'failed' };

  const { birthDate, unit } = takeover;
  const { hr, unit: unitNow } = doc();
  if (birthDate !== undefined && hr.birthDate === undefined) {
    dispatch(operation({ op: 'setHr', args: { setting: { ...hr, birthDate } } }, now));
  }
  if (unit !== undefined && unitNow === undefined) {
    dispatch(operation({ op: 'setUnit', args: { unit } }, now));
  }
  if (!(await saveAll()).saved) return { kind: 'failed' };
  const runsBefore = new Set(since.runs.map((r) => r.id));
  const activitiesBefore = new Set(since.activities.map((a) => a.id));
  return {
    kind: 'saved',
    runs: doc().runs.filter((r) => brought.has(r.id) && !runsBefore.has(r.id)).length,
    activities: takeover.activities.filter((a) => !activitiesBefore.has(a.id)).length,
    tracksLeftOut: fit.tracksLeftOut,
  };
}

function cameText(runs: number, activities: number, { brought }: Text['takeover']): string {
  if (activities > 0) return brought.runsAndMore(runs, activities);
  return runs > 0 ? brought.runs(runs) : brought.nothingNew;
}

// What came in, for the notice shown afterwards
export function broughtText(
  { runs, activities, tracksLeftOut }: Extract<TakeoverSaved, { kind: 'saved' }>,
  { takeover }: Text,
): string {
  const came = cameText(runs, activities, takeover);
  return tracksLeftOut > 0 ? `${came} ${takeover.brought.withoutTracks(tracksLeftOut)}` : came;
}
