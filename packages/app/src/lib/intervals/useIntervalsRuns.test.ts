import { act, renderHook, waitFor } from '@testing-library/react';
import type { RunSummary } from '@plansays/engine';
import { emptyDocument } from '@plansays/training';
import type { FoundRun, TrainingDocument } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { holdStorage } from '../storage';
import { IntervalsError } from './client';
import type { FoundActivity, IntervalsClient } from './client';
import { createPause } from './pause';
import { RUNS_KEY } from './runs';
import type { Connection } from './sync';
import { useIntervalsRuns } from './useIntervalsRuns';

const keychain = vi.hoisted(() => ({ getKey: vi.fn() }));
vi.mock('../sync/serverConnect', () => ({ ServerConnect: keychain }));
const api = vi.hoisted(() => ({
  activities: vi.fn<IntervalsClient['activities']>(),
  laps: vi.fn<IntervalsClient['laps']>(),
  curves: vi.fn<IntervalsClient['curves']>(),
}));
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  intervalsClient: () => api,
}));

const MINUTE = 60_000;
const run = (id: string): FoundActivity => ({
  id,
  date: '2026-12-26',
  source: 'COROS',
  type: 'Run',
  start: '2026-12-26T07:00:00.000Z',
  elapsedS: 1800,
  movingS: 1800,
  distanceM: 6000,
  indoor: false,
  analyzed: true,
});
const allowed = (): Connection => ({
  name: 'Anna',
  settings: true,
  id: 'i1',
  runsSince: '2026-12-01',
});

type Import = (runs: readonly FoundRun[], isCurrent: () => boolean) => Promise<void>;
type Props = { connection: Connection | undefined; enabled: boolean; unread: boolean };
function open(over: Partial<Props> = {}) {
  const state = { doc: emptyDocument as TrainingDocument, fails: false };
  const imported: string[][] = [];
  const importFound = vi.fn<Import>(async (runs) => {
    const ids = runs.map((r) => r.workoutId);
    imported.push(ids);
    const added = ids.map((id) => ({ id }) as RunSummary);
    state.doc = { ...state.doc, runs: [...state.doc.runs, ...added] };
    if (state.fails) throw new Error('not saved');
  });
  const onCheckEnd = vi.fn();
  const pause = createPause(() => Date.now());
  const initialProps: Props = { connection: allowed(), enabled: true, unread: false, ...over };
  const hook = renderHook(
    (p: Props) => useIntervalsRuns({ ...p, doc: () => state.doc, importFound, pause, onCheckEnd }),
    { initialProps },
  );
  return {
    ...hook,
    state,
    imported,
    importFound,
    onCheckEnd,
    pause,
    now: () => hook.result.current,
    set: (props: Partial<Props>) => hook.rerender({ ...initialProps, ...props }),
  };
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
const comeBack = async () => {
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await settle();
};
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE);
// Holds the next list back until it is let go
const slowList = (found: FoundActivity[] = []) => {
  let answer: () => void = () => undefined;
  api.activities.mockImplementationOnce(
    () => new Promise((resolve) => (answer = () => resolve(found))),
  );
  return () => answer();
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-27T12:00:00') });
  localStorage.clear();
  keychain.getKey.mockResolvedValue({ key: JSON.stringify({ kind: 'token', value: 't' }) });
  api.activities.mockResolvedValue([]);
  api.laps.mockResolvedValue([]);
  api.curves.mockResolvedValue(undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('useIntervalsRuns', () => {
  it('imports the new runs on start, and is settled once the check ended', async () => {
    const answer = slowList([run('i1')]);
    const t = open();
    expect(t.now()).toMatchObject({ state: { kind: 'checking' }, settled: false });
    expect(t.now().isChecking()).toBe(true);
    await settle();
    expect(t.onCheckEnd).not.toHaveBeenCalled();
    answer();
    await waitFor(() => expect(t.now().settled).toBe(true));
    expect(t.imported).toEqual([['icu-i1']]);
    expect(t.now().state).toMatchObject({ kind: 'on', closed: false });
    expect(t.now().isChecking()).toBe(false);
    expect(t.onCheckEnd).toHaveBeenCalledOnce();
  });

  it('is no longer checking when it says that the check ended', async () => {
    const t = open();
    t.onCheckEnd.mockImplementation(() => expect(t.now().isChecking()).toBe(false));
    await waitFor(() => expect(t.onCheckEnd).toHaveReturned());
  });

  it.each<[string, Partial<Props>]>([
    ['off', { connection: undefined }],
    ['notAllowed', { connection: { name: 'Anna', settings: true } }],
    ['unreadable', { unread: true }],
    ['off', { connection: undefined, unread: true }],
  ])('asks for nothing and is settled: %s', async (kind, props) => {
    const t = open(props);
    expect(t.now()).toMatchObject({ state: { kind }, settled: true });
    act(() => t.now().check());
    await comeBack();
    expect(api.activities).not.toHaveBeenCalled();
    expect(t.now().isChecking()).toBe(false);
  });

  it('waits for the end of the welcome, then checks although the last check is recent', async () => {
    localStorage.setItem(RUNS_KEY, JSON.stringify({ checkedAt: new Date().toISOString() }));
    const t = open({ connection: undefined, enabled: false });
    const connection = allowed();
    t.set({ connection, enabled: false });
    await comeBack();
    expect(api.activities).not.toHaveBeenCalled();
    expect(t.now().settled).toBe(true);
    t.set({ connection, enabled: true });
    await waitFor(() => expect(api.activities).toHaveBeenCalledOnce());
  });

  it('checks again on return only after 15 minutes, and from the page at once', async () => {
    const t = open();
    await settle();
    later(14);
    await comeBack();
    expect(api.activities).toHaveBeenCalledTimes(1);
    act(() => t.now().check());
    await settle();
    expect(api.activities).toHaveBeenCalledTimes(2);
    later(15);
    await comeBack();
    expect(api.activities).toHaveBeenCalledTimes(3);
  });

  it('shows the last check of an earlier launch and is settled when none is due', async () => {
    const at = new Date(Date.now() - 5 * MINUTE).toISOString();
    localStorage.setItem(RUNS_KEY, JSON.stringify({ checkedAt: at, closed: true }));
    const t = open();
    expect(t.now()).toMatchObject({ state: { kind: 'on', at, closed: true }, settled: true });
    expect(t.now().isChecking()).toBe(false);
    await settle();
    expect(api.activities).not.toHaveBeenCalled();
  });

  it('checks when the day changes with the app open', async () => {
    vi.setSystemTime(new Date('2026-12-27T23:00:00'));
    const t = open();
    await settle();
    later(30);
    t.set({});
    await settle();
    expect(api.activities).toHaveBeenCalledTimes(1);
    later(31);
    t.set({});
    await settle();
    expect(api.activities).toHaveBeenCalledTimes(2);
  });

  it('checks at once after signing in, and shows nothing of the account before', async () => {
    const t = open();
    await settle();
    const answer = slowList();
    t.set({ connection: { ...allowed(), id: 'i2' } });
    expect(t.now().state).toEqual({ kind: 'checking' });
    await settle();
    expect(api.activities).toHaveBeenCalledTimes(2);
    answer();
    await waitFor(() => expect(t.now().state.kind).toBe('on'));
  });

  it('drops what it read for a connection that was replaced, and asks for the new one', async () => {
    const answer = slowList([run('i1')]);
    const t = open();
    await settle();
    t.set({ connection: { ...allowed(), id: 'i2' } });
    // Coming back meanwhile takes nothing away from it
    await comeBack();
    expect(api.activities).toHaveBeenCalledTimes(1);
    answer();
    await settle();
    expect(api.activities).toHaveBeenCalledTimes(2);
    expect(t.imported).toEqual([]);
    expect(t.onCheckEnd).toHaveBeenCalledOnce();
  });

  it('imports nothing once disconnected', async () => {
    const answer = slowList([run('i1')]);
    const t = open();
    await settle();
    t.set({ connection: undefined });
    expect(t.now().state).toEqual({ kind: 'off' });
    answer();
    await waitFor(() => expect(t.onCheckEnd).toHaveBeenCalledOnce());
    expect(api.laps).not.toHaveBeenCalled();
    expect(t.imported).toEqual([]);
    expect(t.now()).toMatchObject({ state: { kind: 'off' }, settled: true });
  });

  it('does nothing while storage is held, also when it is taken during a check', async () => {
    api.activities.mockResolvedValue([run('i1')]);
    const answer = slowList([run('i1')]);
    const t = open();
    await settle();
    const hold = holdStorage();
    try {
      answer();
      await settle();
      act(() => t.now().check());
      await settle();
      expect(api.activities).toHaveBeenCalledOnce();
      expect(t.imported).toEqual([]);
      expect(t.now().settled).toBe(true);
    } finally {
      hold.release();
    }
    await comeBack();
    await waitFor(() => expect(t.imported).toEqual([['icu-i1']]));
  });

  it('asks for nothing during the pause that sending started', async () => {
    const t = open();
    await settle();
    t.pause.start();
    act(() => t.now().check());
    await settle();
    expect(api.activities).toHaveBeenCalledOnce();
    expect(t.now().state).toEqual({ kind: 'offline' });
  });

  it('says why a check failed', async () => {
    api.activities.mockRejectedValue(new IntervalsError('forbidden'));
    const t = open();
    await waitFor(() => expect(t.now().settled).toBe(true));
    expect(t.now().state).toEqual({ kind: 'notAllowed' });
  });

  it('brings a run that was not saved again until it is', async () => {
    api.activities.mockResolvedValue([run('i1')]);
    const t = open();
    t.state.fails = true;
    await waitFor(() => expect(t.now().state).toEqual({ kind: 'failed' }));
    t.state.fails = false;
    act(() => t.now().check());
    await settle();
    expect(t.imported).toEqual([['icu-i1'], ['icu-i1']]);
    act(() => t.now().check());
    await settle();
    expect(t.imported).toHaveLength(2);
  });

  describe('with the app in the background', () => {
    const show = (state: DocumentVisibilityState) =>
      void vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);

    it('puts a due check off until the app is opened, and still counts it', async () => {
      show('hidden');
      api.activities.mockResolvedValue([run('i1')]);
      const t = open();
      await comeBack();
      act(() => t.now().check());
      await settle();
      expect(keychain.getKey).not.toHaveBeenCalled();
      expect(api.activities).not.toHaveBeenCalled();
      expect(t.now().settled).toBe(false);
      expect(t.now().isChecking()).toBe(true);
      expect(t.onCheckEnd).not.toHaveBeenCalled();
      show('visible');
      await comeBack();
      await waitFor(() => expect(t.now().settled).toBe(true));
      expect(t.imported).toEqual([['icu-i1']]);
      expect(api.activities).toHaveBeenCalledOnce();
      expect(t.now().isChecking()).toBe(false);
      expect(t.onCheckEnd).toHaveBeenCalledOnce();
    });

    it('counts none when none is due, but one that falls due there', async () => {
      localStorage.setItem(RUNS_KEY, JSON.stringify({ checkedAt: new Date().toISOString() }));
      show('hidden');
      const t = open();
      expect(t.now().settled).toBe(true);
      expect(t.now().isChecking()).toBe(false);
      later(15);
      expect(t.now().isChecking()).toBe(true);
      t.set({ connection: undefined });
      expect(t.now().isChecking()).toBe(false);
    });

    it('keeps what the page or a connect asked for', async () => {
      localStorage.setItem(RUNS_KEY, JSON.stringify({ checkedAt: new Date().toISOString() }));
      const t = open();
      show('hidden');
      t.set({ connection: allowed() });
      expect(t.now().isChecking()).toBe(true);
      show('visible');
      await comeBack();
      expect(api.activities).toHaveBeenCalledOnce();
    });

    it('finishes a check that runs, and starts none that waits', async () => {
      const answer = slowList([run('i1')]);
      const t = open();
      await settle();
      act(() => t.now().check());
      show('hidden');
      answer();
      await settle();
      await waitFor(() => expect(t.imported).toEqual([['icu-i1']]));
      await settle();
      expect(api.activities).toHaveBeenCalledOnce();
    });
  });

  it('does not import for a connection that ended while the import waited for its turn', async () => {
    api.activities.mockResolvedValue([run('i1')]);
    const t = open();
    let wanted: (() => boolean) | undefined;
    t.importFound.mockImplementationOnce(async (_, isCurrent) => void (wanted = isCurrent));
    await waitFor(() => expect(wanted?.()).toBe(true));
    t.set({ connection: undefined });
    expect(wanted?.()).toBe(false);
  });
});
