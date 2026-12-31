import type { IsoDate } from '@plansays/engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import exportText from '../../../training/src/fixtures/format12/export.json?raw';
import savedPhone from '../../../training/src/fixtures/format12/phone.json';
import type { ExportSnapshot } from './export/collect';
import { PLAN_KEY, loadPlan } from './planStore';
import { mergeRestore } from './restore/merge';
import { readRestoreFile } from './restore/read';
import { checkStoredFormat } from './storedFormat';
import { SYNC_KEY, loadSyncState } from './sync/state';

// Files with what the second app after 1.5.0 added to format 11 (see packages/training/src/format12.test.ts)
const today = '2026-12-31' as IsoDate;
const phone: Record<string, string> = savedPhone;

const storageOf = (values: Record<string, string>) => ({
  getItem: (key: string) => values[key] ?? null,
  setItem: () => true,
  removeItem: () => true,
  loaded: () => true,
});

beforeEach(() => void vi.spyOn(console, 'warn'));
afterEach(() => {
  // A reader says so when it drops something
  expect(console.warn).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it('a plan whose strength changed is read as it is', () => {
  const storage = storageOf(phone);
  expect(checkStoredFormat(storage)).toBe('ok');
  const { plan, history } = JSON.parse(phone[PLAN_KEY] ?? '') as {
    plan: { adjustments: { kind: string }[] };
    history: unknown[];
  };
  expect(plan.adjustments.map((r) => r.kind)).toEqual(['strength', 'strength']);
  expect(history).toHaveLength(2);
  expect(loadPlan(storage)).toMatchObject({ status: 'ok', current: { plan, history } });
});

it('a phone keeps the plan of its server and a change of strength that waits to be sent', () => {
  const state = loadSyncState(storageOf(phone), today);
  expect(state).toEqual(JSON.parse(phone[SYNC_KEY] ?? ''));
  if (typeof state !== 'object') throw new Error('expected the state of the sync');
  expect(state.queue.map(({ operation }) => operation.op)).toEqual(['changeStrength']);
});

it('an export of version 12 restores with the plan and its changes', () => {
  const file = readRestoreFile(exportText, today);
  if (typeof file === 'string') throw new Error(`refused: ${file}`);
  const { training } = JSON.parse(exportText) as ExportSnapshot;
  expect(file).toMatchObject({ planState: 'ok', unreadable: [], incomplete: false });
  expect(file.snapshot.training).toEqual(training);
  const here = { storage: storageOf({}), trackIds: [] };
  const { set } = mergeRestore(file, here, new Date(2026, 11, 31, 12)).changes;
  expect(JSON.parse(set.get(PLAN_KEY) ?? '')).toMatchObject({ plan: training?.plan });
});
