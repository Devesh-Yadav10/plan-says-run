import type { IsoDate } from '@plansays/engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import exportText from '../../../training/src/fixtures/format10/export.json?raw';
import savedPhone from '../../../training/src/fixtures/format10/phone.json';
import { IMPORT_KEY, loadImportState } from './import/importState';
import { mergeRestore } from './restore/merge';
import { readRestoreFile } from './restore/read';
import { RUN_SUMMARIES_KEY, loadRuns } from './runStore';
import { checkStoredFormat } from './storedFormat';

// Files with what the first app after 1.3.0 added to format 9 (see packages/training/src/format10.test.ts)
const today = '2026-12-30' as IsoDate;
const phone: Record<string, string> = savedPhone;

const storageOf = (values: Record<string, string>) => ({
  getItem: (key: string) => values[key] ?? null,
  setItem: (key: string): boolean => {
    throw new Error(`reading repairs nothing, but wrote ${key}`);
  },
  removeItem: (key: string) => {
    throw new Error(`reading removes nothing, but removed ${key}`);
  },
  loaded: () => true,
});

beforeEach(() => void vi.spyOn(console, 'warn'));
afterEach(() => {
  // A reader says so when it drops something
  expect(console.warn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it('treadmill runs of our watch app are read as they are, also those that wait', () => {
  const storage = storageOf(phone);
  expect(checkStoredFormat({ ...storage, setItem: () => true })).toBe('ok');
  const { runs, dropped } = loadRuns(storage);
  expect(dropped).toBe(0);
  expect(runs).toEqual(JSON.parse(phone[RUN_SUMMARIES_KEY] ?? ''));
  expect(runs.map((r) => r.distanceFrom)).toEqual(['speed', 'speed']);
  const state = loadImportState(storage);
  expect(state).toEqual(JSON.parse(phone[IMPORT_KEY] ?? ''));
  expect(state.treadmill.map((t) => t.speeds?.isComplete)).toEqual([false, true]);
});

it('an export of version 10 restores with its runs', () => {
  const file = readRestoreFile(exportText, today);
  if (typeof file === 'string') throw new Error(`refused: ${file}`);
  expect(file).toMatchObject({ unreadable: [], incomplete: false });
  const { runs } = loadRuns(storageOf(phone));
  expect(file.snapshot.runs).toEqual(runs);
  const here = { storage: storageOf({}), trackIds: [] };
  const { set } = mergeRestore(file, here, new Date(2026, 11, 30, 12)).changes;
  expect(JSON.parse(set.get(RUN_SUMMARIES_KEY) ?? '')).toEqual(runs);
});
