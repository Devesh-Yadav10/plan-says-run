import { act, renderHook, waitFor } from '@testing-library/react';
import { emptyDocument } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { foundActivity } from '../../test/foundActivity';
import { addDays } from '../dates';
import { RUN_SUMMARIES_KEY, loadRuns } from '../runStore';
import { holdStorage, readWriteStorage } from '../storage';
import type { TrackStore } from '../trackStore';
import { createTrainingStore } from '../trainingStore';
import type { TrainingStore } from '../trainingStore';
import { IntervalsError } from './client';
import type { IntervalsClient } from './client';
import { PAST_KEY } from './past';
import { createPause } from './pause';
import { createRunsCheck } from './runs';
import type { Connection } from './sync';
import { usePastRuns } from './usePastRuns';

const keychain = vi.hoisted(() => ({ getKey: vi.fn() }));
vi.mock('../sync/serverConnect', () => ({ ServerConnect: keychain }));
const api = vi.hoisted(() => ({ activities: vi.fn<IntervalsClient['activities']>() }));
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  intervalsClient: () => api,
}));
const flushStorage = vi.hoisted(() => vi.fn());
vi.mock('../storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage')>()),
  flushStorage,
}));

const SINCE = '2026-12-01';
// One a day, newest first
const daily = (count: number) =>
  Array.from({ length: count }, (_, i) => foundActivity(`d${i}`, addDays('2026-11-30', -i)));
const allowed = (): Connection => ({
  name: 'Anna',
  settings: true,
  id: 'i1',
  runsSince: SINCE,
});

// Past runs come without a track
const tracks: TrackStore = {
  read: async () => undefined,
  write: async () => undefined,
  remove: async () => undefined,
  list: async () => [],
};

type Props = { connection: Connection | undefined; enabled: boolean; unread: boolean };
function open(over: Partial<Props> = {}) {
  const store = createTrainingStore(emptyDocument, {
    storage: readWriteStorage,
    tracks: () => tracks,
    flush: async () => undefined,
    fitnessWritable: true,
    fitnessStored: true,
    held: () => false,
  });
  const dispatchRuns = vi.fn<TrainingStore['dispatchRuns']>((op) => store.dispatchRuns(op));
  const runsUnwritten = vi.fn(() => store.runsUnwritten());
  const pause = createPause(() => Date.now());
  const initialProps: Props = { connection: allowed(), enabled: true, unread: false, ...over };
  const hook = renderHook(
    (p: Props) => usePastRuns({ ...p, doc: store.doc, dispatchRuns, runsUnwritten, pause }),
    { initialProps },
  );
  return {
    store,
    dispatchRuns,
    runsUnwritten,
    pause,
    state: () => hook.result.current.state,
    start: () => act(() => hook.result.current.start()),
    stop: () => act(() => hook.result.current.stop()),
    check: () => act(() => hook.result.current.check()),
    set: (props: Partial<Props>) => hook.rerender({ ...initialProps, ...props }),
  };
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
const comeBack = async () => {
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await settle();
};
const show = (state: DocumentVisibilityState) =>
  void vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
// Holds the next page back until it is let go
const slowPage = () => {
  let answer: () => void = () => undefined;
  api.activities.mockImplementationOnce(
    () => new Promise((resolve) => (answer = () => resolve(daily(500)))),
  );
  return () => answer();
};
// What an earlier launch left
const left = (status: string) =>
  localStorage.setItem(
    PAST_KEY,
    JSON.stringify({ of: { runsSince: SINCE, id: 'i1' }, status, added: [], noDetails: [] }),
  );
const kept = () => JSON.parse(localStorage.getItem(PAST_KEY) ?? '{}') as Record<string, unknown>;
const newestAsked = () => api.activities.mock.calls.map(([, newest]) => newest);

beforeEach(() => {
  localStorage.clear();
  createRunsCheck({} as Parameters<typeof createRunsCheck>[0]); // a new launch
  flushStorage.mockResolvedValue(undefined);
  keychain.getKey.mockResolvedValue({ key: JSON.stringify({ kind: 'token', value: 't' }) });
  const all = daily(700);
  api.activities.mockImplementation(async (_, newest, limit) =>
    all.filter(({ date }) => date !== undefined && date <= newest).slice(0, limit),
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('usePastRuns', () => {
  it('asks for nothing until it is started, then reads page after page', async () => {
    const t = open();
    await comeBack();
    expect(api.activities).not.toHaveBeenCalled();
    expect(t.state()).toEqual({ kind: 'idle', added: 0, leftOut: false, before: SINCE });
    t.start();
    expect(t.state().kind).toBe('reading');
    await waitFor(() => expect(t.state().kind).toBe('done'));
    expect(t.state()).toMatchObject({ added: 700, oldest: addDays('2026-11-30', -699) });
    expect(newestAsked().slice(0, 2)).toEqual(['2026-11-30', addDays('2026-11-30', -499)]);
    expect(loadRuns(readWriteStorage).runs).toHaveLength(700);
  });

  it('keeps only the day and the account of the connection with the place', async () => {
    const t = open();
    t.start();
    expect(kept()['of']).toEqual({ runsSince: SINCE, id: 'i1' });
    await waitFor(() => expect(t.state().kind).toBe('done'));
  });

  it('has the runs on disk before the place moves', async () => {
    const t = open();
    const places: unknown[] = [];
    flushStorage.mockImplementation(async (keys) => {
      expect(keys).toEqual([RUN_SUMMARIES_KEY]);
      places.push((kept()['added'] as string[]).length);
    });
    t.start();
    await waitFor(() => expect(t.state().kind).toBe('done'));
    expect(places).toEqual([0, 500]);
  });

  it('makes no operation for a page without a new run, unless one is unwritten', async () => {
    api.activities.mockResolvedValue([]);
    const t = open();
    t.start();
    await waitFor(() => expect(t.state().kind).toBe('done'));
    expect(t.dispatchRuns).not.toHaveBeenCalled();
    t.runsUnwritten.mockReturnValue(true);
    t.start();
    await waitFor(() => expect(t.state().kind).toBe('done'));
    expect(t.dispatchRuns).toHaveBeenCalledOnce();
  });

  it('goes on by itself after a restart', async () => {
    left('reading');
    const t = open();
    expect(t.state().kind).toBe('reading');
    await waitFor(() => expect(t.state().kind).toBe('done'));
  });

  it.each(['idle', 'stopped', 'done'])('stays as it was after a restart: %s', async (status) => {
    left(status);
    const t = open();
    await comeBack();
    expect(t.state().kind).toBe(status);
    expect(api.activities).not.toHaveBeenCalled();
  });

  it('stops halfway and goes on from there', async () => {
    const answer = slowPage();
    const t = open();
    t.start();
    await settle();
    t.stop();
    expect(t.state().kind).toBe('stopped');
    answer();
    await comeBack();
    expect(t.state()).toMatchObject({ kind: 'stopped', added: 0 });
    expect(api.activities).toHaveBeenCalledOnce();
    t.start();
    await waitFor(() => expect(t.state()).toMatchObject({ kind: 'done', added: 700 }));
  });

  it('asks for no further page when the stop comes while the runs are saved', async () => {
    const t = open();
    t.dispatchRuns.mockImplementationOnce((op) => {
      t.stop();
      return t.store.dispatchRuns(op);
    });
    t.start();
    await waitFor(() => expect(t.state()).toMatchObject({ kind: 'stopped', added: 500 }));
    await settle();
    expect(api.activities).toHaveBeenCalledOnce();
  });

  it('runs one reader, also when it is stopped and started during a request', async () => {
    const answer = slowPage();
    const t = open();
    t.start();
    t.start();
    await settle();
    t.stop();
    t.start();
    await comeBack();
    expect(api.activities).toHaveBeenCalledOnce();
    answer();
    await waitFor(() => expect(t.state()).toMatchObject({ kind: 'done', added: 700 }));
    await settle();
    expect(new Set(newestAsked()).size).toBe(api.activities.mock.calls.length);
  });

  it('waits while the app is hidden, also between two pages', async () => {
    left('reading');
    show('hidden');
    const t = open();
    await comeBack();
    expect(api.activities).not.toHaveBeenCalled();
    const answer = slowPage();
    show('visible');
    await comeBack();
    show('hidden');
    answer();
    await waitFor(() => expect(t.state()).toMatchObject({ kind: 'reading', added: 500 }));
    await settle();
    expect(api.activities).toHaveBeenCalledOnce();
    show('visible');
    await comeBack();
    await waitFor(() => expect(t.state().kind).toBe('done'));
  });

  it.each([
    ['offline', 'offline'],
    ['failed', 'failed'],
    ['ended', 'ended'],
    ['forbidden', 'ended'],
  ] as const)('ends at a problem until the runner comes back: %s', async (reason, kind) => {
    api.activities.mockRejectedValueOnce(new IntervalsError(reason));
    const t = open();
    t.start();
    await waitFor(() => expect(t.state().kind).toBe(kind));
    await settle();
    expect(api.activities).toHaveBeenCalledOnce();
    await comeBack();
    await waitFor(() => expect(t.state().kind).toBe('done'));
  });

  it('asks nothing more once intervals.icu is busy, also after a tap', async () => {
    api.activities.mockRejectedValueOnce(new IntervalsError('busy'));
    const t = open();
    t.start();
    await waitFor(() => expect(t.state().kind).toBe('offline'));
    t.start();
    await settle();
    expect(t.state().kind).toBe('offline');
    expect(api.activities).toHaveBeenCalledOnce();
  });

  it('fails when the runs are not saved, and brings them with the next tap', async () => {
    const t = open();
    t.dispatchRuns.mockImplementationOnce(async () => ({
      outcome: { kind: 'none' },
      saved: false,
      archiveFailed: false,
      logUnsaved: false,
    }));
    t.start();
    await waitFor(() => expect(t.state()).toMatchObject({ kind: 'failed', added: 0 }));
    t.start();
    await waitFor(() => expect(t.state()).toMatchObject({ kind: 'done', added: 700 }));
  });

  it.each([
    ['idle', 'notStarted'],
    ['stopped', 'notStarted'],
    ['reading', 'failed'],
  ])('says when a start cannot be saved, and asks for nothing: %s', async (status, kind) => {
    left(status);
    const hold = holdStorage();
    const t = open();
    try {
      t.start();
      await settle();
      expect(t.state().kind).toBe(kind);
      expect(api.activities).not.toHaveBeenCalled();
    } finally {
      hold.release();
    }
  });

  it('asks for no page while storage is held', async () => {
    left('reading');
    const hold = holdStorage();
    const t = open();
    try {
      await comeBack();
      expect(api.activities).not.toHaveBeenCalled();
    } finally {
      hold.release();
    }
    await comeBack();
    await waitFor(() => expect(t.state().kind).toBe('done'));
  });

  it('goes on with a check once a hold has ended, without a return to the app', async () => {
    left('reading');
    const hold = holdStorage();
    const t = open();
    await settle();
    hold.release();
    await settle();
    expect(api.activities).not.toHaveBeenCalled();
    t.check();
    await waitFor(() => expect(t.state().kind).toBe('done'));
  });

  it('starts nothing with a check, and forgets a start that was not saved', async () => {
    const t = open();
    const hold = holdStorage();
    t.start();
    hold.release();
    t.check();
    await settle();
    expect(t.state().kind).toBe('idle');
    expect(api.activities).not.toHaveBeenCalled();
  });

  it('stops at a disconnect, so that connecting again does not go on unasked', async () => {
    const answer = slowPage();
    const t = open();
    t.start();
    await settle();
    t.set({ connection: undefined });
    expect(t.state()).toEqual({ kind: 'off' });
    answer();
    await settle();
    expect(t.dispatchRuns).not.toHaveBeenCalled();
    t.set({ connection: allowed() });
    await comeBack();
    expect(t.state().kind).toBe('stopped');
    expect(api.activities).toHaveBeenCalledOnce();
  });

  it('goes on with the new access of the same account', async () => {
    api.activities.mockRejectedValueOnce(new IntervalsError('ended'));
    const t = open();
    t.start();
    await waitFor(() => expect(t.state().kind).toBe('ended'));
    t.set({ connection: allowed() });
    await waitFor(() => expect(t.state().kind).toBe('done'));
  });

  it('reads another account only when asked', async () => {
    const answer = slowPage();
    const t = open();
    t.start();
    await settle();
    t.set({ connection: { ...allowed(), id: 'i2' } });
    answer();
    await settle();
    expect(t.state().kind).toBe('idle');
    expect(t.dispatchRuns).not.toHaveBeenCalled();
    expect(api.activities).toHaveBeenCalledOnce();
  });

  it.each<[string, Partial<Props>]>([
    ['not connected', { connection: undefined }],
    ['finished runs not allowed', { connection: { name: 'Anna', settings: true } }],
    ['during the welcome', { enabled: false }],
    ['training that cannot be read', { unread: true }],
  ])('is off and asks for nothing: %s', async (_, props) => {
    left('reading');
    const t = open(props);
    t.start();
    await comeBack();
    expect(t.state()).toEqual({ kind: 'off' });
    expect(api.activities).not.toHaveBeenCalled();
  });
});
