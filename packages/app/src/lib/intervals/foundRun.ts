import { HR_SAMPLE_RANGE, MAX_SOURCE_LENGTH } from '@plansays/engine';
import type { IsoDate } from '@plansays/engine';
import type { FoundRun, FoundTrackPoint } from '@plansays/training';
import { localToday } from '../dates';
import type { Curves, FoundActivity, Lap } from './client';

const RUN_TYPES = new Set(['Run', 'TrailRun', 'VirtualRun']);
// Of the watch services; the runs of all others say intervals.icu
const SOURCE_NAMES = new Map([
  ['GARMIN_CONNECT', 'Garmin'],
  ['COROS', 'COROS'],
  ['SUUNTO', 'Suunto'],
  ['POLAR', 'Polar'],
  ['WAHOO', 'Wahoo'],
  ['ZWIFT', 'Zwift'],
  ['ZEPP', 'Zepp'],
  ['HUAWEI', 'Huawei'],
]);
// No run takes longer than a week; such a time is a mistake
const LONGEST_RUN_S = 7 * 86_400;
const POINT_S = 5;
// A longer step between two samples is a pause when the runner hardly moved
const LONGEST_STEP_S = 10;
const SLOWEST_MPS = 0.5;

export type ListedRun = FoundActivity & {
  readonly id: string;
  readonly source: string;
  readonly date: IsoDate;
  readonly start: string;
  readonly elapsedS: number;
  readonly movingS: number; // at most elapsedS
};
// What an entry of the list is. garminStub: a Garmin entry without a type, a start or a time, as
// Garmin no longer shares it. other: not for the app: another sport or from Strava. unclear: one that
// could be a run, without a usable value of that name
export type Entry =
  | { readonly kind: 'run'; readonly run: ListedRun }
  | { readonly kind: 'garminStub' }
  | { readonly kind: 'other' }
  | { readonly kind: 'unclear'; readonly reason: 'id' | 'source' | 'type' | 'start' | 'time' };

const RUN_ID_PREFIX = 'icu-';
export const runIdOf = (activityId: string): string => `${RUN_ID_PREFIX}${activityId}`;
export const activityIdOf = (runId: string): string => runId.slice(RUN_ID_PREFIX.length);
export const isIntervalsRun = (runId: string): boolean => runId.startsWith(RUN_ID_PREFIX);

export function entryOf(a: FoundActivity): Entry {
  const { id, source, type, start } = a;
  // 0 is no time either
  const elapsedS = a.elapsedS || a.movingS;
  if (source === 'STRAVA') return { kind: 'other' };
  if (source === 'GARMIN_CONNECT' && (type === undefined || start === undefined || !elapsedS)) {
    return { kind: 'garminStub' };
  }
  if (type !== undefined && !RUN_TYPES.has(type)) return { kind: 'other' };
  if (id === undefined) return { kind: 'unclear', reason: 'id' };
  if (source === undefined) return { kind: 'unclear', reason: 'source' };
  if (type === undefined) return { kind: 'unclear', reason: 'type' };
  if (start === undefined) return { kind: 'unclear', reason: 'start' };
  if (!elapsedS || elapsedS > LONGEST_RUN_S) return { kind: 'unclear', reason: 'time' };
  const date = a.date ?? localToday(new Date(start));
  const movingS = Math.min(a.movingS || elapsedS, elapsedS);
  return { kind: 'run', run: { ...a, id, source, date, start, elapsedS, movingS } };
}

export const endOf = ({ start, elapsedS }: ListedRun): number =>
  Date.parse(start) + elapsedS * 1000;

// As a run of another app
export function foundRun(
  run: ListedRun,
  laps: readonly Lap[],
  curves: Curves | undefined,
): FoundRun {
  return {
    workoutId: runIdOf(run.id),
    start: run.start,
    end: new Date(endOf(run)).toISOString(),
    indoor: run.indoor,
    distanceM: run.distanceM ?? 0,
    movingS: run.movingS,
    elapsedS: run.elapsedS,
    steps: laps,
    track: curves === undefined ? [] : trackOf(curves, run.indoor),
    source: {
      bundleId: `icu.intervals.${run.source.toLowerCase()}`.slice(0, MAX_SOURCE_LENGTH),
      name: SOURCE_NAMES.get(run.source) ?? 'intervals.icu',
    },
    ...(run.ascentM !== undefined && { ascentM: run.ascentM }),
    ...(run.descentM !== undefined && { descentM: run.descentM }),
    ...(run.avgHr !== undefined && { avgHr: run.avgHr }),
  };
}

type Sample = { readonly t: number; readonly d: number; readonly hr: number | undefined };

// Those whose time goes on. A distance that is missing is filled in between its neighbours, and one
// that goes down stays at the most so far
function samplesOf({ time, distance = [], heartRate = [] }: Curves): Sample[] {
  let last = -Infinity;
  const places = time.flatMap((t, i) => (t > last ? [{ t: (last = t), i }] : []));
  let most = 0;
  const known = places.flatMap(({ t, i }) => {
    const d = distance[i] ?? undefined;
    return d === undefined ? [] : [{ t, d: (most = Math.max(most, d)) }];
  });
  let next = 0;
  let before = { t: places[0]?.t ?? 0, d: 0 };
  return places.map(({ t, i }) => {
    for (let k = known[next]; k !== undefined && k.t <= t; k = known[++next]) before = k;
    const after = known[next];
    const share = after === undefined ? 0 : (t - before.t) / (after.t - before.t);
    const bpm = heartRate[i] ?? 0;
    return {
      t,
      d: before.d + share * ((after?.d ?? before.d) - before.d),
      hr: bpm >= HR_SAMPLE_RANGE.min && bpm <= HR_SAMPLE_RANGE.max ? bpm : undefined,
    };
  });
}

// A point every 5 s of moving time and one at the end, as Health's runs have. hr: the mean since the
// point before; a sample counts for the time since the one before it
export function trackOf(curves: Curves, indoor: boolean): FoundTrackPoint[] {
  const canTell = curves.distance !== undefined || (indoor && curves.heartRate !== undefined);
  if (!canTell) return [];
  const samples = samplesOf(curves);
  const track: FoundTrackPoint[] = [];
  let moved = 0; // seconds without the pauses
  let reached = 0; // the part of them the points so far and the heart rate below cover
  let [beats, beatS] = [0, 0];
  const addPoint = (d: number) => {
    const hr = beatS > 0 ? { hr: Math.round(beats / beatS) } : {};
    track.push({ t: reached, d: Math.round(d * 10) / 10, ...hr });
    [beats, beatS] = [0, 0];
  };
  const goTo = (t: number, hr: number | undefined) => {
    if (hr !== undefined) {
      beats += hr * (t - reached);
      beatS += t - reached;
    }
    reached = t;
  };
  let from: Sample | undefined;
  for (const to of samples) {
    if (from !== undefined) {
      const seconds = to.t - from.t;
      const mps = (to.d - from.d) / seconds;
      if (seconds <= LONGEST_STEP_S || mps >= SLOWEST_MPS) {
        for (let t = (track.length + 1) * POINT_S; t <= moved + seconds; t += POINT_S) {
          goTo(t, to.hr);
          addPoint(from.d + mps * (t - moved));
        }
        moved += seconds;
        goTo(moved, to.hr);
      }
    }
    from = to;
  }
  if (from !== undefined && moved > track.length * POINT_S) addPoint(from.d);
  return track;
}
