import type { IsoDate } from '@plansays/engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import exportText from '../../../training/src/fixtures/format9/export.json?raw';
import savedPhone from '../../../training/src/fixtures/format9/phone.json';
import { ACTIVITIES_KEY } from './activityStore';
import type { ExportSnapshot } from './export/collect';
import { PLAN_KEY, loadPlan } from './planStore';
import { mergeRestore } from './restore/merge';
import { readRestoreFile } from './restore/read';
import { RUN_SUMMARIES_KEY, loadRuns } from './runStore';
import { checkStoredFormat } from './storedFormat';
import { SYNC_KEY, loadSyncState } from './sync/state';

// Files with what the first app after 1.2.0 added to format 8 (see packages/training/src/format9.test.ts)
const today = '2026-12-29' as IsoDate;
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

it('a plan taken over from elsewhere is read as it is', () => {
  const storage = storageOf(phone);
  expect(checkStoredFormat({ ...storage, setItem: () => true })).toBe('ok');
  const { plan, history } = JSON.parse(phone[PLAN_KEY] ?? '') as {
    plan: { takeover: { source: string } };
    history: unknown[];
  };
  expect(plan.takeover.source).toBe('plan-w');
  expect(history).toHaveLength(1);
  expect(loadPlan(storage)).toMatchObject({ status: 'ok', current: { plan, history } });
  const { runs, dropped } = loadRuns(storage);
  expect(dropped).toBe(0);
  expect(runs).toEqual(JSON.parse(phone[RUN_SUMMARIES_KEY] ?? ''));
});

it('a phone keeps the plan of its server and a takeover that waits to be sent', () => {
  const state = loadSyncState(storageOf(phone), today);
  expect(state).toEqual(JSON.parse(phone[SYNC_KEY] ?? ''));
  if (typeof state !== 'object') throw new Error('expected the state of the sync');
  expect(state.queue.map(({ operation }) => operation.op)).toEqual(['takeOver']);
});

it('an export of version 9 restores with the plan, its runs and its strength', () => {
  const file = readRestoreFile(exportText, today);
  if (typeof file === 'string') throw new Error(`refused: ${file}`);
  const { training, runs, activities } = JSON.parse(exportText) as ExportSnapshot;
  expect(file).toMatchObject({ planState: 'ok', unreadable: [], incomplete: false });
  expect(file.snapshot.training).toEqual(training);
  const here = { storage: storageOf({}), trackIds: [] };
  const { set } = mergeRestore(file, here, new Date(2026, 11, 29, 12)).changes;
  expect(JSON.parse(set.get(PLAN_KEY) ?? '')).toMatchObject({ plan: training?.plan });
  expect(JSON.parse(set.get(RUN_SUMMARIES_KEY) ?? '')).toHaveLength(runs.length);
  expect(JSON.parse(set.get(ACTIVITIES_KEY) ?? '')).toEqual(activities);
});
