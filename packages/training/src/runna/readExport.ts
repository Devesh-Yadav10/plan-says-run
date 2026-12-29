import { checkHrSetting, isTakenSteps } from '@plansays/engine';
import type {
  ActivityRecord,
  DistanceUnit,
  IsoDate,
  RaceResult,
  RunRecord,
} from '@plansays/engine';
import type { FinishedWorkout, Takeover } from '../takeover.js';
import { fitTrack } from './fit.js';
import {
  activityOf,
  isRun,
  isStravaCopy,
  plannedOf,
  resultOf,
  runOf,
  runSteps,
  textOfWorkout,
  timedOf,
} from './readActivity.js';
import { answersOf, benchmarkOf, currentOrder, ordersOf } from './readPlan.js';
import { checked, dayOf, isObject, lookUp, objectOf, textOf } from './values.js';
import type { Json } from './values.js';
import { openZip, ZipError } from './zip.js';
import type { Zip } from './zip.js';

const MAX_JSON_BYTES = 5_000_000;
const MAX_ACTIVITIES_BYTES = 200_000_000;
const MAX_RECORDING_BYTES = 10_000_000;
const MAX_ALL_RECORDINGS_BYTES = 500_000_000;
const MAX_ACTIVITIES = 20_000;
const UNITS: Record<string, DistanceUnit> = { KILOMETERS: 'km', MILES: 'mi' };

export class NotRunnaExportError extends Error {
  override readonly name = 'NotRunnaExportError';
}

async function json(zip: Zip, name: string, maxBytes: number): Promise<unknown> {
  const text = new TextDecoder().decode(await zip.read(name, maxBytes));
  try {
    return JSON.parse(text);
  } catch (e) {
    if (e instanceof SyntaxError) return undefined;
    throw e;
  }
}

async function list(zip: Zip, name: string, maxBytes: number): Promise<readonly unknown[]> {
  const isThere = zip.entries.some((e) => e.name === name);
  const found = isThere ? await json(zip, name, maxBytes) : undefined;
  if (!Array.isArray(found)) throw new NotRunnaExportError(`The zip has no readable ${name}`);
  return found;
}

// Reads the recording of a run; the runs share one limit of unpacked bytes
function recordings(zip: Zip) {
  const names = new Set(zip.entries.map((e) => e.name));
  let room = MAX_ALL_RECORDINGS_BYTES;
  return async (id: string): Promise<{ track: ReturnType<typeof fitTrack>; there: boolean }> => {
    const name = `fit-files/${id}.fit`;
    if (!names.has(name)) return { track: [], there: false };
    const maxBytes = Math.min(MAX_RECORDING_BYTES, room);
    try {
      const bytes = await zip.read(name, maxBytes);
      room -= bytes.length;
      return { track: fitTrack(bytes), there: true };
    } catch (e) {
      if (!(e instanceof ZipError)) throw e;
      // It may have unpacked all it was allowed to
      room -= maxBytes;
      return { track: [], there: true };
    }
  };
}

// Newest first. A plan made later repeats what the runner said before: that is no newer result, unless
// there was another one in between
const withoutRepeats = (results: readonly RaceResult[]): RaceResult[] =>
  results.filter((r, i) => {
    const before = results[i + 1];
    return before?.distanceM !== r.distanceM || before.timeS !== r.timeS;
  });

// What a Runna export holds, read on the device: only the plans, the workouts, the birth date and the
// unit. onProgress is waited for, so a host can show it. Throws NotRunnaExportError for another zip, and ZipError for no zip or one it can't read
export async function readRunnaExport(
  file: Blob,
  today: IsoDate,
  onProgress?: (done: number, of: number) => unknown,
): Promise<Takeover> {
  const zip = await openZip(file);
  const orders = ordersOf(await list(zip, 'orders.json', MAX_JSON_BYTES));
  const found = await list(zip, 'activities.json', MAX_ACTIVITIES_BYTES);
  if (found.length > MAX_ACTIVITIES) {
    throw new ZipError('tooLarge', `The export has more than ${MAX_ACTIVITIES} activities`);
  }
  const hasUser = zip.entries.some((e) => e.name === 'user.json');
  const user = objectOf(hasUser ? await json(zip, 'user.json', MAX_JSON_BYTES) : undefined);
  const order = currentOrder(orders, textOf(user.activeOrder), today);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const recordingOf = recordings(zip);

  const runs: RunRecord[] = [];
  const activities: ActivityRecord[] = [];
  const workouts: FinishedWorkout[] = [];
  const results: RaceResult[] = [];
  const left = { strava: 0, unreadable: 0, textNotUnderstood: 0, tracks: 0 };
  const seen = new Set<string>();

  const takeRun = async (a: Json, timed: NonNullable<ReturnType<typeof timedOf>>) => {
    const { track, there } = await recordingOf(timed.id);
    const run = runOf(a, timed, track);
    if (run === undefined) return false;
    runs.push(run);
    if (there && run.track.length === 0) left.tracks += 1;
    const planned = plannedOf(a);
    if (planned === undefined) return true;
    const { orderId, kind } = planned;
    const { workout, notUnderstood } = textOfWorkout(a);
    if (kind === 'timeTrial' || kind === 'race') {
      const raceKm = orderById.get(orderId)?.params.goalRaceDistance;
      const result = resultOf(a, run, kind, workout, raceKm);
      if (result) results.push(result);
    }
    if (orderId !== order?.id) return true;
    const steps = workout && runSteps(workout, kind);
    // Steps too many or too long for a session are as good as none
    const isUsable = steps !== undefined && isTakenSteps(steps);
    if (notUnderstood || (steps && !isUsable)) left.textNotUnderstood += 1;
    workouts.push({
      runId: run.id,
      date: run.date,
      kind,
      ...(isUsable && { steps }),
      distanceM: run.distanceM,
      movingS: run.movingS,
      indoor: run.location === 'indoor',
    });
    return true;
  };
  const take = async (a: unknown): Promise<boolean> => {
    if (!isObject(a)) return false;
    if (isStravaCopy(a)) {
      left.strava += 1;
      return true;
    }
    const timed = timedOf(a, today);
    if (timed === undefined) return false;
    if (seen.has(timed.id)) return true;
    seen.add(timed.id);
    if (isRun(a)) return takeRun(a, timed);
    const activity = activityOf(a, timed);
    if (activity) activities.push(activity);
    return activity !== undefined;
  };

  for (const [i, a] of found.entries()) {
    if (!(await take(a))) left.unreadable += 1;
    await onProgress?.(i + 1, found.length);
  }

  const answers = order && answersOf(order, today);
  const birthDate = checked(() =>
    checkHrSetting({ birthDate: dayOf(user.dateOfBirth) }, today),
  )?.birthDate;
  const unit = lookUp(UNITS, user.unitOfMeasurement);
  return {
    ...(answers && {
      plan: {
        ...answers,
        // On the same day a run comes before what the runner said
        results: withoutRepeats(
          [...results, ...orders.flatMap((o) => benchmarkOf(o, today) ?? [])].sort((x, y) =>
            y.date.localeCompare(x.date),
          ),
        ),
        workouts: workouts
          // One done before the plan's first week is a plain run
          .filter((w) => w.date >= answers.start)
          .sort((x, y) => x.date.localeCompare(y.date)),
      },
    }),
    runs,
    activities,
    ...(birthDate !== undefined && { birthDate }),
    ...(unit !== undefined && { unit }),
    left,
  };
}
