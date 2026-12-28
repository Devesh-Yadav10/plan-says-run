import { act, renderHook, waitFor } from '@testing-library/react';
import { emptyDocument, newChainState } from '@plansays/training';
import type { TrainingDocument } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fixturePlans } from '../../test/plans';
import type { UnreadTraining } from '../calendar/useCalendarSync';
import { holdStorage } from '../storage';
import { IntervalsError } from './client';
import type { IntervalsClient } from './client';
import { createPause } from './pause';
import { RUNS_KEY } from './runs';
import { CONNECTION_KEY, REMOVE_KEY } from './sync';
import { isGarminStopped, useIntervalsSync } from './useIntervalsSync';

const platform = vi.hoisted(() => ({ name: 'ios' }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, getPlatform: () => platform.name },
  };
});
const keychain = vi.hoisted(() => {
  const state = { key: undefined as string | undefined };
  return {
    state,
    getKey: vi.fn(async () => (state.key === undefined ? {} : { key: state.key })),
    setKey: vi.fn(async ({ key }: { key: string }) => void (state.key = key)),
    deleteKey: vi.fn(async () => void (state.key = undefined)),
    signIn: vi.fn(),
  };
});
vi.mock('../sync/serverConnect', () => ({ ServerConnect: keychain }));
const api = vi.hoisted(() => ({
  events: vi.fn(),
  save: vi.fn<IntervalsClient['save']>(),
  remove: vi.fn(),
  athlete: vi.fn(),
  connections: vi.fn(),
  setThreshold: vi.fn(),
  disconnect: vi.fn(),
}));
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  intervalsClient: () => api,
}));
const connect = vi.hoisted(() => ({ connectIntervals: vi.fn() }));
vi.mock('./connect', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./connect')>()),
  ...connect,
}));

const plan = fixturePlans.benchmark;
const TODAY = plan.weeks[1]?.startDate;
if (TODAY === undefined) throw new Error('no second week');
const doc: TrainingDocument = { ...emptyDocument, chain: newChainState(plan, 'c1') };
const NONE: readonly string[] = [];
const OURS = { id: 7, externalId: 'plansays:c1/gone', date: TODAY, name: 'Old', refused: false };

const open = (
  from: TrainingDocument | UnreadTraining = doc,
  pause = createPause(() => Date.now()),
  onDisconnect?: () => void,
) =>
  renderHook(
    (p: { doc: TrainingDocument | UnreadTraining }) =>
      useIntervalsSync(p.doc, NONE, NONE, 'km', pause, onDisconnect),
    { initialProps: { doc: from } },
  );
const connected = (key: string | undefined = JSON.stringify({ kind: 'token', value: 't' })) => {
  localStorage.setItem(CONNECTION_KEY, JSON.stringify({ name: 'Anna', settings: true }));
  keychain.state.key = key;
};
const comeBack = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout'],
    now: new Date(`${TODAY}T08:00:00`),
    shouldAdvanceTime: true,
  });
  localStorage.clear();
  platform.name = 'ios';
  keychain.state.key = undefined;
  vi.clearAllMocks();
  api.events.mockReset().mockResolvedValue([]);
  api.athlete.mockResolvedValue({
    thresholdMps: 3.5,
    uploads: { garmin: true, coros: false, suunto: false },
  });
  api.connections.mockResolvedValue({ garmin: true, coros: false, suunto: false });
  connect.connectIntervals.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useIntervalsSync', () => {
  it('sends the runs of the next two weeks while connected, once for one plan', async () => {
    connected();
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    expect(result.current.name).toBe('Anna');
    expect(api.save).toHaveBeenCalledOnce();
    rerender({ doc });
    await act(async () => undefined);
    expect(api.events).toHaveBeenCalledTimes(1);
  });

  it('checks again when the app is opened', async () => {
    connected();
    const { result } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    await comeBack();
    await waitFor(() => expect(api.events).toHaveBeenCalledTimes(2));
  });

  // Connected, with everything there and taken by the watch service
  const upToDate = async () => {
    connected();
    api.events.mockImplementation(async () =>
      api.save.mock.calls
        .flatMap(([w]) => w)
        .map((w, i) => ({ ...w, id: i + 1, type: 'Run', refused: false })),
    );
    const opened = open();
    await waitFor(() => expect(opened.result.current.state).toMatchObject({ checking: true }));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(opened.result.current.state).toMatchObject({ kind: 'on', checking: false });
    api.events.mockClear();
    return opened;
  };
  const MINUTE = 60_000;

  it('does not check again within an hour when all was fine', async () => {
    await upToDate();
    vi.setSystemTime(Date.now() + 59 * MINUTE);
    await comeBack();
    expect(api.events).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 2 * MINUTE);
    await comeBack();
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
  });

  it('checks on a new day, also within the hour', async () => {
    vi.setSystemTime(new Date(`${TODAY}T23:50:00`));
    await upToDate();
    vi.setSystemTime(Date.now() + 15 * MINUTE);
    await comeBack();
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
  });

  it('checks within the hour when the plan changed', async () => {
    const { rerender } = await upToDate();
    rerender({ doc: { ...doc, chain: newChainState(plan, 'c2') } });
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
  });

  it('checks within the hour when asked to', async () => {
    const { result } = await upToDate();
    act(() => result.current.check());
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
  });

  it('checks within the hour while no watch is connected, as the runner may have done that', async () => {
    api.connections.mockResolvedValue({ garmin: false, coros: false, suunto: false });
    await upToDate();
    await comeBack();
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
  });

  it('looks once more after sending whether the watch service took the runs', async () => {
    connected();
    const { result } = open();
    await waitFor(() => expect(result.current.state).toMatchObject({ kind: 'on', checking: true }));
    const { workout } = { workout: api.save.mock.calls.flatMap(([w]) => w) };
    api.events.mockResolvedValue(
      workout.map((w, i) => ({ ...w, id: i + 1, type: 'Run', refused: false })),
    );
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(result.current.state).toMatchObject({
      checking: false,
      refused: 0,
      sent: workout.length,
    });
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(api.events).toHaveBeenCalledTimes(2);
  });

  it('stops looking when what it sent never looks as sent', async () => {
    connected();
    const { result } = open();
    await act(() => vi.advanceTimersByTimeAsync(300_000));
    expect(api.events).toHaveBeenCalledTimes(3);
    // Not up to date: the last ones were not looked at
    expect(result.current.state).toMatchObject({ checking: false, watch: 'unknown' });
  });

  it('says that it updates when the plan changed', async () => {
    connected();
    const { result, rerender } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    api.events.mockReturnValueOnce(new Promise(() => undefined));
    rerender({ doc: { ...doc, chain: newChainState(plan, 'c2') } });
    expect(result.current.state.kind).toBe('updating');
  });

  it('clears what it said of a removal that works before a cancelled sign-in', async () => {
    keychain.state.key = JSON.stringify({ kind: 'token', value: 'old' });
    localStorage.setItem(REMOVE_KEY, 'runs');
    api.events.mockRejectedValueOnce(new IntervalsError('offline'));
    connect.connectIntervals.mockResolvedValue({ kind: 'cancelled' });
    const { result } = open();
    await waitFor(() => expect(result.current.removal).toBe('offline'));
    await act(() => result.current.connect());
    expect(result.current.removal).toBeUndefined();
  });

  const connectTo = (id: string) =>
    connect.connectIntervals.mockImplementation(async () => {
      keychain.state.key = JSON.stringify({ kind: 'token', value: id });
      return { kind: 'connected', connection: { name: 'Ben', settings: true, runs: true, id } };
    });

  it.each([
    ['i1', undefined],
    ['i2', 'left'],
  ])('after a removal that failed, connecting %s says of the runs: %s', async (id, said) => {
    keychain.state.key = JSON.stringify({ kind: 'token', value: 'old' });
    localStorage.setItem(REMOVE_KEY, 'runs i1');
    api.events.mockRejectedValueOnce(new IntervalsError('failed'));
    api.events.mockRejectedValueOnce(new IntervalsError('failed'));
    connectTo(id);
    const { result } = open();
    await waitFor(() => expect(result.current.removal).toBe('failed'));
    await act(() => result.current.connect());
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    expect(result.current.removal).toBe(said);
  });

  it('still says that runs are left when the old access had ended and another account connects', async () => {
    keychain.state.key = JSON.stringify({ kind: 'token', value: 'old' });
    localStorage.setItem(REMOVE_KEY, 'runs i1');
    api.events.mockRejectedValueOnce(new IntervalsError('ended'));
    connectTo('i2');
    const { result } = open();
    await waitFor(() => expect(result.current.removal).toBe('left'));
    await act(() => result.current.connect());
    expect(result.current).toMatchObject({ name: 'Ben', removal: 'left' });
  });

  it('shows no older result while a changed plan is being sent', async () => {
    connected();
    let first: (events: unknown[]) => void = () => undefined;
    api.events.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    api.events.mockReturnValueOnce(new Promise(() => undefined));
    const { result, rerender } = open();
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
    rerender({ doc: { ...doc, chain: newChainState(plan, 'c2') } });
    await act(async () => first([]));
    await waitFor(() => expect(api.events).toHaveBeenCalledTimes(2));
    expect(result.current.state.kind).toBe('updating');
  });

  it('still looks again when the update that sent the runs was overtaken by a newer one', async () => {
    connected();
    let first: (events: unknown[]) => void = () => undefined;
    api.events.mockReturnValueOnce(new Promise((resolve) => (first = resolve)));
    const { result } = open();
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
    // By the second update all is there
    api.events.mockImplementation(async () =>
      api.save.mock.calls
        .flatMap(([w]) => w)
        .map((w, i) => ({ ...w, id: i + 1, type: 'Run', refused: false })),
    );
    await comeBack();
    await act(async () => first([]));
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    expect(api.save).toHaveBeenCalledOnce();
    expect(result.current.state).toMatchObject({ checking: true });
  });

  it('tells that a disconnect could not be stored, also when the removal fails', async () => {
    connected();
    const { result } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    api.events.mockRejectedValueOnce(new IntervalsError('offline'));
    const hold = holdStorage(); // refuses every write
    act(() => result.current.disconnect());
    await waitFor(() => expect(result.current.removal).toBe('notKept'));
    hold.release();
  });

  it('says when runs may be left in the account before', async () => {
    connected();
    localStorage.setItem(
      CONNECTION_KEY,
      JSON.stringify({ name: 'Anna', settings: true, id: 'i1' }),
    );
    connect.connectIntervals.mockResolvedValue({
      kind: 'connected',
      connection: { name: 'Ben', settings: true, runs: true, id: 'i2' },
    });
    const { result } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    await act(() => result.current.connect());
    expect(result.current).toMatchObject({ name: 'Ben', removal: 'left' });
  });

  it('ends a new access that it can’t keep', async () => {
    let hold: ReturnType<typeof holdStorage> | undefined;
    connect.connectIntervals.mockImplementation(async () => {
      keychain.state.key = JSON.stringify({ kind: 'token', value: 'new' });
      hold = holdStorage(); // refuses every write
      return { kind: 'connected', connection: { name: 'Anna', settings: true, runs: true } };
    });
    api.disconnect.mockResolvedValue(undefined);
    const { result } = open();
    await act(() => result.current.connect());
    hold?.release();
    expect(result.current).toMatchObject({ problem: 'notSaved', name: undefined });
    expect(api.disconnect).toHaveBeenCalledOnce();
    expect(keychain.state.key).toBeUndefined();
  });

  describe('when a new sign-in can’t be stored while connected', () => {
    const signIn = async (id: string) => {
      localStorage.setItem(
        CONNECTION_KEY,
        JSON.stringify({ name: 'Anna', settings: true, id: 'i1' }),
      );
      keychain.state.key = JSON.stringify({ kind: 'token', value: 'old' });
      let hold: ReturnType<typeof holdStorage> | undefined;
      connect.connectIntervals.mockImplementation(async () => {
        keychain.state.key = JSON.stringify({ kind: 'token', value: 'new' });
        hold = holdStorage(); // refuses every write
        return { kind: 'connected', connection: { name: 'Ben', settings: true, runs: true, id } };
      });
      api.disconnect.mockResolvedValue(undefined);
      const { result } = open();
      await waitFor(() => expect(result.current.state.kind).toBe('on'));
      await act(() => result.current.connect());
      hold?.release();
      expect(result.current.problem).toBe('notSaved');
      return result;
    };

    it('goes on with the connection of the same account and the new access', async () => {
      const result = await signIn('i1');
      expect(result.current).toMatchObject({ name: 'Anna', removal: undefined });
      expect(result.current.state.kind).toBe('on');
      expect(api.disconnect).not.toHaveBeenCalled();
      expect(keychain.state.key).toBe(JSON.stringify({ kind: 'token', value: 'new' }));
      api.events.mockClear();
      await comeBack();
      await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
    });

    it('says that the workouts of another account before are left', async () => {
      const result = await signIn('i2');
      expect(result.current).toMatchObject({ name: undefined, removal: 'left' });
      expect(api.disconnect).toHaveBeenCalledOnce();
      expect(keychain.state.key).toBeUndefined();
    });
  });

  it('connects without reading the access back', async () => {
    connectTo('i1');
    const { result } = open();
    keychain.getKey.mockRejectedValueOnce(new Error('locked'));
    await act(() => result.current.connect());
    expect(result.current).toMatchObject({ name: 'Ben', problem: undefined });
  });

  it('signs in once more for the finished runs, and leaves the workouts sent as they are', async () => {
    localStorage.setItem(CONNECTION_KEY, JSON.stringify({ name: 'Ben', settings: true, id: 'i1' }));
    keychain.state.key = JSON.stringify({ kind: 'token', value: 'i1' });
    connectTo('i1');
    api.events.mockImplementation(async () =>
      api.save.mock.calls
        .flatMap(([w]) => w)
        .map((w, i) => ({ ...w, id: i + 1, type: 'Run', refused: false })),
    );
    const { result } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    const before = result.current.connection;
    expect(before).toEqual({ name: 'Ben', settings: true, id: 'i1' });

    await act(() => result.current.connect());
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    const allowed = result.current.connection;
    expect(allowed).toEqual({ ...before, runsSince: TODAY });
    await act(() => result.current.connect());
    expect(result.current.connection).toEqual(allowed);
    expect(result.current.connection).not.toBe(allowed);
    expect(result.current.removal).toBeUndefined();
    expect(api.save).toHaveBeenCalledOnce();
    expect(api.remove).not.toHaveBeenCalled();
    expect(api.disconnect).not.toHaveBeenCalled();
  });

  it.each([{ kind: 'cancelled' }, { kind: 'failed', problem: 'noCalendar' }])(
    'keeps the connection when signing in once more ends as %o',
    async (outcome) => {
      connected();
      const held = keychain.state.key;
      connect.connectIntervals.mockResolvedValue(outcome);
      const { result } = open();
      await waitFor(() => expect(result.current.state.kind).toBe('on'));
      const before = result.current.connection;
      await act(() => result.current.connect());
      expect(result.current.connection).toBe(before);
      expect(before).toBeDefined();
      expect(keychain.state.key).toBe(held);
      expect(api.remove).not.toHaveBeenCalled();
      expect(api.disconnect).not.toHaveBeenCalled();
    },
  );

  it('allows finished runs with a personal key', async () => {
    const { result } = open();
    await act(() => result.current.useKey('k'));
    expect(result.current.connection).toMatchObject({ id: 'key', runsSince: TODAY });
  });

  it('sends nothing in the pause it shares', async () => {
    connected();
    const pause = createPause(() => Date.now());
    pause.start();
    const { result } = open(doc, pause);
    await waitFor(() => expect(result.current.state.kind).toBe('offline'));
    expect(api.events).not.toHaveBeenCalled();
  });

  it('does nothing when not connected', async () => {
    const { result } = open();
    await comeBack();
    expect(result.current).toMatchObject({ available: true, name: undefined });
    expect(api.events).not.toHaveBeenCalled();
  });

  it('sends nothing and removes nothing while the training cannot be read', async () => {
    connected();
    api.events.mockResolvedValue([OURS]);
    const { result } = open('plan');
    await waitFor(() => expect(result.current.state.kind).toBe('unreadable'));
    expect(api.remove).not.toHaveBeenCalled();
    expect(isGarminStopped(result.current.state)).toBe(false);
  });

  it('sends nothing while the data is being deleted', async () => {
    connected();
    const hold = holdStorage();
    try {
      open();
      await comeBack();
      expect(api.events).not.toHaveBeenCalled();
    } finally {
      hold.release();
    }
  });

  it('is offered on Android, and sends the runs once connected', async () => {
    platform.name = 'android';
    connected();
    const { result } = open();
    expect(result.current).toMatchObject({ available: true, name: 'Anna' });
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    expect(api.save).toHaveBeenCalledOnce();
  });

  it('is not offered in a browser', async () => {
    platform.name = 'web';
    connected();
    const { result } = open();
    await comeBack();
    expect(result.current).toMatchObject({ available: false, name: undefined });
    expect(api.events).not.toHaveBeenCalled();
  });

  it('connects and sends at once', async () => {
    connect.connectIntervals.mockImplementation(async () => {
      keychain.state.key = JSON.stringify({ kind: 'token', value: 'new' });
      return { kind: 'connected', connection: { name: 'Anna', settings: true, runs: true } };
    });
    const { result } = open();
    await act(() => result.current.connect());
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    expect(result.current).toMatchObject({ name: 'Anna', connecting: false });
    expect(localStorage.getItem(CONNECTION_KEY)).not.toBeNull();
  });

  it('says why a connect failed and stays unconnected', async () => {
    connect.connectIntervals.mockResolvedValue({ kind: 'failed', problem: 'noCalendar' });
    const { result } = open();
    await act(() => result.current.connect());
    expect(result.current).toMatchObject({ problem: 'noCalendar', name: undefined });
  });

  it('removes the runs and the access after a disconnect', async () => {
    connected();
    const { result } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    api.events.mockResolvedValue([OURS]);
    act(() => result.current.disconnect());
    expect(result.current).toMatchObject({ name: undefined, removal: 'pending' });
    await waitFor(() => expect(result.current.removal).toBeUndefined());
    expect(api.remove).toHaveBeenCalledExactlyOnceWith([7]);
    expect(api.disconnect).toHaveBeenCalledOnce();
    expect(keychain.state.key).toBeUndefined();
  });

  it('tells of a disconnect before it reads the access to remove the runs', async () => {
    connected();
    const order: string[] = [];
    const { result } = open(doc, undefined, () => order.push('told'));
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    expect(order).toEqual([]);
    keychain.getKey.mockImplementationOnce(async () => {
      order.push('access');
      return {};
    });
    act(() => result.current.disconnect());
    expect(order[0]).toBe('told');
    await waitFor(() => expect(order).toEqual(['told', 'access']));
  });

  it('tells of a new connection that could not be kept, as the old one is gone', async () => {
    connected();
    const told = vi.fn();
    const { result } = open(doc, undefined, told);
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
    let hold: ReturnType<typeof holdStorage> | undefined;
    connect.connectIntervals.mockImplementation(async () => {
      hold = holdStorage();
      return { kind: 'connected', connection: { name: 'Eve', settings: true, id: 'i2' } };
    });
    await act(() => result.current.connect());
    hold?.release();
    expect(result.current).toMatchObject({ problem: 'notSaved', name: undefined });
    expect(told).toHaveBeenCalledOnce();
  });

  it('goes on with a removal at the next launch, also after a delete of all data', async () => {
    keychain.state.key = JSON.stringify({ kind: 'token', value: 't' });
    localStorage.setItem(REMOVE_KEY, '1');
    api.events.mockResolvedValue([OURS]);
    const { result } = open(emptyDocument);
    await waitFor(() => expect(result.current.removal).toBeUndefined());
    expect(api.remove).toHaveBeenCalledWith([7]);
    expect(localStorage.getItem(REMOVE_KEY)).toBeNull();
  });

  it('finishes a waiting removal before it connects, so the new access is kept', async () => {
    keychain.state.key = JSON.stringify({ kind: 'token', value: 'old' });
    localStorage.setItem(REMOVE_KEY, '1');
    let answer: (events: unknown[]) => void = () => undefined;
    api.events.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const fresh = JSON.stringify({ kind: 'token', value: 'new' });
    connect.connectIntervals.mockImplementation(async () => {
      keychain.state.key = fresh;
      return { kind: 'connected', connection: { name: 'Anna', settings: true, runs: true } };
    });
    const { result } = open();
    await waitFor(() => expect(api.events).toHaveBeenCalledOnce());
    let done: Promise<void> | undefined;
    act(() => void (done = result.current.connect()));
    await act(async () => undefined);
    expect(connect.connectIntervals).not.toHaveBeenCalled();
    answer([]);
    await act(async () => done);
    expect(keychain.state.key).toBe(fresh);
    await waitFor(() => expect(result.current.state.kind).toBe('on'));
  });

  it('counts an ended access as stopped, and no connection to the site not', async () => {
    connected();
    api.events.mockRejectedValueOnce(new IntervalsError('ended'));
    const { result } = open();
    await waitFor(() => expect(result.current.state.kind).toBe('ended'));
    expect(isGarminStopped(result.current.state)).toBe(true);
    api.events.mockRejectedValueOnce(new IntervalsError('offline'));
    await comeBack();
    await waitFor(() => expect(result.current.state.kind).toBe('offline'));
    expect(isGarminStopped(result.current.state)).toBe(false);
  });

  it('forgets when finished runs were last asked for, as that was before the new access', async () => {
    const handled = ['i1'];
    localStorage.setItem(
      RUNS_KEY,
      JSON.stringify({
        checkedAt: new Date().toISOString(),
        from: '2026-12-01',
        closed: false,
        handled,
        tries: {},
      }),
    );
    connect.connectIntervals.mockResolvedValue({
      kind: 'connected',
      connection: { name: 'Anna', settings: true, runs: true, id: 'i2' },
    });
    const { result } = open();
    await act(() => result.current.connect());
    expect(result.current.connection?.id).toBe('i2');
    expect(JSON.parse(localStorage.getItem(RUNS_KEY) ?? '')).toEqual({
      from: '2026-12-01',
      closed: false,
      handled,
      tries: {},
    });
  });
});
