import { isRecord } from '@plansays/training';
import type { FoundTrackPoint, Operation } from '@plansays/training';
import type { PlanStorage } from '../planStore';
import type { TrackStore } from '../trackStore';
import { SYNC_KEY } from './types';

type Track = readonly FoundTrackPoint[];

// The recordings of a waiting change, by run id. On a phone the sync state is in the cloud backup and
// the tracks are not, so they are kept among the tracks
export type Recordings = Readonly<Record<string, Track>>;

export type RecordingStore = {
  write(entryId: string, recordings: Recordings): Promise<void>;
  remove(entryId: string): Promise<void>;
};

const PREFIX = 'waiting.';
export const recordingId = (entryId: string): string => `${PREFIX}${entryId}`;
export const isRecordingId = (trackId: string): boolean => trackId.startsWith(PREFIX);

function withTracks(op: Operation, trackOf: (runId: string, track: Track) => Track): Operation {
  const found = <T extends { workoutId: string; track: Track }>(run: T): T => ({
    ...run,
    track: trackOf(run.workoutId, run.track),
  });
  switch (op.op) {
    case 'importRuns': {
      const { runs, unreadable } = op.args;
      return {
        ...op,
        args: { ...op.args, runs: runs.map(found), unreadable: unreadable.map(found) },
      };
    }
    case 'recordRuns': {
      const records = op.args.records.map((r) => ({ ...r, track: trackOf(r.id, r.track) }));
      return { ...op, args: { records } };
    }
    case 'addRunDetails': {
      const { runId, track } = op.args;
      return { ...op, args: { ...op.args, track: trackOf(runId, track) } };
    }
    default:
      return op;
  }
}

// undefined when it carries none
export function recordingsOf(op: Operation): Recordings | undefined {
  const tracks: [string, Track][] = [];
  withTracks(op, (id, track) => {
    if (track.length > 0) tracks.push([id, track]);
    return track;
  });
  return tracks.length > 0 ? Object.fromEntries(tracks) : undefined;
}

export const withoutRecordings = (op: Operation): Operation => withTracks(op, () => []);

export const withRecordings = (op: Operation, recordings: Recordings): Operation =>
  withTracks(op, (id, track) =>
    Object.hasOwn(recordings, id) ? (recordings[id] ?? track) : track,
  );

const isTrack = (v: unknown): v is Track =>
  Array.isArray(v) &&
  v.every(
    (p) =>
      isRecord(p) &&
      Number.isFinite(p.t) &&
      Number.isFinite(p.d) &&
      (p.hr === undefined || Number.isFinite(p.hr)),
  );

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (e) {
    if (e instanceof SyntaxError) return undefined;
    throw e;
  }
}

// The queued changes as stored, with the ids of the runs whose recording was left out. undefined when
// the sync state cannot be read
export function storedQueue(
  storage: Pick<PlanStorage, 'getItem'>,
): readonly { id: string; runs: readonly string[] }[] | undefined {
  const text = storage.getItem(SYNC_KEY);
  if (text === null) return [];
  const state = parsed(text);
  if (!isRecord(state) || !Array.isArray(state.queue)) return undefined;
  return (state.queue as unknown[]).flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string') return [];
    const runs: unknown[] = Array.isArray(entry.recordings) ? entry.recordings : [];
    return [{ id: entry.id, runs: runs.filter((id) => typeof id === 'string') }];
  });
}

// By entry id. A missing one falls back to the run's own track. Never rejects: a change loads without
// its recording too
export async function readRecordings(
  storage: Pick<PlanStorage, 'getItem'>,
  tracks: Pick<TrackStore, 'read'>,
): Promise<ReadonlyMap<string, Recordings>> {
  const read = async (id: string): Promise<unknown> => {
    try {
      const text = await tracks.read(id);
      return text === undefined ? undefined : parsed(text);
    } catch (e) {
      console.warn('Could not read a recording', e instanceof Error ? e.name : typeof e);
      return undefined;
    }
  };
  const all = new Map<string, Recordings>();
  let missing = 0;
  for (const { id, runs } of storedQueue(storage) ?? []) {
    if (runs.length === 0) continue;
    const kept = await read(recordingId(id));
    const found: [string, Track][] = [];
    for (const run of runs) {
      const own = isRecord(kept) && Object.hasOwn(kept, run) ? kept[run] : undefined;
      const track = isTrack(own) ? own : await read(run);
      if (isTrack(track)) found.push([run, track]);
      else missing++;
    }
    all.set(id, Object.fromEntries(found));
  }
  if (missing > 0) {
    console.warn(
      `The recordings of changes waiting to sync were found nowhere, for ${missing} runs`,
    );
  }
  return all;
}

let atLaunch: ReadonlyMap<string, Recordings> = new Map();

// Once, before the first render: the sync state loads without waiting
export async function loadWaitingRecordings(
  ...from: Parameters<typeof readRecordings>
): Promise<void> {
  atLaunch = await readRecordings(...from);
}

export const waitingRecordings = (): ReadonlyMap<string, Recordings> => atLaunch;

export const recordingStore = (
  tracks: () => Pick<TrackStore, 'write' | 'remove'>,
): RecordingStore => ({
  write: async (id, recordings) => tracks().write(recordingId(id), JSON.stringify(recordings)),
  remove: async (id) => tracks().remove(recordingId(id)),
});
