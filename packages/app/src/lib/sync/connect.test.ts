import type { ActivityRecord, IsoDate, RunRecord, TrackPoint } from '@plansays/engine';
import { MAX_UPLOAD_BYTES, applyOperation, emptyDocument, makeOperation } from '@plansays/training';
import type { TrainingDocument } from '@plansays/training';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chainOf } from '../export/collect';
import type { ExportTraining } from '../export/collect';
import exampleJson from '../export/example-export.json';
import { isTrainingReplaced } from '../health/forget';
import { BACKFILL_KEY } from '../import/backfill';
import { PAST_KEY } from '../intervals/past';
import { createPause } from '../intervals/pause';
import { RUNS_KEY, createRunsCheck } from '../intervals/runs';
import type { PlanStorage } from '../planStore';
import { uploadBytes } from './client';
import type { Client } from './client';
import {
  abandonChoice,
  authorizeUrl,
  connect,
  finishChoice,
  firstConnectCase,
  pkce,
  readCallback,
  resumeChoice,
} from './connect';
import type { ConnectDeps } from './connect';
import { hasTraining, summaryOf } from './controller';
import type { ServerConnectPlugin } from './serverConnect';
import { SYNC_KEY } from './state';
import type { SyncState } from './types';

const device = vi.hoisted(() => ({ platform: 'ios' }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const core = await importOriginal<typeof import('@capacitor/core')>();
  return { ...core, Capacitor: { ...core.Capacitor, getPlatform: () => device.platform } };
});

const forget = vi.hoisted(() => vi.fn());
vi.mock('@plansays/capacitor-watch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@plansays/capacitor-watch')>()),
  HealthConnect: { forget },
}));

const flushStorage = vi.hoisted(() => vi.fn());
vi.mock('../storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage')>()),
  flushStorage,
}));

beforeEach(() => {
  device.platform = 'ios';
  flushStorage.mockReset().mockResolvedValue(undefined);
  forget.mockReset().mockResolvedValue(undefined);
});

const today = '2026-12-16' as IsoDate;
const at = '2026-12-16T09:30:00.000Z';
const later = '2026-12-16T10:00:00.000Z';
const address = 'https://run.example.com';
const KEY = 'device-key-secret';

const track: TrackPoint[] = [
  { t: 0, d: 0 },
  { t: 60, d: 200 },
];
const recordOf = (id: string): RunRecord => ({
  id,
  source: { bundleId: 'com.apple.health' },
  start: '2026-12-15T09:00:00.000Z',
  end: '2026-12-15T09:25:00.000Z',
  date: '2026-12-15' as IsoDate,
  location: 'outdoor',
  distanceM: 5000,
  movingS: 1500,
  elapsedS: 1600,
  track,
});
const withRun = (d: TrainingDocument, id: string): TrainingDocument =>
  applyOperation(
    d,
    makeOperation({ op: 'recordRuns', args: { records: [recordOf(id)] } }, { today, at }, []),
  ).doc;

const chain = chainOf((exampleJson as unknown as { training: ExportTraining }).training);
const phoneDoc = withRun({ ...emptyDocument, chain, unit: 'mi' }, 'phone-run');
const serverDoc = withRun({ ...emptyDocument, chain }, 'server-run');
const updatedAt = '2026-12-10T08:00:00.000Z';

function memoryStorage(): ConnectDeps['storage'] {
  const entries = new Map<string, string>();
  return {
    getItem: (k) => entries.get(k) ?? null,
    setItem(k, v) {
      entries.set(k, v);
      return true;
    },
    removeItem: (k) => void entries.delete(k),
    loaded: () => true,
  };
}

const stored = (storage: PlanStorage): SyncState | null => {
  const text = storage.getItem(SYNC_KEY);
  return text === null ? null : (JSON.parse(text) as SyncState);
};

type Server = { generation: string; version: number; doc: TrainingDocument };

function setup(o: { phone?: TrainingDocument; server?: Server; signIn?: () => Promise<never> }) {
  const calls: string[] = [];
  // The bearer each authenticated call carried
  const bearers: (string | undefined)[] = [];
  let server = o.server;
  const client = {
    probe: vi.fn<Client['probe']>(() => {
      calls.push('probe');
      return Promise.resolve('plansays');
    }),
    token: vi.fn<Client['token']>(() => {
      calls.push('token');
      return Promise.resolve(KEY);
    }),
    status: vi.fn<Client['status']>(() =>
      Promise.resolve({
        account: 'Ana',
        minimumClient: '0.1.0',
        ...(server && { generation: server.generation, version: server.version, updatedAt }),
      }),
    ),
    document: vi.fn<Client['document']>(() => {
      calls.push('document');
      return Promise.resolve(server ?? { status: 'empty' as const });
    }),
    track: vi.fn<Client['track']>((id) =>
      Promise.resolve(id === 'server-run' ? [...track] : { status: 'notFound' }),
    ),
    upload: vi.fn<Client['upload']>(() => {
      calls.push('upload');
      return Promise.resolve({ generation: 'gen-new' });
    }),
    clear: vi.fn<Client['clear']>(() => {
      calls.push('clear');
      server = undefined;
      return Promise.resolve('cleared');
    }),
    send: vi.fn<Client['send']>(),
    operations: vi.fn<Client['operations']>(),
  } satisfies Client;
  const bound = (key?: string): Client => {
    const carry =
      <A extends unknown[], R>(f: (...a: A) => R) =>
      (...a: A): R => {
        bearers.push(key);
        return f(...a);
      };
    return {
      ...client,
      status: carry(client.status),
      document: carry(client.document),
      track: carry(client.track),
      upload: carry(client.upload),
      clear: carry(client.clear),
    };
  };
  const plugin = {
    signIn: vi.fn<ServerConnectPlugin['signIn']>(
      o.signIn ??
        (({ url }) => {
          const state = new URL(url).searchParams.get('state') ?? '';
          return Promise.resolve({
            url: `run.plansays.app://connected?code=the-code&state=${state}`,
          });
        }),
    ),
    getKey: vi.fn<ServerConnectPlugin['getKey']>(() => Promise.resolve({ key: KEY })),
    setKey: vi.fn<ServerConnectPlugin['setKey']>(() => {
      calls.push('setKey');
      return Promise.resolve();
    }),
    deleteKey: vi.fn<ServerConnectPlugin['deleteKey']>(() => Promise.resolve()),
    allowLocalNetwork: vi.fn<ServerConnectPlugin['allowLocalNetwork']>(() => {
      calls.push('allowLocalNetwork');
      return Promise.resolve({ access: 'granted' });
    }),
  };
  const storage = memoryStorage();
  const replaceAll = vi.fn<ConnectDeps['replaceAll']>(() => {
    calls.push('replaceAll');
    return Promise.resolve();
  });
  // The tracks on the phone, by run id
  const files = new Map([['phone-run', JSON.stringify(track)]]);
  const deps = {
    client: vi.fn((_address: string, key?: string) => bound(key)),
    plugin,
    store: { doc: () => o.phone ?? emptyDocument },
    storage,
    tracks: {
      read: (id: string) => Promise.resolve(files.get(id)),
      write: vi.fn<ConnectDeps['tracks']['write']>((id, data) => {
        calls.push(`write ${id}`);
        files.set(id, data);
        return Promise.resolve();
      }),
    },
    now: () => later,
    newId: () => 'state-1',
    exportPhone: vi.fn(() => {
      calls.push('exportPhone');
      return Promise.resolve(true);
    }),
    exportServer: vi.fn<ConnectDeps['exportServer']>(() => {
      calls.push('exportServer');
      return Promise.resolve(true);
    }),
    replaceAll,
    language: () => 'hu-HU',
  } satisfies ConnectDeps;
  return { client, plugin, storage, replaceAll, deps, calls, bearers, files };
}

const server: Server = { generation: 'gen-1', version: 7, doc: serverDoc };

describe('firstConnectCase', () => {
  it.each([
    [true, false, 'upload'],
    [false, true, 'download'],
    [true, true, 'choose'],
    [false, false, 'nothing'],
  ] as const)('phone %s, account %s: %s', (phone, account, expected) => {
    expect(firstConnectCase(phone, account)).toBe(expected);
  });
});

describe('hasTraining', () => {
  it('counts a chain, a past plan, a run or an activity, not settings', () => {
    expect(hasTraining({ ...emptyDocument, unit: 'mi' })).toBe(false);
    expect(hasTraining({ ...emptyDocument, chain })).toBe(true);
    expect(hasTraining(withRun(emptyDocument, 'r'))).toBe(true);
    expect(
      hasTraining({ ...emptyDocument, pastPlans: [{} as TrainingDocument['pastPlans'][number]] }),
    ).toBe(true);
    expect(
      hasTraining({ ...emptyDocument, activities: [{} as TrainingDocument['activities'][number]] }),
    ).toBe(true);
  });
});

describe('signing in', () => {
  it('the authorize address carries client, redirect, state, S256 challenge and device name', () => {
    const url = new URL(
      authorizeUrl(address, {
        state: 's-1',
        challenge: 'c-1',
        deviceName: 'iPhone',
        locale: 'hu-HU',
      }),
    );
    expect(url.origin + url.pathname).toBe(`${address}/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'plansays-app',
      redirect_uri: 'run.plansays.app://connected',
      state: 's-1',
      code_challenge: 'c-1',
      code_challenge_method: 'S256',
      device_name: 'iPhone',
      ui_locales: 'hu-HU',
    });
  });

  it('the challenge is the base64url SHA-256 of the verifier', async () => {
    const { verifier, challenge } = await pkce();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const expected = btoa(String.fromCharCode(...new Uint8Array(hash)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(challenge).toBe(expected);
  });

  it('a callback with another state is refused without calling the server', async () => {
    expect(readCallback('run.plansays.app://connected?code=c&state=other', 'mine')).toBe('refused');
    const { client, plugin, deps } = setup({
      signIn: () =>
        Promise.resolve({
          url: 'run.plansays.app://connected?code=c&state=other',
        }) as Promise<never>,
    });
    const result = await connect(address, deps);
    expect(result).toEqual({ kind: 'failed', problem: 'noSignIn' });
    expect(client.token).not.toHaveBeenCalled();
    expect(plugin.setKey).not.toHaveBeenCalled();
  });

  it('a callback without a code is refused', () => {
    expect(readCallback('run.plansays.app://connected?state=mine', 'mine')).toBe('refused');
    expect(readCallback('run.plansays.app://connected?code=&state=mine', 'mine')).toBe('refused');
    expect(readCallback('run.plansays.app://connected?code=c&state=mine', 'mine')).toEqual({
      code: 'c',
    });
  });

  it('a cancelled sign-in sheet changes nothing', async () => {
    const { client, plugin, storage, replaceAll, deps } = setup({
      phone: phoneDoc,
      signIn: () => Promise.reject(Object.assign(new Error('closed'), { code: 'cancelled' })),
    });
    expect(await connect(address, deps)).toEqual({ kind: 'cancelled' });
    expect(client.token).not.toHaveBeenCalled();
    expect(plugin.setKey).not.toHaveBeenCalled();
    expect(stored(storage)).toBeNull();
    expect(replaceAll).not.toHaveBeenCalled();
  });

  it('a server that is too old asks for its update before the sign-in', async () => {
    const { client, plugin, deps } = setup({});
    client.probe.mockResolvedValue('tooOld');
    expect(await connect(address, deps)).toEqual({ kind: 'failed', problem: 'updateServer' });
    expect(plugin.signIn).not.toHaveBeenCalled();
  });

  it('no Plan Says Run server at the address fails before the sign-in', async () => {
    const { client, plugin, deps } = setup({});
    client.probe.mockResolvedValue('other');
    const result = await connect(address, deps);
    expect(result).toEqual({
      kind: 'failed',
      problem: 'noServer',
    });
    expect(plugin.signIn).not.toHaveBeenCalled();
  });

  it.each([
    ['ios', 'iPhone'],
    ['android', 'Android phone'],
  ])('on %s the server is told the device is %s', async (platform, name) => {
    device.platform = platform;
    const { plugin, deps } = setup({});
    await connect(address, deps);
    const url = plugin.signIn.mock.calls[0]?.[0].url ?? '';
    expect(new URL(url).searchParams.get('device_name')).toBe(name);
  });

  // An older server refuses the Android app's origin, which looks like no network
  it.each([
    ['ios', 'noServer'],
    ['android', 'offlineOrOld'],
  ])('on %s an unreachable server is reported as %s', async (platform, problem) => {
    device.platform = platform;
    const { client, plugin, deps } = setup({});
    client.probe.mockResolvedValue('offline');
    expect(await connect(address, deps)).toEqual({ kind: 'failed', problem });
    expect(plugin.signIn).not.toHaveBeenCalled();
  });

  it.each(['granted', 'notNeeded'] as const)(
    'on Android asks for the home network before the first request, and goes on when %s',
    async (access) => {
      device.platform = 'android';
      const { plugin, deps, calls } = setup({ phone: phoneDoc });
      plugin.allowLocalNetwork.mockImplementation(() => {
        calls.push('allowLocalNetwork');
        return Promise.resolve({ access });
      });
      expect(await connect(`${address}/`, deps)).toMatchObject({ kind: 'connected' });
      expect(plugin.allowLocalNetwork.mock.calls).toEqual([[{ url: address }]]);
      expect(calls.slice(0, 2)).toEqual(['allowLocalNetwork', 'probe']);
    },
  );

  it('on Android stops before any request when the home network is refused', async () => {
    device.platform = 'android';
    const { client, plugin, storage, deps } = setup({ phone: phoneDoc });
    plugin.allowLocalNetwork.mockResolvedValue({ access: 'denied' });
    expect(await connect(address, deps)).toEqual({ kind: 'failed', problem: 'noLocalNetwork' });
    expect(client.probe).not.toHaveBeenCalled();
    expect(plugin.signIn).not.toHaveBeenCalled();
    expect(stored(storage)).toBeNull();
  });

  // Most servers need no permission
  it('on Android goes on when the check of the home network fails', async () => {
    device.platform = 'android';
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { plugin, deps } = setup({ phone: phoneDoc });
    plugin.allowLocalNetwork.mockRejectedValue(new Error(`no answer for ${address}`));
    expect(await connect(address, deps)).toMatchObject({ kind: 'connected' });
    expect(error.mock.calls).toEqual([['Could not check the access to the home network', 'Error']]);
    error.mockRestore();
  });

  it.each(['ios', 'web'])('on %s nothing asks for the home network', async (platform) => {
    device.platform = platform;
    const { plugin, deps } = setup({ phone: phoneDoc });
    expect(await connect(address, deps)).toMatchObject({ kind: 'connected' });
    expect(plugin.allowLocalNetwork).not.toHaveBeenCalled();
  });

  it('does not ask for the home network for an address it cannot use', async () => {
    device.platform = 'android';
    const { plugin, deps } = setup({});
    expect(await connect('http://192.168.1.20', deps)).toMatchObject({ problem: 'badAddress' });
    expect(plugin.allowLocalNetwork).not.toHaveBeenCalled();
  });

  it('says what stopped it before any training is read', async () => {
    const bad = setup({});
    expect(await connect('run.example', bad.deps)).toEqual({
      kind: 'failed',
      problem: 'badAddress',
    });
    expect(bad.client.probe).not.toHaveBeenCalled();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const closed = setup({ signIn: () => Promise.reject(new Error('no window')) });
    expect(await connect(address, closed.deps)).toEqual({ kind: 'failed', problem: 'noSignIn' });
    const locked = setup({});
    locked.plugin.setKey.mockRejectedValueOnce(new Error('keychain'));
    expect(await connect(address, locked.deps)).toEqual({ kind: 'failed', problem: 'keyNotSaved' });
    expect(locked.client.status).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it.each(['offline', 'unauthorized', 'invalid', 'updateServer', 'tooLarge', 'notEmpty'] as const)(
    'passes on that the upload ended with %s',
    async (status) => {
      const { client, deps } = setup({ phone: phoneDoc });
      client.upload.mockResolvedValueOnce({ status });
      expect(await connect(address, deps)).toEqual({ kind: 'failed', problem: status });
    },
  );

  it('a missing key reads as a sign-in that did not finish', async () => {
    const { client, deps } = setup({ phone: phoneDoc });
    client.upload.mockResolvedValueOnce({ status: 'noKey' });
    expect(await connect(address, deps)).toEqual({ kind: 'failed', problem: 'noSignIn' });
  });

  it('passes on that this app is too old to read the server’s training', async () => {
    const { client, deps } = setup({});
    client.document.mockResolvedValueOnce({ status: 'updateApp' });
    expect(await connect(address, deps)).toEqual({ kind: 'failed', problem: 'updateApp' });
  });

  it('a refused code fails in plain words and saves no key', async () => {
    const { client, plugin, deps } = setup({});
    client.token.mockResolvedValue('refused');
    const result = await connect(address, deps);
    expect(result).toEqual({ kind: 'failed', problem: 'noSignIn' });
    expect(JSON.stringify(result)).not.toMatch(/Error/);
    expect(plugin.setKey).not.toHaveBeenCalled();
  });
});

describe('connecting again without a key', () => {
  const waiting: SyncState = {
    connection: { address, account: 'Ana', generation: 'gen-1' },
    confirmed: { version: 5, doc: phoneDoc },
    queue: [],
    noKey: true,
  };
  function restored() {
    const all = setup({ phone: phoneDoc, server });
    all.storage.setItem(SYNC_KEY, JSON.stringify(waiting));
    return all;
  }

  it('the same server and account go on where they were', async () => {
    const { client, plugin, storage, replaceAll, deps } = restored();
    expect(await connect(address, deps, waiting.connection)).toEqual({ kind: 'resumed' });
    expect(plugin.setKey).toHaveBeenCalledWith({ key: KEY });
    expect(client.document).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
    expect(client.clear).not.toHaveBeenCalled();
    expect(replaceAll).not.toHaveBeenCalled();
    expect(stored(storage)).toEqual(waiting);
  });

  it.each([
    ['account', { account: 'Bea' }],
    ['server', { address: 'https://other.example.com' }],
  ])('another %s asks which training to keep', async (_, was) => {
    const { storage, deps } = restored();
    const result = await connect(address, deps, { ...waiting.connection, ...was });
    expect(result.kind).toBe('choose');
    expect(stored(storage)).toEqual(waiting);
  });

  it('stores no key while a stored connection could still use it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { client, plugin, storage, deps } = restored();
    storage.setItem(SYNC_KEY, JSON.stringify({ ...waiting, noKey: undefined }));
    expect(await connect(address, deps, waiting.connection)).toEqual({
      kind: 'failed',
      problem: 'keyNotSaved',
    });
    expect(plugin.signIn).not.toHaveBeenCalled();
    expect(plugin.setKey).not.toHaveBeenCalled();
    expect(client.status).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual([['The stored sync state could use a new key']]);
    error.mockRestore();
  });

  it('stores no key before the sync state is on disk', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { plugin, deps } = restored();
    flushStorage.mockRejectedValueOnce(new Error('disk full'));
    expect(await connect(address, deps, waiting.connection)).toEqual({
      kind: 'failed',
      problem: 'keyNotSaved',
    });
    expect(flushStorage).toHaveBeenCalledWith([SYNC_KEY]);
    // A sign-in would leave a device on the server
    expect(plugin.signIn).not.toHaveBeenCalled();
    expect(plugin.setKey).not.toHaveBeenCalled();
    expect(error.mock.calls).toEqual([['Could not save the sync state before the key', 'Error']]);
    error.mockRestore();
  });

  it('writes the sync state again before the sign-in, as an earlier write can have failed', async () => {
    const { storage, deps } = restored();
    const setItem = vi.spyOn(storage, 'setItem');
    await connect(address, deps, waiting.connection);
    expect(setItem.mock.calls).toEqual([[SYNC_KEY, JSON.stringify(waiting)]]);
  });

  it('removes a forgotten sync state again before the sign-in', async () => {
    const { storage, deps } = setup({ phone: phoneDoc });
    const removeItem = vi.spyOn(storage, 'removeItem');
    await connect(address, deps);
    expect(removeItem).toHaveBeenCalledWith(SYNC_KEY);
  });
});

describe('first connect', () => {
  it('an empty account gets the phone’s training uploaded', async () => {
    const { client, plugin, storage, replaceAll, deps, calls } = setup({ phone: phoneDoc });
    const result = await connect(address, deps);
    const state: SyncState = {
      connection: { address, account: 'Ana', generation: 'gen-new' },
      confirmed: { version: 0, doc: phoneDoc },
      queue: [],
      syncedAt: later,
    };
    expect(result).toEqual({ kind: 'connected', state });
    expect(client.token).toHaveBeenCalledWith('the-code', expect.any(String));
    expect(plugin.setKey).toHaveBeenCalledWith({ key: KEY });
    expect(calls.indexOf('setKey')).toBeGreaterThan(calls.indexOf('token'));
    expect(client.upload).toHaveBeenCalledWith(phoneDoc, new Map([['phone-run', track]]));
    expect(client.clear).not.toHaveBeenCalled();
    expect(stored(storage)).toEqual(state);
    expect(replaceAll).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(storage.getItem(SYNC_KEY)).not.toContain(KEY);
  });

  it('an account without training is cleared and gets the phone’s training', async () => {
    const bare: Server = { generation: 'gen-1', version: 2, doc: { ...emptyDocument, unit: 'km' } };
    const { deps, calls } = setup({ phone: phoneDoc, server: bare });
    const result = await connect(address, deps);
    expect(result.kind).toBe('connected');
    expect(calls.filter((c) => c === 'clear' || c === 'upload')).toEqual(['clear', 'upload']);
    expect(deps.exportServer).not.toHaveBeenCalled();
  });

  it('an empty phone downloads the server’s training with its tracks', async () => {
    const { client, storage, replaceAll, deps } = setup({ server });
    const result = await connect(address, deps);
    const state: SyncState = {
      connection: { address, account: 'Ana', generation: 'gen-1' },
      confirmed: { version: 7, doc: serverDoc },
      queue: [],
      syncedAt: later,
    };
    expect(result).toEqual({ kind: 'connected', state });
    expect(client.track).toHaveBeenCalledWith('server-run');
    expect(replaceAll).toHaveBeenCalledTimes(1);
    const [doc, tracks, current] = replaceAll.mock.calls[0] ?? [];
    expect(doc).toEqual(serverDoc);
    expect(tracks).toEqual(new Map([['server-run', track]]));
    expect(current?.()).toEqual(state);
    expect(client.upload).not.toHaveBeenCalled();
    // replaceAll writes the sync state in its commit
    expect(stored(storage)).toBeNull();
  });

  it('both have training asks which to keep with both summaries', async () => {
    const { client, storage, replaceAll, plugin, deps } = setup({ phone: phoneDoc, server });
    const result = await connect(address, deps);
    expect(result).toEqual({
      kind: 'choose',
      phone: summaryOf(phoneDoc),
      server: summaryOf(serverDoc, updatedAt),
    });
    expect(plugin.setKey).toHaveBeenCalledWith({ key: KEY });
    expect(client.upload).not.toHaveBeenCalled();
    expect(client.clear).not.toHaveBeenCalled();
    expect(replaceAll).not.toHaveBeenCalled();
    expect(stored(storage)).toBeNull();
  });

  it('keeping the phone’s exports the server’s first, clears it, then uploads', async () => {
    const { client, plugin, storage, deps, calls } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    const result = await finishChoice('phone', deps);
    expect(result).toEqual({
      kind: 'connected',
      state: {
        connection: { address, account: 'Ana', generation: 'gen-new' },
        confirmed: { version: 0, doc: phoneDoc },
        queue: [],
        syncedAt: later,
      },
    });
    expect(deps.exportServer).toHaveBeenCalledWith(serverDoc, new Map([['server-run', track]]));
    expect(calls.slice(calls.indexOf('exportServer'))).toEqual(['exportServer', 'clear', 'upload']);
    expect(client.upload).toHaveBeenCalledWith(phoneDoc, new Map([['phone-run', track]]));
    expect(plugin.signIn).toHaveBeenCalledTimes(1);
    expect(stored(storage)?.connection.generation).toBe('gen-new');
  });

  it('keeping the phone’s sends the server’s track of a run that has none here, as after a cloud backup', async () => {
    const both = withRun(phoneDoc, 'server-run');
    const { client, deps } = setup({ phone: both, server });
    await connect(address, deps);
    expect((await finishChoice('phone', deps)).kind).toBe('connected');
    expect(client.upload).toHaveBeenCalledWith(
      both,
      new Map([
        ['phone-run', track],
        ['server-run', track],
      ]),
    );
  });

  it('keeping the server’s exports the phone’s first, then downloads', async () => {
    const { client, replaceAll, deps, calls } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    const result = await finishChoice('server', deps);
    expect(result.kind).toBe('connected');
    expect(calls.indexOf('exportPhone')).toBeLessThan(calls.indexOf('replaceAll'));
    const [doc, tracks, current] = replaceAll.mock.calls[0] ?? [];
    expect(doc).toEqual(serverDoc);
    expect(tracks).toEqual(new Map([['server-run', track]]));
    expect(current?.()?.confirmed).toEqual({ version: 7, doc: serverDoc });
    expect(client.clear).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
  });

  it('keeping the server’s lets the runs only the phone had come again from intervals.icu', async () => {
    const phone = withRun(withRun(phoneDoc, 'icu-both'), 'icu-phone');
    const both: Server = { ...server, doc: withRun(serverDoc, 'icu-both') };
    const { storage, replaceAll, deps } = setup({ phone, server: both });
    const handled = ['both', 'phone', 'deleted'];
    storage.setItem(RUNS_KEY, JSON.stringify({ closed: false, handled, tries: {} }));
    const past = { status: 'done', leftOut: false, added: ['both', 'phone', 'deleted'] };
    storage.setItem(PAST_KEY, JSON.stringify(past));
    const kept = () =>
      (JSON.parse(storage.getItem(RUNS_KEY) ?? '{}') as { handled: string[] }).handled;
    await connect(address, deps);
    expect(kept()).toEqual(handled);
    // The app restarts at the end of it, so it is written before
    replaceAll.mockImplementationOnce(() => {
      expect(kept()).toEqual(['both', 'deleted']);
      expect(JSON.parse(storage.getItem(PAST_KEY) ?? '{}')).toMatchObject({
        status: 'idle',
        added: ['both', 'deleted'],
      });
      return Promise.resolve();
    });
    expect((await finishChoice('server', deps)).kind).toBe('connected');
    expect(replaceAll).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['nothing more is noted of the runs from intervals.icu', 'connected', []],
    ['noting them goes on when that fails', 'failed', ['only-here']],
  ] as const)('once the server’s takes over, %s', async (_, kind, handled) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const phone = withRun(phoneDoc, 'icu-only-here');
    const { storage, replaceAll, deps } = setup({ phone, server });
    const run = { date: '2026-12-26', source: 'COROS', type: 'Run', elapsedS: 1800, movingS: 1800 };
    const listed = { ...run, id: 'only-here', start: '2026-12-26T07:00:00.000Z' };
    const runs = createRunsCheck({
      client: () => ({
        activities: async () => [{ ...listed, indoor: false, analyzed: true }],
        laps: async () => [],
        curves: async () => undefined,
      }),
      access: { read: async () => ({ kind: 'token', value: 't' }) },
      storage,
      pause: createPause(() => 0),
      today: () => '2026-12-27',
      now: () => Date.parse('2026-12-27T12:00:00.000Z'),
      knownIds: () => new Set(['icu-only-here']),
      importFound: async () => undefined,
    });
    if (kind === 'failed') replaceAll.mockRejectedValueOnce(new Error('full'));
    await connect(address, deps);
    expect((await finishChoice('server', deps)).kind).toBe(kind);
    await runs.check('2026-12-01', () => true);
    const noted = JSON.parse(storage.getItem(RUNS_KEY) ?? '{}') as { handled?: string[] };
    expect(noted.handled ?? []).toEqual(handled);
  });

  describe('and Health Connect', () => {
    const walk = (id: string): ActivityRecord => ({
      ...{ id, source: { bundleId: 'com.example.watch' }, type: 'walk', durationS: 1500 },
      ...{ start: '2026-12-15T09:00:00.000Z', end: '2026-12-15T09:25:00.000Z', date: '2026-12-15' },
    });
    const phone = {
      ...withRun(withRun(phoneDoc, 'both'), 'icu-phone'),
      activities: [walk('walk-both'), walk('walk-phone')],
    };
    const both: Server = {
      ...server,
      doc: { ...withRun(serverDoc, 'both'), activities: [walk('walk-both')] },
    };

    it('lets what only the phone had come again, before the app restarts', async () => {
      device.platform = 'android';
      const { replaceAll, deps } = setup({ phone, server: both });
      await connect(address, deps);
      expect(forget).not.toHaveBeenCalled();
      // What there was when it replaced. A failure, so that the state of this module is as before
      const before: unknown[] = [];
      replaceAll.mockImplementationOnce(() => {
        before.push([...forget.mock.calls], isTrainingReplaced());
        return Promise.reject(new Error('full'));
      });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect((await finishChoice('server', deps)).kind).toBe('failed');
      expect(before).toEqual([[[{ workoutIds: ['phone-run', 'walk-phone'] }]], true]);
      expect(isTrainingReplaced()).toBe(false);
    });

    const cursor = JSON.stringify({ before: at, excluding: [], total: 1, read: 1, done: true });

    it('reads the past runs from the start again, once those are replaced', async () => {
      device.platform = 'android';
      const { storage, replaceAll, deps } = setup({ phone, server: both });
      storage.setItem(BACKFILL_KEY, cursor);
      await connect(address, deps);
      expect(storage.getItem(BACKFILL_KEY)).toBe(cursor);
      const seen: unknown[] = [];
      replaceAll.mockImplementationOnce(() => {
        seen.push(storage.getItem(BACKFILL_KEY), flushStorage.mock.lastCall?.[0]);
        return Promise.reject(new Error('full'));
      });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect((await finishChoice('server', deps)).kind).toBe('failed');
      expect(seen).toEqual([null, expect.arrayContaining([BACKFILL_KEY])]);
      expect(storage.getItem(BACKFILL_KEY)).toBe(cursor);
    });

    it.each([
      ['on the iPhone', 'ios', phone],
      ['when nothing is replaced', 'android', withRun(phoneDoc, 'both')],
    ] as const)('keeps how far the past runs were read %s', async (_, platform, held) => {
      device.platform = platform;
      const doc = platform === 'ios' ? both.doc : held;
      const { storage, deps } = setup({ phone: held, server: { ...both, doc } });
      storage.setItem(BACKFILL_KEY, cursor);
      await connect(address, deps);
      expect((await finishChoice('server', deps)).kind).toBe('connected');
      expect(storage.getItem(BACKFILL_KEY)).toBe(cursor);
    });

    it('replaces nothing when it cannot forget them', async () => {
      device.platform = 'android';
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { replaceAll, deps } = setup({ phone, server: both });
      await connect(address, deps);
      forget.mockRejectedValue(new TypeError('private details'));
      expect(await finishChoice('server', deps)).toEqual({
        kind: 'failed',
        problem: 'notReplaced',
      });
      expect(replaceAll).not.toHaveBeenCalled();
      expect(isTrainingReplaced()).toBe(false);
      expect(error.mock.lastCall).toEqual([
        'Could not replace the training from the server',
        'TypeError',
      ]);
    });

    it('is not asked on the iPhone', async () => {
      const { deps } = setup({ phone, server: both });
      await connect(address, deps);
      expect((await finishChoice('server', deps)).kind).toBe('connected');
      expect(forget).not.toHaveBeenCalled();
      expect(isTrainingReplaced()).toBe(false);
    });
  });

  it('cancelling the export cancels the connect and keeps the key', async () => {
    const { client, plugin, storage, replaceAll, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    deps.exportServer.mockResolvedValueOnce(false);
    expect(await finishChoice('phone', deps)).toEqual({ kind: 'cancelled' });
    expect(client.clear).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
    expect(plugin.deleteKey).not.toHaveBeenCalled();
    expect(stored(storage)).toBeNull();
    deps.exportPhone.mockResolvedValueOnce(false);
    expect(await finishChoice('server', deps)).toEqual({ kind: 'cancelled' });
    expect(replaceAll).not.toHaveBeenCalled();
    // A retry needs no new sign-in
    expect((await finishChoice('phone', deps)).kind).toBe('connected');
    expect(plugin.signIn).toHaveBeenCalledTimes(1);
  });

  it('neither having training connects to the server’s document', async () => {
    const bare: Server = { generation: 'gen-1', version: 2, doc: { ...emptyDocument, unit: 'km' } };
    const { client, replaceAll, deps } = setup({ server: bare });
    const result = await connect(address, deps);
    expect(result.kind).toBe('connected');
    expect(replaceAll.mock.calls[0]?.[0]).toEqual(bare.doc);
    expect(client.upload).not.toHaveBeenCalled();
  });
});

describe('one connect at a time', () => {
  it('a second connect started while one runs does not proceed', async () => {
    let finishSignIn: (v: { url: string }) => void = () => undefined;
    const { client, plugin, deps } = setup({ phone: phoneDoc });
    plugin.signIn.mockImplementationOnce(() => new Promise((resolve) => (finishSignIn = resolve)));
    const firstConnect = connect(address, deps);
    await vi.waitFor(() => expect(plugin.signIn).toHaveBeenCalledTimes(1));
    const second = await connect('https://other.example.com', deps);
    expect(second).toEqual({ kind: 'failed', problem: 'busy' });
    expect(client.probe).toHaveBeenCalledTimes(1);
    expect(plugin.signIn).toHaveBeenCalledTimes(1);
    finishSignIn({ url: 'run.plansays.app://connected?code=the-code&state=state-1' });
    expect((await firstConnect).kind).toBe('connected');
    expect(plugin.setKey).toHaveBeenCalledTimes(1);
  });

  it('a finishChoice started while one runs does not proceed', async () => {
    const { client, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    let finishExport: (v: boolean) => void = () => undefined;
    deps.exportServer.mockImplementationOnce(
      () => new Promise((resolve) => (finishExport = resolve)),
    );
    const firstChoice = finishChoice('phone', deps);
    await vi.waitFor(() => expect(deps.exportServer).toHaveBeenCalledTimes(1));
    expect(await finishChoice('server', deps)).toEqual({ kind: 'failed', problem: 'busy' });
    expect(await connect(address, deps)).toEqual({ kind: 'failed', problem: 'busy' });
    expect(deps.exportPhone).not.toHaveBeenCalled();
    finishExport(true);
    expect((await firstChoice).kind).toBe('connected');
    expect(client.upload).toHaveBeenCalledTimes(1);
  });

  it('the session calls carry the key from this flow’s token even if the Keychain holds another', async () => {
    const { plugin, deps, bearers } = setup({ phone: phoneDoc, server });
    plugin.getKey.mockResolvedValue({ key: 'another-servers-key' });
    await connect(address, deps);
    await finishChoice('phone', deps);
    expect(bearers.length).toBeGreaterThan(3);
    expect(new Set(bearers)).toEqual(new Set([KEY]));
    expect(plugin.getKey).not.toHaveBeenCalled();
  });
});

describe('choosing again while connected', () => {
  it('finishes with the key of the connected server, without a new sign-in', async () => {
    const { plugin, deps, bearers } = setup({ phone: phoneDoc, server });
    plugin.getKey.mockResolvedValue({ key: 'connected-key' });
    await resumeChoice({ address, account: 'Ana' }, deps);
    const result = await finishChoice('phone', deps);
    expect(result.kind).toBe('connected');
    expect(result.kind === 'connected' && result.state.connection.account).toBe('Ana');
    expect(new Set(bearers)).toEqual(new Set(['connected-key']));
    expect(plugin.signIn).not.toHaveBeenCalled();
  });

  it('refuses when the Keychain holds no key', async () => {
    const { plugin, deps } = setup({ phone: phoneDoc, server });
    plugin.getKey.mockResolvedValue({});
    await expect(resumeChoice({ address, account: 'Ana' }, deps)).rejects.toThrow();
  });
});

describe('cancelling at the choice', () => {
  it('removes the key and leaves the phone unconnected', async () => {
    const { plugin, storage, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    await abandonChoice(deps);
    expect(plugin.deleteKey).toHaveBeenCalledTimes(1);
    expect(stored(storage)).toBeNull();
    await expect(finishChoice('phone', deps)).rejects.toThrow();
  });
});

describe('failures while finishing the choice', () => {
  it('a failed export of the server’s training changes nothing', async () => {
    const { client, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    deps.exportServer.mockRejectedValueOnce(new Error('disk full'));
    const result = await finishChoice('phone', deps);
    expect(result).toEqual({ kind: 'failed', problem: 'exportFailed' });
    expect(client.clear).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
  });

  it('a failed export of the phone’s training replaces nothing', async () => {
    const { replaceAll, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    deps.exportPhone.mockRejectedValueOnce(new Error('disk full'));
    expect(await finishChoice('server', deps)).toEqual({ kind: 'failed', problem: 'exportFailed' });
    expect(replaceAll).not.toHaveBeenCalled();
  });

  it('an upload failing after the clear leaves the phone as it was, and a retry uploads without clearing', async () => {
    const { client, storage, replaceAll, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    client.upload.mockResolvedValueOnce({ status: 'offline' });
    expect(await finishChoice('phone', deps)).toEqual({
      kind: 'failed',
      problem: 'offline',
    });
    expect(stored(storage)).toBeNull();
    expect(replaceAll).not.toHaveBeenCalled();
    expect((await finishChoice('phone', deps)).kind).toBe('connected');
    expect(client.clear).toHaveBeenCalledTimes(1);
    expect(client.upload).toHaveBeenCalledTimes(2);
  });

  // The controller sends what the phone has beyond the confirmed document
  it.each(['clear', 'upload'] as const)(
    'a change made during the %s is not taken for one the server has',
    async (step) => {
      const { client, storage, deps } = setup({ phone: phoneDoc, server });
      const changed = withRun(phoneDoc, 'run-meanwhile');
      let doc = phoneDoc;
      deps.store.doc = () => doc;
      const answer = client[step].getMockImplementation() as () => Promise<never>;
      client[step].mockImplementationOnce(() => {
        doc = changed;
        return answer();
      });
      await connect(address, deps);
      expect((await finishChoice('phone', deps)).kind).toBe('connected');
      const [uploaded] = client.upload.mock.calls[0] ?? [];
      expect(uploaded).toEqual(phoneDoc);
      expect(stored(storage)?.confirmed.doc).toEqual(uploaded);
      expect(deps.store.doc()).toBe(changed);
    },
  );

  describe('with a run whose track only the server has', () => {
    const both = withRun(phoneDoc, 'server-run');
    const all = new Map([
      ['phone-run', track],
      ['server-run', track],
    ]);

    it.each([
      ['the upload fails after the clear', 'upload'],
      ['the answer to the clear is lost', 'clear'],
    ] as const)('a retry still sends that track when %s', async (_, step) => {
      const { client, deps } = setup({ phone: both, server });
      await connect(address, deps);
      if (step === 'upload') client.upload.mockResolvedValueOnce({ status: 'offline' });
      else {
        const clear = client.clear.getMockImplementation();
        client.clear.mockImplementationOnce(async () => {
          await clear?.();
          return 'offline';
        });
      }
      expect((await finishChoice('phone', deps)).kind).toBe('failed');
      expect((await finishChoice('phone', deps)).kind).toBe('connected');
      expect(client.clear).toHaveBeenCalledTimes(1);
      expect(client.upload).toHaveBeenLastCalledWith(both, all);
    });

    it('a retry while connected still sends that track', async () => {
      const { client, deps } = setup({ phone: both, server });
      const connection = { address, account: 'Ana' };
      await resumeChoice(connection, deps);
      client.upload.mockResolvedValueOnce({ status: 'offline' });
      expect((await finishChoice('phone', deps)).kind).toBe('failed');
      await resumeChoice(connection, deps);
      expect((await finishChoice('phone', deps)).kind).toBe('connected');
      expect(client.upload).toHaveBeenLastCalledWith(both, all);
    });

    it('is on the phone before the account is cleared', async () => {
      const { calls, files, deps } = setup({ phone: both, server });
      await connect(address, deps);
      expect((await finishChoice('phone', deps)).kind).toBe('connected');
      expect(calls.slice(calls.indexOf('exportServer') + 1)).toEqual([
        'write server-run',
        'clear',
        'upload',
      ]);
      expect(files.get('server-run')).toBe(JSON.stringify(track));
    });

    it('a track that came in while the others were read is not replaced', async () => {
      const newer = JSON.stringify([...track, { t: 120, d: 400 }]);
      const { files, deps } = setup({ phone: withRun(both, 'last-run'), server });
      await connect(address, deps);
      const read = deps.tracks.read;
      deps.tracks.read = async (id) => {
        if (id === 'last-run') files.set('server-run', newer);
        return read(id);
      };
      expect((await finishChoice('phone', deps)).kind).toBe('connected');
      expect(files.get('server-run')).toBe(newer);
    });

    it('a new sign-in still sends it after the app was closed halfway', async () => {
      const { client, deps } = setup({ phone: both, server });
      await connect(address, deps);
      client.upload.mockResolvedValueOnce({ status: 'offline' });
      expect((await finishChoice('phone', deps)).kind).toBe('failed');
      await abandonChoice(deps);
      expect((await connect(address, deps)).kind).toBe('connected');
      expect(client.upload).toHaveBeenLastCalledWith(both, all);
    });

    it('the server stays as it was when the track can’t be saved here', async () => {
      const { client, deps } = setup({ phone: both, server });
      await connect(address, deps);
      deps.tracks.write.mockRejectedValueOnce(new Error('disk full'));
      expect(await finishChoice('phone', deps)).toEqual({
        kind: 'failed',
        problem: 'detailsNotSaved',
      });
      expect(client.clear).not.toHaveBeenCalled();
      expect(client.upload).not.toHaveBeenCalled();
    });
  });

  describe('with training near the limit of the server', () => {
    const both = withRun(phoneDoc, 'server-run');
    const all = new Map([
      ['phone-run', track],
      ['server-run', track],
    ]);
    // A source name of two bytes a letter fills the upload up to that many bytes
    const sized = (bytes: number): TrainingDocument => {
      const named = (name: string): TrainingDocument => ({
        ...both,
        runs: both.runs.map((r) =>
          r.id === 'phone-run' ? { ...r, source: { bundleId: 'org.example', app: name } } : r,
        ),
      });
      const left = bytes - uploadBytes(named(''), all);
      return named('ő'.repeat(Math.floor(left / 2)) + 'x'.repeat(left % 2));
    };

    it('clears nothing when it is too large', async () => {
      const phone = sized(MAX_UPLOAD_BYTES + 1);
      const { client, calls, storage, deps } = setup({ phone, server });
      await connect(address, deps);
      expect(await finishChoice('phone', deps)).toEqual({ kind: 'failed', problem: 'tooLarge' });
      expect(calls.at(-1)).toBe('exportServer');
      expect(client.clear).not.toHaveBeenCalled();
      expect(stored(storage)).toBeNull();
    });

    it('sends what just fits', async () => {
      const { client, deps } = setup({ phone: sized(MAX_UPLOAD_BYTES), server });
      await connect(address, deps);
      expect((await finishChoice('phone', deps)).kind).toBe('connected');
      expect(client.upload).toHaveBeenCalledTimes(1);
    });
  });

  it('a track that can’t be read here leaves the server as it was', async () => {
    const { client, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    deps.tracks.read = () => Promise.reject(new Error('disk error'));
    expect(await finishChoice('phone', deps)).toEqual({
      kind: 'failed',
      problem: 'unreadableHere',
    });
    expect(client.clear).not.toHaveBeenCalled();
    expect(client.upload).not.toHaveBeenCalled();
  });

  it('a server that is too old asks to update it, and leaves the phone as it was', async () => {
    const { client, storage, replaceAll, deps } = setup({ phone: phoneDoc });
    client.status.mockResolvedValueOnce({ status: 'updateServer' });
    expect(await connect(address, deps)).toEqual({
      kind: 'failed',
      problem: 'updateServer',
    });
    expect(client.upload).not.toHaveBeenCalled();
    expect(replaceAll).not.toHaveBeenCalled();
    expect(stored(storage)).toBeNull();
  });

  it('the server’s tracks failing before the export clears nothing', async () => {
    const { client, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    client.track.mockResolvedValueOnce({ status: 'offline' });
    expect(await finishChoice('phone', deps)).toEqual({ kind: 'failed', problem: 'offline' });
    expect(deps.exportServer).not.toHaveBeenCalled();
    expect(client.clear).not.toHaveBeenCalled();
  });

  it('a failed replace of the phone’s training says nothing was changed', async () => {
    const { replaceAll, deps } = setup({ phone: phoneDoc, server });
    await connect(address, deps);
    replaceAll.mockRejectedValueOnce(new Error('disk full'));
    expect(await finishChoice('server', deps)).toEqual({
      kind: 'failed',
      problem: 'notReplaced',
    });
  });
});

describe('while stored files cannot be read', () => {
  const server = { generation: 'gen-1', version: 3, doc: serverDoc };
  const unreadable = () => {
    const s = setup({ phone: phoneDoc, server });
    s.deps.storage.loaded = () => false;
    return s;
  };
  const refused = {
    kind: 'failed',
    problem: 'unreadableHere',
  };

  it('connects to no server', async () => {
    const { client, plugin, deps } = unreadable();
    expect(await connect(address, deps)).toEqual(refused);
    expect(client.probe).not.toHaveBeenCalled();
    expect(plugin.signIn).not.toHaveBeenCalled();
  });

  it.each(['phone', 'server'] as const)('replaces nothing when keeping the %s', async (keep) => {
    const { calls, replaceAll, deps } = unreadable();
    await resumeChoice({ address, account: 'Ana' }, deps);
    expect(await finishChoice(keep, deps)).toEqual(refused);
    expect(calls).toEqual([]);
    expect(replaceAll).not.toHaveBeenCalled();
  });
});
