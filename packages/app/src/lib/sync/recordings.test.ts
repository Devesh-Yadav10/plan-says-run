import type { IsoDate, RunRecord } from '@plansays/engine';
import { emptyDocument, makeOperation } from '@plansays/training';
import type { FoundRun, FoundTrackPoint, Operation } from '@plansays/training';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readRecordings, recordingId, recordingsOf } from './recordings';
import { SYNC_KEY, loadSyncState, saveSyncState } from './state';
import type { SyncState } from './types';

const today = '2026-12-16' as IsoDate;
const now = { today, at: '2026-12-16T09:30:00.000Z' };
const times = { start: '2026-12-15T09:00:00.000Z', end: '2026-12-15T09:02:10.000Z' };
// Values found nowhere else in the stored text
const trackFrom = (hr: number): FoundTrackPoint[] => [
  { t: 0, d: 0, hr },
  { t: 61.25, d: 187.75, hr: hr + 1 },
];

const found = (workoutId: string, track: readonly FoundTrackPoint[]) => ({
  workoutId,
  ...times,
  indoor: false,
  distanceM: 187.75,
  movingS: 61.25,
  elapsedS: 130,
  track,
  source: { bundleId: 'com.example.watch', name: 'Watch' },
  date: '2026-12-15' as IsoDate,
});
const planned = (id: string, track: readonly FoundTrackPoint[]): FoundRun & { date: IsoDate } => ({
  ...found(id, track),
  steps: [{ durationS: 61.25, distanceM: 187.75 }],
});
const imported: Operation = makeOperation(
  {
    op: 'importRuns',
    args: {
      runs: [planned('r1', trackFrom(141)), planned('r2', [])],
      unreadable: [found('r3', trackFrom(151))],
      sent: {},
      recordOnly: false,
      fromWatch: [],
      treadmill: [],
      efforts: [],
      moveEntryId: 'm1',
    },
  },
  now,
  [],
);
const record: RunRecord = {
  id: 'r4',
  ...times,
  source: { bundleId: 'com.apple.health' },
  date: '2026-12-15' as IsoDate,
  location: 'outdoor',
  distanceM: 187.75,
  movingS: 61.25,
  elapsedS: 130,
  track: trackFrom(161),
};
const recorded: Operation = makeOperation(
  { op: 'recordRuns', args: { records: [record] } },
  now,
  [],
);
const detailed: Operation = makeOperation(
  {
    op: 'addRunDetails',
    args: { runId: 'r5', steps: [], track: trackFrom(171), distanceM: 187.75, replacesTrack: true },
  },
  now,
  [],
);
const unit: Operation = makeOperation({ op: 'setUnit', args: { unit: 'mi' } }, now, []);

const state: SyncState = {
  connection: { address: 'https://run.example.com', account: 'a', generation: 'gen-1' },
  confirmed: { version: 3, doc: emptyDocument },
  queue: [
    { id: 'e1', base: 3, operation: imported },
    { id: 'e2', base: 3, operation: unit },
    { id: 'e3', base: 3, operation: recorded },
    { id: 'e4', base: 3, operation: detailed },
  ],
};

function saved(files: Record<string, string> = {}) {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => (data.set(k, v), true),
  };
  saveSyncState(storage, state);
  const read = vi.fn(async (id: string): Promise<string | undefined> => files[id]);
  const load = async () =>
    loadSyncState(storage, today, await readRecordings(storage, { read })) as SyncState;
  return { data, storage, read, load };
}

const allFiles = {
  [recordingId('e1')]: JSON.stringify(recordingsOf(imported)),
  [recordingId('e3')]: JSON.stringify(recordingsOf(recorded)),
  [recordingId('e4')]: JSON.stringify(recordingsOf(detailed)),
};
const tracksIn = ({ queue }: SyncState) =>
  queue.flatMap(({ operation: op }) => {
    if (op.op === 'recordRuns') return op.args.records.map((r) => r.track);
    if (op.op === 'addRunDetails') return [op.args.track];
    if (op.op !== 'importRuns') return [];
    return [...op.args.runs, ...op.args.unreadable].map((r) => r.track);
  });

afterEach(() => void vi.restoreAllMocks());

describe('the recordings of waiting changes', () => {
  it('are named by run, without the runs that have none', () => {
    expect(recordingsOf(imported)).toEqual({ r1: trackFrom(141), r3: trackFrom(151) });
    expect(recordingsOf(recorded)).toEqual({ r4: trackFrom(161) });
    expect(recordingsOf(detailed)).toEqual({ r5: trackFrom(171) });
    expect(recordingsOf(unit)).toBeUndefined();
  });

  it('are not in the stored state, which names the runs that had one', () => {
    const { data } = saved();
    const text = data.get(SYNC_KEY) ?? '';
    for (const hr of [141, 142, 151, 152, 161, 162, 171, 172])
      expect(text).not.toContain(`"hr":${hr}`);
    const { queue } = JSON.parse(text) as { queue: { recordings?: string[] }[] };
    expect(queue.map((e) => e.recordings)).toEqual([['r1', 'r3'], undefined, ['r4'], ['r5']]);
  });

  it('come back whole when the state loads', async () => {
    const { load } = saved(allFiles);
    expect(await load()).toEqual(state);
  });

  it("fall back to the run's own track, then to none, which is logged without naming a run", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { load } = saved({ r1: JSON.stringify(trackFrom(141)), r3: '{' });
    const loaded = await load();
    expect(loaded.queue.map((e) => e.operation.op)).toEqual([
      'importRuns',
      'setUnit',
      'recordRuns',
      'addRunDetails',
    ]);
    expect(tracksIn(loaded)).toEqual([trackFrom(141), [], [], [], []]);
    expect(warn.mock.calls).toEqual([
      ['The recordings of changes waiting to sync were found nowhere, for 3 runs'],
    ]);
  });

  it.each([
    ['is cut off', '{"r4":[{"t"'],
    ['is no list of runs', 'null'],
    ['holds something else', '{"r4":[{"t":"0","d":0}]}'],
  ])("fall back to the run's own track when the file %s", async (_, text) => {
    const { load } = saved({
      ...allFiles,
      [recordingId('e3')]: text,
      r4: JSON.stringify(trackFrom(161)),
    });
    expect(await load()).toEqual(state);
  });

  it('that cannot be read never stop the change from loading', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { load, read } = saved();
    read.mockRejectedValue(new Error('io'));
    expect(tracksIn(await load())).toEqual([[], [], [], [], []]);
    expect(warn).toHaveBeenCalled();
  });

  it('inside a state of an older version still load', async () => {
    const { storage, load, read } = saved();
    storage.setItem(SYNC_KEY, JSON.stringify(state));
    expect(await load()).toEqual(state);
    expect(read).not.toHaveBeenCalled();
  });

  it('are none for a stored state that cannot be read, or without one', async () => {
    const read = vi.fn(async () => undefined);
    for (const text of ['{', 'null', '{"queue":[null]}', null]) {
      expect(await readRecordings({ getItem: () => text }, { read })).toEqual(new Map());
    }
  });
});
