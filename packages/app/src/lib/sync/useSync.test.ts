import { act, renderHook, waitFor } from '@testing-library/react';
import type { RunRecord } from '@plansays/engine';
import { applyOperation, emptyDocument, makeOperation } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readStorage, trackStore } from '../storage';
import type { Saved } from '../trainingStore';
import type { ConnectFlow } from './appSync';
import type { ConnectResult } from './connect';
import { loadWaitingRecordings } from './recordings';
import { SYNC_KEY } from './state';
import type { SyncState } from './types';
import { useSync } from './useSync';

const native = vi.hoisted(() => ({ on: true }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return { ...actual, Capacitor: { ...actual.Capacitor, isNativePlatform: () => native.on } };
});
const serverConnect = vi.hoisted(() => ({
  signIn: vi.fn(),
  getKey: vi.fn(),
  setKey: vi.fn(),
  deleteKey: vi.fn(),
}));
vi.mock('./serverConnect', () => ({ ServerConnect: serverConnect }));

const state: SyncState = {
  connection: { address: 'https://run.example.com', account: 'runner', generation: 'gen-1' },
  confirmed: { version: 3, doc: emptyDocument },
  queue: [],
};
const op = (unit: 'km' | 'mi') =>
  makeOperation(
    { op: 'setUnit', args: { unit } },
    { today: '2026-12-16', at: '2026-12-16T09:30:00.000Z' },
    [],
  );
const saved: Saved = { saved: true, archiveFailed: false, logUnsaved: false };
const store = {
  doc: () => emptyDocument,
  replace: () => Promise.resolve(saved),
  forgetTreadmill: () => undefined,
};

const language = () => 'en-IE';

beforeEach(() => {
  localStorage.clear();
  serverConnect.deleteKey.mockResolvedValue(undefined);
});
afterEach(() => {
  native.on = true;
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe('useSync', () => {
  it('has no sync on the web, even with a stored state', () => {
    native.on = false;
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    const { result } = renderHook(() => useSync(store, language));
    expect(result.current.sync).toBeUndefined();
    expect(result.current.status).toBeUndefined();
  });

  it('has a sync in the web view of a server, with the session in place of a key', async () => {
    native.on = false;
    vi.stubGlobal('__SERVED__', true);
    const fetched = vi.fn(async (url: string, init: RequestInit) => {
      void init;
      const body = url.endsWith('/health')
        ? { app: 'plansays', server: '0.8.0' }
        : { operations: [], more: false };
      return new Response(JSON.stringify(body));
    });
    vi.stubGlobal('fetch', fetched);
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    const { result } = renderHook(() => useSync(store, language, () => ['s1']));
    await act(async () => result.current.sync?.syncNow());
    expect(result.current.status).toMatchObject({ kind: 'upToDate' });
    const headers = fetched.mock.calls.at(-1)?.[1].headers;
    expect(headers).toMatchObject({ 'PlanSays-Language': 'en-IE' });
    expect(headers).not.toHaveProperty('Authorization');
    expect(headers).not.toHaveProperty('PlanSays-Waiting');
    expect(serverConnect.getKey).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('has no sync when the stored state cannot be read, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    localStorage.setItem(SYNC_KEY, '{');
    const { result } = renderHook(() => useSync(store, language));
    expect(result.current.sync).toBeUndefined();
    expect(warn).toHaveBeenCalledWith('The sync state could not be read, so nothing is synced');
  });

  it('starts from the stored state and shows its status', () => {
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    const { result } = renderHook(() => useSync(store, language));
    expect(result.current.sync?.connection()).toEqual(state.connection);
    expect(result.current.status).toEqual({ kind: 'upToDate' });
  });

  it('keeps the recording of a waiting run beside the tracks, and has it again after a restart', async () => {
    serverConnect.getKey.mockResolvedValue({ key: 'key' });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    let shown = emptyDocument;
    const live = { ...store, doc: () => shown };
    const first = renderHook(() => useSync(live, language));
    const run: RunRecord = {
      id: 'r1',
      source: { bundleId: 'com.apple.health' },
      start: '2026-12-15T09:00:00.000Z',
      end: '2026-12-15T09:02:10.000Z',
      date: '2026-12-15',
      location: 'outdoor',
      distanceM: 180,
      movingS: 60,
      elapsedS: 130,
      track: [
        { t: 0, d: 0, hr: 141 },
        { t: 60, d: 180, hr: 142 },
      ],
    };
    const record = makeOperation(
      { op: 'recordRuns', args: { records: [run] } },
      { today: '2026-12-16', at: '2026-12-16T09:30:00.000Z' },
      [],
    );
    shown = applyOperation(shown, record).doc;
    act(() => first.result.current.changed(record));
    const id = (JSON.parse(localStorage.getItem(SYNC_KEY) ?? '') as SyncState).queue[0]?.id;
    const file = `plansays.track.waiting.${id}`;
    await waitFor(() => expect(localStorage.getItem(file)).toBe(JSON.stringify({ r1: run.track })));
    first.unmount();

    await loadWaitingRecordings(readStorage, trackStore());
    const { result } = renderHook(() => useSync(live, language));
    // The restarted sync writes it again from what it loaded
    localStorage.removeItem(file);
    act(() => result.current.changed(op('mi')));
    await waitFor(() => expect(localStorage.getItem(file)).toBe(JSON.stringify({ r1: run.track })));
    vi.unstubAllGlobals();
  });

  it('connect starts a sync from the given state; a second connect is refused', () => {
    const { result } = renderHook(() => useSync(store, language));
    expect(result.current.status).toBeUndefined();
    act(() => result.current.connect(state));
    expect(result.current.sync?.connection()).toEqual(state.connection);
    expect(() => result.current.connect(state)).toThrow('A server is already connected');
  });

  it('connect starts a sync that sends the runner’s language', async () => {
    serverConnect.getKey.mockResolvedValue({ key: 'key' });
    const sent: (string | null)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input.endsWith('/health')) {
          return new Response(JSON.stringify({ app: 'plansays', server: '0.8.0' }));
        }
        sent.push(new Headers(init?.headers).get('PlanSays-Language'));
        return new Response(JSON.stringify({ operations: [], more: false }));
      }),
    );
    const { result } = renderHook(() => useSync(store, language));
    act(() => result.current.connect(state));
    await act(() => result.current.sync?.syncNow() ?? Promise.resolve());
    expect(sent).toEqual(['en-IE']);
    vi.unstubAllGlobals();
  });

  it('connect replaces a sync whose key was removed on the server', async () => {
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    const { result } = renderHook(() => useSync(store, language));
    await act(() => result.current.sync?.disconnect() ?? Promise.resolve());
    expect(result.current.status?.kind).toBe('disconnected');
    const next = { ...state, connection: { ...state.connection, account: 'another' } };
    act(() => result.current.connect(next));
    expect(result.current.sync?.connection()).toEqual(next.connection);
  });

  it('connect takes over the changes made after the upload, on the new generation', async () => {
    serverConnect.getKey.mockResolvedValue({ key: 'key' });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('offline'))),
    );
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    let shown = emptyDocument;
    const live = { ...store, doc: () => shown };
    const change = (op: ReturnType<typeof makeOperation>) => {
      shown = applyOperation(shown, op).doc;
      result.current.sync?.changed(op);
    };
    const { result } = renderHook(() => useSync(live, language));
    result.current.sync?.retire();
    change(op('mi'));
    // What the upload sent; only the change after it is new to the server
    const uploaded = shown;
    change(op('km'));
    const next: SyncState = {
      connection: { ...state.connection, generation: 'gen-2' },
      confirmed: { version: 0, doc: uploaded },
      queue: [],
    };
    act(() => result.current.connect(next));
    expect(result.current.sync?.waiting()).toBe(1);
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(SYNC_KEY) ?? '{}') as SyncState;
      expect(stored.connection.generation).toBe('gen-2');
      expect(stored.queue.map((e) => e.operation.args)).toEqual([{ unit: 'km' }]);
    });
    vi.unstubAllGlobals();
  });

  it('a change made while a first connect runs reaches the new sync, after the upload', async () => {
    let shown = emptyDocument;
    const live = { ...store, doc: () => shown };
    const { result } = renderHook(() => useSync(live, language));
    const change = (op: ReturnType<typeof makeOperation>) => {
      shown = applyOperation(shown, op).doc;
      result.current.changed(op);
    };
    let finish: (r: ConnectResult) => void = () => undefined;
    const flow = result.current.connecting({
      connect: () => new Promise<ConnectResult>((resolve) => (finish = resolve)),
      finishChoice: vi.fn<ConnectFlow['finishChoice']>(),
      abandonChoice: vi.fn<ConnectFlow['abandonChoice']>(),
      resumeChoice: vi.fn<ConnectFlow['resumeChoice']>(),
    });

    const connecting = flow.connect('https://run.example.com');
    change(op('mi'));
    // What the upload sent; only the change after it is new to the server
    const uploaded = shown;
    change(op('km'));
    const next: SyncState = { ...state, confirmed: { version: 0, doc: uploaded } };
    finish({ kind: 'connected', state: next });
    await connecting;
    act(() => result.current.connect(next));

    expect(result.current.sync?.waiting()).toBe(1);
    const stored = JSON.parse(localStorage.getItem(SYNC_KEY) ?? '{}') as SyncState;
    expect(stored.queue.map((e) => e.operation.args)).toEqual([{ unit: 'km' }]);
  });

  it('a change made with no sync and no connect running is not kept', () => {
    const { result } = renderHook(() => useSync(store, language));
    result.current.changed(op('mi'));
    act(() => result.current.connect(state));
    expect(result.current.sync?.waiting()).toBe(0);
  });

  it('connect drops the changes when the server’s training replaced the phone’s', () => {
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    const { result } = renderHook(() => useSync(store, language));
    result.current.sync?.retire();
    result.current.sync?.changed(op('mi'));
    const next: SyncState = {
      ...state,
      connection: { ...state.connection, generation: 'gen-2' },
      confirmed: { version: 4, doc: { ...emptyDocument, unit: 'mi' } },
    };
    act(() => result.current.connect(next));
    expect(result.current.sync?.waiting()).toBe(0);
  });

  it('disconnect deletes the key and leaves no sync and no status', async () => {
    localStorage.setItem(SYNC_KEY, JSON.stringify(state));
    const { result } = renderHook(() => useSync(store, language));
    await act(() => result.current.disconnect());
    await waitFor(() => expect(result.current.status).toBeUndefined());
    expect(result.current.sync).toBeUndefined();
    expect(serverConnect.deleteKey).toHaveBeenCalled();
    expect(localStorage.getItem(SYNC_KEY)).toBeNull();
  });
});
