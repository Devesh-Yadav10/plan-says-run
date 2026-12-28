import { useSyncExternalStore } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { RunRecord } from '@plansays/engine';
import { emptyDocument, makeOperation } from '@plansays/training';
import { vi } from 'vitest';
import { holdStorage, readStorage, readWriteStorage } from '../storage';
import { createTrainingStore } from '../trainingStore';
import type { RunsOperation, TrainingStore } from '../trainingStore';
import { IntervalsError } from './client';
import type { IntervalsClient, IntervalsFailure } from './client';
import { noDetailsOf, noteNoDetails } from './past';
import { createPause } from './pause';
import { createRunsCheck } from './runs';
import type { Connection } from './sync';
import { useRunDetails } from './useRunDetails';

const keychain = vi.hoisted(() => ({ getKey: vi.fn() }));
vi.mock('../sync/serverConnect', () => ({ ServerConnect: keychain }));
const api = vi.hoisted(() => ({
  laps: vi.fn<IntervalsClient['laps']>(),
  curves: vi.fn<IntervalsClient['curves']>(),
}));
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  intervalsClient: () => api,
}));

const LAPS = [{ durationS: 300, distanceM: 1000 }];
const CURVES = { time: [0, 5, 10], distance: [0, 15, 30], heartRate: [140, 150, 152] };
const TRACK = [
  { t: 5, d: 15, hr: 150 },
  { t: 10, d: 30, hr: 152 },
];
const ALLOWED: Connection = { name: 'Anna', settings: true, runsSince: '2026-12-01' };
const past: RunRecord = {
  id: 'icu-i1',
  source: { bundleId: 'icu.intervals.coros', app: 'COROS' },
  start: '2026-11-30T07:00:00.000Z',
  end: '2026-11-30T07:30:00.000Z',
  date: '2026-11-30',
  location: 'outdoor',
  distanceM: 6000,
  movingS: 1800,
  elapsedS: 1800,
  avgHr: 150,
  track: [],
};
const operation = (body: Pick<RunsOperation, 'op' | 'args'>) =>
  makeOperation(
    body as Parameters<typeof makeOperation>[0],
    { today: '2026-12-15', at: '2026-12-15T11:00:00.000Z' },
    [],
  ) as RunsOperation;

// A phone that holds the past run. write: before a track is on disk
async function phone(write: () => Promise<void> = async () => undefined) {
  const files = new Map<string, string>();
  const store = createTrainingStore(emptyDocument, {
    storage: readWriteStorage,
    tracks: () => ({
      read: async (id) => files.get(id),
      async write(id, data) {
        await write();
        files.set(id, data);
      },
      remove: async (id) => void files.delete(id),
      list: async () => [...files.keys()],
    }),
    flush: async () => undefined,
    fitnessWritable: true,
    fitnessStored: true,
    held: () => false,
  });
  await store.dispatchRuns(operation({ op: 'recordRuns', args: { records: [past] } }));
  const dispatchRuns = vi.fn<TrainingStore['dispatchRuns']>((op) => store.dispatchRuns(op));
  const pause = createPause(() => Date.now());
  const open = (over: { available?: boolean; connection?: Connection | undefined } = {}) => {
    const hook = renderHook(() => {
      const run = useSyncExternalStore(store.subscribe, store.doc).runs[0];
      const options = { available: true, connection: ALLOWED, pause, dispatchRuns, ...over };
      return useRunDetails(run, options);
    });
    return { state: () => hook.result.current, leave: hook.unmount };
  };
  return { files, store, dispatchRuns, pause, open, run: () => store.doc().runs[0] };
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
const fails = (reason: IntervalsFailure) => new IntervalsError(reason);
const requests = () => api.curves.mock.calls.length + api.laps.mock.calls.length;

beforeEach(() => {
  localStorage.clear();
  createRunsCheck({} as Parameters<typeof createRunsCheck>[0]); // a new launch
  keychain.getKey.mockResolvedValue({ key: JSON.stringify({ kind: 'token', value: 't' }) });
  api.laps.mockResolvedValue(LAPS);
  api.curves.mockResolvedValue(CURVES);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('useRunDetails', () => {
  it('fetches the curves, then the laps, and adds both at once', async () => {
    const t = await phone();
    const page = t.open();
    expect(page.state()).toBe('loading');
    await waitFor(() => expect(page.state()).toBe('none'));
    expect(api.curves.mock.calls).toEqual([['i1']]);
    expect(api.laps.mock.calls).toEqual([['i1']]);
    expect(api.curves.mock.invocationCallOrder[0]).toBeLessThan(
      api.laps.mock.invocationCallOrder[0] ?? 0,
    );
    expect(t.dispatchRuns).toHaveBeenCalledOnce();
    expect(t.run()).toMatchObject({ steps: LAPS, hasTrack: true, avgHr: 150 });
    expect(JSON.parse(t.files.get('icu-i1') ?? '')).toEqual(TRACK);
  });

  it('asks for nothing when the run is opened again', async () => {
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('none'));
    page.leave();
    const again = t.open();
    expect(again.state()).toBe('none');
    await settle();
    expect(requests()).toBe(2);
  });

  it('is loading until the track is on disk', async () => {
    let letGo = () => {};
    const t = await phone(() => new Promise((resolve) => (letGo = resolve)));
    const page = t.open();
    await waitFor(() => expect(t.run()?.hasTrack).toBe(true));
    await settle();
    expect(page.state()).toBe('loading');
    letGo();
    await waitFor(() => expect(page.state()).toBe('none'));
  });

  it('keeps the curves when only the laps of this run cannot be read', async () => {
    api.laps.mockRejectedValue(fails('failed'));
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('none'));
    expect(t.run()).toMatchObject({ hasTrack: true });
    expect(t.run()).not.toHaveProperty('steps');
  });

  it.each<[IntervalsFailure, string]>([
    ['offline', 'failed'],
    ['busy', 'failed'],
    ['ended', 'noAccess'],
    ['forbidden', 'noAccess'],
  ])(
    'keeps nothing when it stops at the laps, so that both come later: %s',
    async (reason, said) => {
      api.laps.mockRejectedValueOnce(fails(reason));
      const t = await phone();
      const page = t.open();
      await waitFor(() => expect(page.state()).toBe(said));
      expect(t.dispatchRuns).not.toHaveBeenCalled();
      expect(t.run()?.hasTrack).toBe(false);
      await expect(t.pause.isOn()).resolves.toBe(reason === 'busy');
      page.leave();
      if (reason === 'busy') return;
      const again = t.open();
      await waitFor(() => expect(again.state()).toBe('none'));
      expect(t.run()).toMatchObject({ steps: LAPS, hasTrack: true });
    },
  );

  it.each<[IntervalsFailure, string]>([
    ['offline', 'failed'],
    ['failed', 'failed'],
    ['busy', 'failed'],
    ['ended', 'noAccess'],
    ['forbidden', 'noAccess'],
  ])(
    'keeps nothing when the curves cannot be read, and asks once per opening: %s',
    async (reason, said) => {
      api.curves.mockRejectedValueOnce(fails(reason));
      const t = await phone();
      const page = t.open();
      await waitFor(() => expect(page.state()).toBe(said));
      await settle();
      expect(requests()).toBe(1);
      expect(t.dispatchRuns).not.toHaveBeenCalled();
      expect(noDetailsOf(readStorage)).toEqual(new Set());
      await expect(t.pause.isOn()).resolves.toBe(reason === 'busy');
      page.leave();
      if (reason === 'busy') return;
      const again = t.open();
      await waitFor(() => expect(again.state()).toBe('none'));
      expect(t.run()).toMatchObject({ steps: LAPS, hasTrack: true });
    },
  );

  // Such as after another account was connected. A 404 for the laps comes as none
  it.each([
    ['the run', []],
    ['its curves', LAPS],
  ])('asks again for a run when intervals.icu did not know %s', async (_, laps) => {
    api.curves.mockResolvedValueOnce('unknownRun');
    api.laps.mockResolvedValueOnce(laps);
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('failed'));
    expect(t.dispatchRuns).not.toHaveBeenCalled();
    expect(noDetailsOf(readStorage)).toEqual(new Set());
    page.leave();
    const again = t.open();
    await waitFor(() => expect(again.state()).toBe('none'));
    expect(t.run()).toMatchObject({ hasTrack: true });
  });

  it.each([
    ['laps', LAPS],
    ['no laps', []],
  ])('never asks again for a run without curves, with %s', async (_, laps) => {
    api.curves.mockResolvedValue(undefined);
    api.laps.mockResolvedValue(laps);
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('none'));
    expect(t.dispatchRuns).toHaveBeenCalledTimes(laps.length > 0 ? 1 : 0);
    expect(t.run()?.steps).toEqual(laps.length > 0 ? laps : undefined);
    expect(t.run()?.hasTrack).toBe(false);
    page.leave();
    const again = t.open();
    expect(again.state()).toBe('none');
    await settle();
    expect(requests()).toBe(2);
  });

  it('asks again later when there are no curves and the laps cannot be read', async () => {
    api.curves.mockResolvedValue(undefined);
    api.laps.mockRejectedValue(fails('failed'));
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('failed'));
    expect(noDetailsOf(readStorage)).toEqual(new Set());
  });

  it('keeps what arrives after the page was left, and asks once for a page opened twice', async () => {
    let answer = () => {};
    api.curves.mockReturnValue(new Promise((resolve) => (answer = () => resolve(CURVES))));
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(api.curves).toHaveBeenCalled());
    page.leave();
    const again = t.open();
    expect(again.state()).toBe('loading');
    again.leave();
    const third = t.open();
    answer();
    await waitFor(() => expect(third.state()).toBe('none'));
    expect(t.run()).toMatchObject({ steps: LAPS, hasTrack: true });
    expect(requests()).toBe(2);
  });

  it('brings back no run that was deleted meanwhile', async () => {
    let answer = () => {};
    api.curves.mockReturnValue(new Promise((resolve) => (answer = () => resolve(CURVES))));
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(api.curves).toHaveBeenCalled());
    await act(async () => {
      await t.store.dispatchRuns(operation({ op: 'deleteRuns', args: { ids: ['icu-i1'] } }));
    });
    expect(page.state()).toBe('none');
    answer();
    await settle();
    expect(t.store.doc().runs).toEqual([]);
    expect(t.files.size).toBe(0);
  });

  it('has no access when the Keychain holds none', async () => {
    keychain.getKey.mockResolvedValue({});
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('noAccess'));
    expect(requests()).toBe(0);
  });

  it('has no access when it ends between the curves and the laps', async () => {
    api.curves.mockResolvedValue(undefined);
    api.laps.mockRejectedValue(fails('ended'));
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('noAccess'));
    expect(noDetailsOf(readStorage)).toEqual(new Set());
  });

  it.each<[string, Connection | undefined]>([
    ['there is no connection', undefined],
    ['finished runs are not allowed', { name: 'Anna', settings: true }],
  ])('has no access, and makes no request, when %s', async (_, connection) => {
    const t = await phone();
    const page = t.open({ connection });
    await waitFor(() => expect(page.state()).toBe('noAccess'));
    expect(requests()).toBe(0);
  });

  it('fails without a request while intervals.icu is paused', async () => {
    const t = await phone();
    t.pause.start();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('failed'));
    expect(requests()).toBe(0);
  });

  it('keeps nothing while other training takes the place of this one', async () => {
    const t = await phone();
    const hold = holdStorage();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('failed'));
    hold.release();
    expect(requests()).toBe(0);
    expect(t.dispatchRuns).not.toHaveBeenCalled();
  });

  it('points to the phone in a browser', async () => {
    const t = await phone();
    const page = t.open({ available: false, connection: undefined });
    await settle();
    expect(page.state()).toBe('onPhone');
    expect(requests()).toBe(0);
  });

  it('has nothing to say of a run known to have no details', async () => {
    const t = await phone();
    noteNoDetails(readWriteStorage, 'icu-i1');
    expect(t.open().state()).toBe('none');
    expect(t.open({ available: false }).state()).toBe('none');
    await settle();
    expect(requests()).toBe(0);
  });

  it('logs only why it failed', async () => {
    api.curves.mockRejectedValue(new Error('run i1 of Anna'));
    const t = await phone();
    const page = t.open();
    await waitFor(() => expect(page.state()).toBe('failed'));
    const logged = [console.error, console.warn].flatMap((log) => vi.mocked(log).mock.calls);
    expect(logged).toEqual([['Could not read the details of a run from intervals.icu: Error']]);
  });
});
