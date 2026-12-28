import type { IsoDate } from '@plansays/engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import exportText from '../../../training/src/fixtures/format8/export.json?raw';
import savedPhone from '../../../training/src/fixtures/format8/phone.json';
import type { ExportSnapshot } from './export/collect';
import { mergeRestore } from './restore/merge';
import { readRestoreFile } from './restore/read';
import { RUN_SUMMARIES_KEY, loadRuns, loadTrack } from './runStore';
import { checkStoredFormat } from './storedFormat';
import { readRecordings } from './sync/recordings';
import { SYNC_KEY, loadSyncState } from './sync/state';
import { webTrackStore } from './trackStore';

// Files with what the first app after 1.1.0 added to format 7 (see packages/training/src/format8.test.ts)
const today = '2026-12-28' as IsoDate;
const phone: Record<string, string> = savedPhone;

const storageOf = (values: Record<string, string>) => ({
  getItem: (key: string) => values[key] ?? null,
  setItem: (key: string): boolean => {
    throw new Error(`reading repairs nothing, but wrote ${key}`);
  },
  removeItem: (key: string) => {
    throw new Error(`reading removes nothing, but removed ${key}`);
  },
  keys: () => Object.keys(values),
  loaded: () => true,
});

const { runs: exported } = JSON.parse(exportText) as {
  runs: (ExportSnapshot['runs'][number] & { track: unknown[] })[];
};
const trackOf = (id: string) => exported.find((r) => r.id === id)?.track;

beforeEach(() => void vi.spyOn(console, 'warn'));
afterEach(() => {
  // A reader says so when it drops something
  expect(console.warn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it('runs with an average heart rate and with details are read as they are', async () => {
  const storage = storageOf(phone);
  expect(checkStoredFormat({ ...storage, setItem: () => true })).toBe('ok');
  const { runs, dropped } = loadRuns(storage);
  expect(dropped).toBe(0);
  expect(runs).toEqual(JSON.parse(phone[RUN_SUMMARIES_KEY] ?? ''));
  expect(runs.map((r) => [r.id, r.avgHr, r.hasTrack])).toEqual([
    ['icu-i103', 148.5, false],
    ['icu-i102', 141, true],
    ['icu-i101', 139, true],
  ]);
  expect(await loadTrack(webTrackStore(storage), 'icu-i102')).toEqual(trackOf('icu-i102'));
});

it('a phone keeps the runs of its server and details that wait to be sent, with their track', async () => {
  const storage = storageOf(phone);
  const recordings = await readRecordings(storage, webTrackStore(storage));
  const state = loadSyncState(storage, today, recordings);
  if (typeof state !== 'object') throw new Error('expected the state of the sync');
  const stored = JSON.parse(phone[SYNC_KEY] ?? '') as typeof state;
  expect(state.confirmed).toEqual(stored.confirmed);
  expect(state.queue.map(({ operation }) => [operation.op, operation.args])).toEqual([
    ['addRunDetails', { runId: 'icu-i101', steps: [], track: trackOf('icu-i101') }],
  ]);
});

it('an export of version 8 restores with its runs', () => {
  const file = readRestoreFile(exportText, today);
  if (typeof file === 'string') throw new Error(`refused: ${file}`);
  expect(file).toMatchObject({ unreadable: [], incomplete: false });
  const { runs } = loadRuns(storageOf(phone));
  expect(file.snapshot.runs).toEqual(runs);
  const here = { storage: storageOf({}), trackIds: [] };
  const { changes, tracks } = mergeRestore(file, here, new Date(2026, 11, 28, 12));
  expect(JSON.parse(changes.set.get(RUN_SUMMARIES_KEY) ?? '')).toEqual(runs);
  expect(Object.fromEntries(tracks)).toEqual({
    'icu-i102': trackOf('icu-i102'),
    'icu-i101': trackOf('icu-i101'),
  });
});
