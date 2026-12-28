import { act, renderHook, waitFor } from '@testing-library/react';
import type { NativeHistoryRun } from '@plansays/capacitor-watch';
import type { RunRecord } from '@plansays/engine';
import { afterEach, beforeEach, vi } from 'vitest';
import { emptyDocument } from '@plansays/training';
import { RUN_SUMMARIES_KEY, loadRuns } from '../runStore';
import { readWriteStorage } from '../storage';
import type { TrackStore } from '../trackStore';
import { createTrainingStore } from '../trainingStore';
import type { TrainingStore } from '../trainingStore';
import { BACKFILL_KEY, BACKFILL_PAGE } from './backfill';
import type { BackfillState } from './backfill';
import { useBackfill } from './useBackfill';

const plugin = vi.hoisted(() => ({
  status: vi.fn(),
  historyCount: vi.fn(),
  historyRuns: vi.fn(),
  markHandled: vi.fn(),
}));
const platform = vi.hoisted(() => ({ name: 'ios' }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@capacitor/core')>();
  return { ...core, Capacitor: { ...core.Capacitor, getPlatform: () => platform.name } };
});
const replaced = vi.hoisted(() => ({ is: false }));
vi.mock('../health/forget', () => ({ isTrainingReplaced: () => replaced.is }));
vi.mock('@plansays/capacitor-watch', () => ({ RunImport: plugin }));
const flushStorage = vi.hoisted(() => vi.fn());
vi.mock('../storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage')>()),
  flushStorage,
}));

const WINDOW = '2026-12-15T08:00:00.000Z';
const historyRun = (id: string, end: string): NativeHistoryRun => ({
  workoutId: id,
  start: new Date(Date.parse(end) - 1_800_000).toISOString(),
  end,
  indoor: false,
  distanceM: 5000,
  movingS: 1800,
  elapsedS: 1800,
  track: [{ t: 60, d: 200 }],
  source: { bundleId: 'com.apple.health.test', name: 'Watch' },
});

const page1 = [historyRun('b', '2026-12-10T02:00:00.000Z')];
const page2 = [historyRun('a', '2026-12-09T02:00:00.000Z')];

let saveRuns: ReturnType<typeof vi.fn<(records: readonly RunRecord[]) => Promise<boolean>>>;
// The store as the hook sees it: the records of each recordRuns operation go to saveRuns
const dispatchRuns: TrainingStore['dispatchRuns'] = async (op) => {
  if (op.op !== 'recordRuns') throw new Error(`unexpected ${op.op}`);
  const saved = await saveRuns(op.args.records);
  return { outcome: { kind: 'none' }, saved, archiveFailed: false, logUnsaved: false };
};
const runsUnwritten = () => false;
const stored = (): BackfillState | null => {
  const raw = localStorage.getItem(BACKFILL_KEY);
  return raw === null ? null : (JSON.parse(raw) as BackfillState);
};
const visible = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));

beforeEach(() => {
  localStorage.clear();
  flushStorage.mockResolvedValue(undefined);
  plugin.historyCount.mockResolvedValue({ total: 2, before: WINDOW });
  plugin.historyRuns
    .mockResolvedValueOnce({ runs: page1 })
    .mockResolvedValueOnce({ runs: page2 })
    .mockResolvedValue({ runs: [] });
  saveRuns = vi.fn(() => Promise.resolve(true));
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  plugin.historyCount.mockReset();
  plugin.historyRuns.mockReset();
  flushStorage.mockReset();
});

describe('useBackfill', () => {
  it('reads every page until an empty one', async () => {
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(saveRuns.mock.calls.map(([r]) => r.map((x) => x.id))).toEqual([['b'], ['a']]);
    expect(result.current.progress).toEqual({ read: 2, total: 2, at: page2[0]?.end });
    expect(result.current.failed).toBe(false);
    expect(stored()).toMatchObject({ done: true, read: 2 });
    // The iPhone's plugin keeps no list of past runs
    expect(plugin.markHandled).not.toHaveBeenCalled();
  });

  it('saves and flushes the records before the cursor', async () => {
    const order: string[] = [];
    saveRuns.mockImplementation(() => {
      order.push('saveRuns');
      return Promise.resolve(true);
    });
    flushStorage.mockImplementation((keys: string[]) => {
      order.push(`flush ${keys.join()}`);
      return Promise.resolve();
    });
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(order.slice(0, 3)).toEqual([
      'saveRuns',
      `flush ${RUN_SUMMARIES_KEY}`,
      `flush ${BACKFILL_KEY}`,
    ]);
  });

  it('resumes from the stored cursor after a restart', async () => {
    let release: (v: { runs: NativeHistoryRun[] }) => void = () => undefined;
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockResolvedValueOnce({ runs: page1 })
      .mockReturnValueOnce(new Promise((r) => (release = r)))
      .mockResolvedValue({ runs: [] });
    const first = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledTimes(2));
    first.unmount();
    release({ runs: page2 });

    plugin.historyRuns.mockClear();
    plugin.historyCount.mockClear();
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(plugin.historyCount).not.toHaveBeenCalled();
    expect(plugin.historyRuns.mock.calls[0]?.[0]).toEqual({
      before: page1[0]?.end,
      excluding: ['b'],
      limit: BACKFILL_PAGE,
    });
  });

  it('saves records before the cursor', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    saveRuns.mockResolvedValue(false);
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(stored()).toBeNull();
    expect(result.current.done).toBe(false);
  });

  it('moves the cursor past runs held only in memory once their records are written', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let failing = true;
    const tracks: TrackStore = {
      read: async () => undefined,
      write: async (id) => {
        if (failing) throw new Error(`Could not write the track ${id}`);
      },
      remove: async () => undefined,
      list: async () => [],
    };
    const store = createTrainingStore(emptyDocument, {
      storage: readWriteStorage,
      tracks: () => tracks,
      flush: () => Promise.resolve(),
      fitnessWritable: true,
      fitnessStored: true,
      held: () => false,
    });
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockResolvedValueOnce({ runs: page1 })
      .mockResolvedValueOnce({ runs: page1 })
      .mockResolvedValue({ runs: [] });
    const { result } = renderHook(() =>
      useBackfill({
        active: true,
        storedIds: store.doc().runs.map((r) => r.id),
        dispatchRuns: store.dispatchRuns,
        runsUnwritten: store.runsUnwritten,
      }),
    );
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(store.doc().runs.map((r) => r.id)).toEqual(['b']);

    // Read again, the run is in the document but not on disk
    await visible();
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(stored()).toBeNull();

    failing = false;
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockResolvedValueOnce({ runs: page1 }).mockResolvedValue({ runs: [] });
    await visible();
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(loadRuns(readWriteStorage).runs.map((r) => r.id)).toEqual(['b']);
    expect(stored()).toMatchObject({ before: page1[0]?.end });
  });

  it('tries again on the next visibility change and clears the failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    saveRuns.mockResolvedValueOnce(false);
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.failed).toBe(true));
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockResolvedValueOnce({ runs: page1 }).mockResolvedValue({ runs: [] });
    await visible();
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(result.current.failed).toBe(false);
  });

  it('pauses while the phone is locked', async () => {
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockResolvedValueOnce({ runs: page1 })
      .mockRejectedValueOnce({ code: 'locked' })
      .mockResolvedValue({ runs: [] });
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.progress?.read).toBe(1));
    expect(result.current.failed).toBe(false);
    expect(result.current.done).toBe(false);
    expect(stored()).toMatchObject({ before: page1[0]?.end, read: 1 });

    await visible();
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(plugin.historyRuns.mock.calls[2]?.[0]).toMatchObject({ before: page1[0]?.end });
  });

  it('does not save runs already stored', async () => {
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: ['b'], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(saveRuns.mock.calls.map(([r]) => r.map((x) => x.id))).toEqual([['a']]);
  });

  it('does nothing when not active', async () => {
    const { result } = renderHook(() =>
      useBackfill({ active: false, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await visible();
    await act(() => Promise.resolve());
    expect(plugin.historyCount).not.toHaveBeenCalled();
    expect(plugin.historyRuns).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ progress: undefined, done: false, failed: false });
  });

  it('counts again on resume when Health had no runs', async () => {
    plugin.historyCount.mockResolvedValue({ total: 0, before: WINDOW });
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(result.current.progress).toEqual({ read: 0, total: 0 });
    // Not stored, so a launch counts again too
    expect(stored()).toBeNull();

    // The runner allows access in Settings, then comes back
    const three = [
      historyRun('c', '2026-12-10T03:00:00.000Z'),
      historyRun('b', '2026-12-10T02:00:00.000Z'),
      historyRun('a', '2026-12-10T01:00:00.000Z'),
    ];
    plugin.historyCount.mockResolvedValue({ total: 3, before: WINDOW });
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockResolvedValueOnce({ runs: three }).mockResolvedValue({ runs: [] });
    await visible();
    await waitFor(() => expect(result.current.progress).toMatchObject({ read: 3, total: 3 }));
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(saveRuns.mock.calls.map(([r]) => r.map((x) => x.id))).toEqual([['c', 'b', 'a']]);
  });

  it('stops after done', async () => {
    const { result } = renderHook(() =>
      useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }),
    );
    await waitFor(() => expect(result.current.done).toBe(true));
    plugin.historyRuns.mockClear();
    plugin.historyCount.mockClear();
    await visible();
    await act(() => Promise.resolve());
    expect(plugin.historyRuns).not.toHaveBeenCalled();
    expect(plugin.historyCount).not.toHaveBeenCalled();

    // A launch after the backfill finished reads nothing either
    renderHook(() => useBackfill({ active: true, storedIds: [], dispatchRuns, runsUnwritten }));
    await act(() => Promise.resolve());
    expect(plugin.historyRuns).not.toHaveBeenCalled();
  });
});

describe('useBackfill on Android', () => {
  const ids = () => saveRuns.mock.calls.map(([r]) => r.map((x) => x.id));
  const acked = () =>
    plugin.markHandled.mock.calls.map(([o]) => (o as { workoutIds: string[] }).workoutIds);
  const opened = (active = true, storedIds: string[] = []) =>
    renderHook(
      (props: { active: boolean }) =>
        useBackfill({ ...props, storedIds, dispatchRuns, runsUnwritten }),
      {
        initialProps: { active },
      },
    );
  const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    platform.name = 'android';
    replaced.is = false;
    plugin.markHandled.mockResolvedValue(undefined);
    plugin.status.mockResolvedValue({ historyAsked: true });
    vi.useFakeTimers({ toFake: ['Date'] });
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    platform.name = 'ios';
    vi.useRealTimers();
    plugin.markHandled.mockReset();
    plugin.status.mockReset();
  });

  it('acknowledges the runs of a page once they are on disk, and before the cursor moves', async () => {
    const order: string[] = [];
    flushStorage.mockImplementation(async (keys: string[]) => void order.push(keys.join()));
    plugin.markHandled.mockImplementation(async () => void order.push('acknowledged'));
    const { result } = opened();
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(order.slice(0, 3)).toEqual([RUN_SUMMARIES_KEY, 'acknowledged', BACKFILL_KEY]);
    expect(acked()).toEqual([['b'], ['a']]);
  });

  it('acknowledges also a run it holds already or leaves out', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockResolvedValueOnce({ runs: [...page1, { ...page2[0], distanceM: -1 }] })
      .mockResolvedValue({ runs: [] });
    const { result } = opened(true, ['b']);
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(ids()).toEqual([]);
    expect(acked()).toEqual([['b', 'a']]);
  });

  it('acknowledges nothing that was not saved, and goes on from there after a return', async () => {
    saveRuns.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const { result } = opened();
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(acked()).toEqual([['b']]);
    expect(stored()).toMatchObject({ before: page1[0]?.end, read: 1 });
    expect(error.mock.calls).toEqual([['Reading past runs failed: Error']]);
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockResolvedValueOnce({ runs: page2 }).mockResolvedValue({ runs: [] });
    later(15);
    await visible();
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(acked()).toEqual([['b'], ['a']]);
    expect(plugin.historyCount).toHaveBeenCalledOnce();
    expect(result.current.progress).toMatchObject({ read: 2, total: 2 });
  });

  it('acknowledges nothing while other training takes the place of this one', async () => {
    replaced.is = true;
    opened();
    await waitFor(() => expect(saveRuns).toHaveBeenCalledOnce());
    await act(() => Promise.resolve());
    expect(plugin.markHandled).not.toHaveBeenCalled();
    expect(stored()).toBeNull();
  });

  it('moves no cursor from then on, also past a page without runs', async () => {
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockResolvedValueOnce({ runs: page1 }).mockImplementationOnce(async () => {
      replaced.is = true;
      localStorage.removeItem(BACKFILL_KEY);
      return { runs: [] };
    });
    const { result } = opened();
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledTimes(2));
    await act(() => Promise.resolve());
    expect(stored()).toBeNull();
    expect(result.current.done).toBe(false);
  });

  it("remembers that there were none, and doesn't count again by itself", async () => {
    plugin.historyCount.mockResolvedValue({ total: 0, before: WINDOW });
    const first = opened();
    await waitFor(() => expect(first.result.current.done).toBe(true));
    await visible();
    first.unmount();
    expect(opened().result.current).toMatchObject({ done: true, progress: { read: 0, total: 0 } });
    await act(() => Promise.resolve());
    expect(plugin.historyCount).toHaveBeenCalledOnce();
  });

  it('looks again from the start when asked, and only then', async () => {
    const { result } = opened();
    await waitFor(() => expect(result.current.done).toBe(true));
    plugin.historyCount.mockResolvedValue({ total: 0, before: WINDOW });
    await visible();
    expect(plugin.historyCount).toHaveBeenCalledOnce();
    act(() => result.current.restart());
    await waitFor(() => expect(result.current.progress).toEqual({ read: 0, total: 0 }));
    expect(plugin.historyCount).toHaveBeenCalledTimes(2);
    expect(ids()).toEqual([['b'], ['a']]);
  });

  it('a page under way when it starts again saves its runs but moves no cursor', async () => {
    let answer: () => void = () => undefined;
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockReturnValueOnce(new Promise((r) => (answer = () => r({ runs: page1 }))))
      .mockResolvedValueOnce({ runs: page2 })
      .mockResolvedValue({ runs: [] });
    const { result } = opened();
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledOnce());
    plugin.historyCount.mockResolvedValue({ total: 1, before: WINDOW });
    act(() => result.current.restart());
    answer();
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(plugin.historyCount).toHaveBeenCalledTimes(2);
    expect(plugin.historyRuns.mock.calls[1]?.[0]).toMatchObject({ before: WINDOW });
    expect(acked()).toEqual([['b'], ['a']]);
    expect(result.current.progress).toMatchObject({ read: 1, total: 1 });
  });

  it('forgets how far it came once the connection is gone, also with a page under way', async () => {
    let fail: () => void = () => undefined;
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockResolvedValueOnce({ runs: page1 })
      .mockReturnValueOnce(new Promise((_, reject) => (fail = () => reject(new Error('private')))));
    const { result, rerender } = opened();
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledTimes(2));
    expect(stored()).toMatchObject({ read: 1 });
    rerender({ active: false });
    act(() => result.current.forget());
    await act(async () => fail());
    expect(stored()).toBeNull();
    expect(result.current).toMatchObject({ progress: undefined, done: false, failed: false });
    expect(error).not.toHaveBeenCalled();
  });

  it('goes on at once when asked after a failure', async () => {
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockResolvedValueOnce({ runs: page1 })
      .mockRejectedValueOnce(new Error('private'));
    const { result } = opened();
    await waitFor(() => expect(result.current.failed).toBe(true));
    plugin.historyRuns.mockResolvedValueOnce({ runs: page2 }).mockResolvedValue({ runs: [] });
    act(() => result.current.goOn());
    expect(result.current.failed).toBe(false);
    await waitFor(() => expect(result.current.done).toBe(true));
    expect(plugin.historyCount).toHaveBeenCalledOnce();
  });

  // Health Connect limits how much an app may ask
  it('goes on by itself only 15 minutes after a failure', async () => {
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockRejectedValue(new Error('private'));
    const { result, rerender } = opened();
    await waitFor(() => expect(result.current.failed).toBe(true));
    later(14);
    await visible();
    rerender({ active: false });
    rerender({ active: true });
    await act(() => Promise.resolve());
    expect(plugin.historyRuns).toHaveBeenCalledOnce();
    expect(result.current.failed).toBe(true);
    later(1);
    plugin.historyRuns.mockResolvedValueOnce({ runs: page1 }).mockResolvedValue({ runs: [] });
    await visible();
    await waitFor(() => expect(result.current.done).toBe(true));
  });

  it('does not go on at once after a failure when the runner came back meanwhile', async () => {
    let fail: () => void = () => undefined;
    plugin.historyRuns.mockReset();
    plugin.historyRuns
      .mockReturnValueOnce(new Promise((_, reject) => (fail = () => reject(new Error('private')))))
      .mockResolvedValue({ runs: [] });
    const { result } = opened();
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledOnce());
    await visible();
    await act(async () => fail());
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(plugin.historyRuns).toHaveBeenCalledOnce();
  });

  it('a disconnect while a page is read is no failure', async () => {
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockImplementationOnce(async () => {
      plugin.status.mockResolvedValue({ historyAsked: false });
      throw new Error('private');
    });
    const { result } = opened();
    await waitFor(() => expect(plugin.status).toHaveBeenCalledOnce());
    await act(() => Promise.resolve());
    expect(result.current.failed).toBe(false);
    expect(error).not.toHaveBeenCalled();
    expect(plugin.historyRuns).toHaveBeenCalledOnce();
  });

  // Android lets an app read only while it is on the screen
  it('waits while the app is off the screen, which is no failure', async () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    plugin.historyRuns.mockReset();
    plugin.historyRuns.mockResolvedValueOnce({ runs: page1 }).mockImplementationOnce(async () => {
      state.mockReturnValue('hidden');
      throw new Error('private');
    });
    const { result } = opened();
    await waitFor(() => expect(plugin.historyRuns).toHaveBeenCalledTimes(2));
    await act(() => Promise.resolve());
    expect(result.current.failed).toBe(false);
    plugin.historyRuns.mockResolvedValueOnce({ runs: page2 }).mockResolvedValue({ runs: [] });
    await visible();
    expect(plugin.historyRuns).toHaveBeenCalledTimes(2);
    state.mockReturnValue('visible');
    await visible();
    await waitFor(() => expect(result.current.done).toBe(true));
  });
});
