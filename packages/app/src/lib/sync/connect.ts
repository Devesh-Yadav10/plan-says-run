import { Capacitor } from '@capacitor/core';
import type { TrackPoint } from '@plansays/engine';
import type { ConnectProblem } from '@plansays/text';
import { MAX_UPLOAD_BYTES } from '@plansays/training';
import type { TrainingDocument } from '@plansays/training';
import { forgetReplacedHealth } from '../health/forget';
import { BACKFILL_KEY } from '../import/backfill';
import { PAST_KEY, forgetReplacedPast } from '../intervals/past';
import { RUNS_KEY, forgetReplaced } from '../intervals/runs';
import type { PlanStorage } from '../planStore';
import { loadTrack } from '../runStore';
import { flushStorage } from '../storage';
import type { TrackStore } from '../trackStore';
import type { TrainingStore } from '../trainingStore';
import { checkAddress, uploadBytes } from './client';
import type { Client } from './client';
import { hasTraining, summaryOf } from './controller';
import type { ServerConnectPlugin } from './serverConnect';
import { SYNC_KEY, isSafeForNewKey, saveSyncState } from './state';
import type { Confirmed, Connection, Summary, SyncState } from './types';

export type FirstConnect = 'upload' | 'download' | 'choose' | 'nothing';

export type ConnectResult =
  | { kind: 'connected'; state: SyncState }
  // The connection whose key was missing goes on, with its waiting changes
  | { kind: 'resumed' }
  | { kind: 'choose'; phone: Summary; server: Summary }
  | { kind: 'cancelled' }
  | { kind: 'failed'; problem: ConnectProblem };

export type ConnectDeps = {
  // key: the bearer every call carries; without one, only probe and token work
  client: (address: string, key?: string) => Client;
  plugin: ServerConnectPlugin;
  store: Pick<TrainingStore, 'doc'>;
  storage: PlanStorage & { loaded(): boolean };
  tracks: Pick<TrackStore, 'read' | 'write'>;
  now: () => string;
  newId: () => string;
  // The language in use with the region, such as "hu-HU"
  language: () => string;
  // false when the runner closed the share sheet without saving
  exportPhone(): Promise<boolean>;
  exportServer(doc: TrainingDocument, tracks: ReadonlyMap<string, TrackPoint[]>): Promise<boolean>;
  replaceAll: (
    doc: TrainingDocument,
    tracks: ReadonlyMap<string, TrackPoint[]>,
    state: () => SyncState | undefined,
  ) => Promise<void>;
};

// The app and every server know each other by these
const CLIENT_ID = 'plansays-app';
const REDIRECT_URI = 'run.plansays.app://connected';
const CALLBACK_SCHEME = 'run.plansays.app';
// The plugin rejects with this code when the runner closes the sign-in sheet
const CANCELLED = 'cancelled';

// The flow's own client always has its key, so noKey is not a problem of its own
const failed = (problem: ConnectProblem | 'noKey'): ConnectResult => ({
  kind: 'failed',
  problem: problem === 'noKey' ? 'noSignIn' : problem,
});

export function firstConnectCase(
  phoneHasTraining: boolean,
  accountHasTraining: boolean,
): FirstConnect {
  if (phoneHasTraining) return accountHasTraining ? 'choose' : 'upload';
  return accountHasTraining ? 'download' : 'nothing';
}

export function authorizeUrl(
  address: string,
  p: { state: string; challenge: string; deviceName: string; locale: string },
): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    state: p.state,
    code_challenge: p.challenge,
    code_challenge_method: 'S256',
    device_name: p.deviceName,
    // The server's pages follow it before the browser's language
    ui_locales: p.locale,
  });
  return `${address}/authorize?${query}`;
}

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export async function pkce(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(hash)) };
}

export function readCallback(url: string, sentState: string): { code: string } | 'refused' {
  if (!url.startsWith(`${REDIRECT_URI}?`)) return 'refused';
  const fields = new URLSearchParams(url.slice(REDIRECT_URI.length + 1));
  const state = fields.getAll('state');
  const code = fields.getAll('code');
  if (state.length !== 1 || state[0] !== sentState) return 'refused';
  if (code.length !== 1 || !code[0]) return 'refused';
  return { code: code[0] };
}

type Tracks = ReadonlyMap<string, TrackPoint[]>;

// Kept in memory between a choose result and finishChoice, the key with it: a flow never reads
// its bearer from the Keychain, which another connect may have written meanwhile
let pending: { address: string; account: string; key: string } | undefined;
// One connect or finishChoice at a time
let running = false;

type Session = {
  address: string;
  account: string;
  key: string;
  updatedAt?: string;
  client: Client;
};
type Download = { generation: string } & Confirmed;

const nameOf = (e: unknown): string => (e instanceof Error ? e.name : typeof e);

// elsewhere: the server's, for a run whose track is not on this phone, as a cloud backup leaves the
// tracks out. lacking: those taken from there
async function phoneTracks(
  deps: ConnectDeps,
  doc: TrainingDocument,
  elsewhere: Tracks,
): Promise<{ tracks: Tracks; lacking: Tracks }> {
  const tracks = new Map<string, TrackPoint[]>();
  const lacking = new Map<string, TrackPoint[]>();
  for (const run of doc.runs) {
    if (!run.hasTrack) continue;
    // One that is missing or damaged everywhere goes without. Rejects when a file can't be read
    const own = await loadTrack(deps.tracks, run.id);
    const track = own ?? elsewhere.get(run.id);
    if (track === undefined) continue;
    tracks.set(run.id, track);
    if (own === undefined) lacking.set(run.id, track);
  }
  return { tracks, lacking };
}

async function serverTracks(
  client: Client,
  doc: TrainingDocument,
): Promise<Map<string, TrackPoint[]> | { status: ConnectProblem | 'noKey' }> {
  const tracks = new Map<string, TrackPoint[]>();
  for (const run of doc.runs) {
    if (!run.hasTrack) continue;
    const answer = await client.track(run.id);
    if (Array.isArray(answer)) tracks.set(run.id, answer);
    else if (answer.status !== 'notFound') return { status: answer.status };
  }
  return tracks;
}

const stateOf = (
  s: Session,
  deps: ConnectDeps,
  { generation, ...confirmed }: Download,
): SyncState => ({
  connection: { address: s.address, account: s.account, generation },
  confirmed,
  queue: [],
  syncedAt: deps.now(),
});

// clear: the account holds a document, which the upload would refuse. held: the account's tracks
async function upload(
  s: Session,
  deps: ConnectDeps,
  clear: boolean,
  held: Tracks = new Map(),
): Promise<ConnectResult> {
  // All that is sent is read and measured first, so nothing here can fail once the account is empty
  const doc = deps.store.doc();
  let sent: Awaited<ReturnType<typeof phoneTracks>>;
  try {
    sent = await phoneTracks(deps, doc, held);
  } catch (e) {
    console.error('Could not read a track to upload', nameOf(e));
    return failed('unreadableHere');
  }
  if (uploadBytes(doc, sent.tracks) > MAX_UPLOAD_BYTES) return failed('tooLarge');
  // Once the account is empty, this phone may be the only place that has them
  try {
    for (const [id, track] of sent.lacking) {
      // A newer one can have come in meanwhile
      if ((await loadTrack(deps.tracks, id)) !== undefined) continue;
      await deps.tracks.write(id, JSON.stringify(track));
    }
  } catch (e) {
    console.error("Could not save the server's tracks before the upload", nameOf(e));
    return failed('detailsNotSaved');
  }
  if (clear) {
    const cleared = await s.client.clear();
    if (cleared !== 'cleared') return failed(cleared);
  }
  const done = await s.client.upload(doc, sent.tracks);
  if ('status' in done) return failed(done.status);
  const state = stateOf(s, deps, { generation: done.generation, version: 0, doc });
  // A failed save keeps the state in memory, as the controller does; its next change saves it whole
  if (!saveSyncState(deps.storage, state)) console.warn('Could not save the sync state');
  pending = undefined;
  return { kind: 'connected', state };
}

async function download(s: Session, deps: ConnectDeps, got: Download): Promise<ConnectResult> {
  const tracks = await serverTracks(s.client, got.doc);
  if ('status' in tracks) return failed(tracks.status);
  const state = stateOf(s, deps, got);
  const kept = new Set(got.doc.runs.map((r) => r.id));
  const phone = deps.store.doc();
  const phoneRuns = phone.runs.map((r) => r.id);
  // Before the replacing, which restarts the app. When that fails the phone still holds the runs
  const replaced = new Set(phoneRuns.filter((id) => !kept.has(id)));
  const goOnNoting = forgetReplaced(deps.storage, replaced);
  forgetReplacedPast(deps.storage, replaced);
  const keptActivities = new Set(got.doc.activities.map((a) => a.id));
  const activities = phone.activities.map((a) => a.id).filter((id) => !keptActivities.has(id));
  const health = forgetReplacedHealth(deps.storage, new Set([...replaced, ...activities]));
  try {
    await health.forgotten;
    await flushStorage([RUNS_KEY, PAST_KEY, BACKFILL_KEY]);
    await deps.replaceAll(got.doc, tracks, () => state);
  } catch (e) {
    goOnNoting();
    health.goOn();
    console.error('Could not replace the training from the server', nameOf(e));
    return failed('notReplaced');
  }
  pending = undefined;
  return { kind: 'connected', state };
}

async function first(s: Session, deps: ConnectDeps): Promise<ConnectResult> {
  const got = await s.client.document();
  if ('status' in got && got.status !== 'empty') return failed(got.status);
  if ('status' in got) return upload(s, deps, false);
  const phone = deps.store.doc();
  switch (firstConnectCase(hasTraining(phone), hasTraining(got.doc))) {
    // The account's document holds settings or a log, no training
    case 'upload':
      return upload(s, deps, true);
    case 'download':
    case 'nothing':
      return download(s, deps, got);
    case 'choose':
      pending = { address: s.address, account: s.account, key: s.key };
      return {
        kind: 'choose',
        phone: summaryOf(phone),
        server: summaryOf(got.doc, s.updatedAt),
      };
  }
}

// What could not be read would be missing from an upload, and an upload can replace the server's
// training
async function alone(
  deps: ConnectDeps,
  flow: () => Promise<ConnectResult>,
): Promise<ConnectResult> {
  if (!deps.storage.loaded()) return failed('unreadableHere');
  if (running) return failed('busy');
  running = true;
  try {
    return await flow();
  } finally {
    running = false;
  }
}

// paused: the connection whose key is missing
export const connect = (
  address: string,
  deps: ConnectDeps,
  paused?: Connection,
): Promise<ConnectResult> => alone(deps, () => connectOnce(address, deps, paused));

// A check that fails stops nobody: most servers need no permission, and the probe finds out the rest
async function mayReach(origin: string, plugin: ServerConnectPlugin): Promise<boolean> {
  try {
    return (await plugin.allowLocalNetwork({ url: origin })).access !== 'denied';
  } catch (e) {
    console.error('Could not check the access to the home network', nameOf(e));
    return true;
  }
}

// The key can be another account's, and a restart before the choice ends would sync with it what the
// disk holds then
async function mayStoreKey(storage: ConnectDeps['storage']): Promise<boolean> {
  // Once more, as nothing else tries again after a failed write
  const kept = storage.getItem(SYNC_KEY);
  if (kept === null) storage.removeItem(SYNC_KEY);
  else storage.setItem(SYNC_KEY, kept);
  try {
    await flushStorage([SYNC_KEY]);
  } catch (e) {
    console.error('Could not save the sync state before the key', nameOf(e));
    return false;
  }
  if (isSafeForNewKey(storage)) return true;
  console.error('The stored sync state could use a new key');
  return false;
}

async function connectOnce(
  address: string,
  deps: ConnectDeps,
  paused?: Connection,
): Promise<ConnectResult> {
  pending = undefined;
  const origin = checkAddress(address);
  if (origin === undefined) return failed('badAddress');
  const android = Capacitor.getPlatform() === 'android';
  if (android && !(await mayReach(origin, deps.plugin))) return failed('noLocalNetwork');
  const client = deps.client(origin);
  const found = await client.probe(origin);
  // Its sign-in page would refuse this app without a reason
  if (found === 'tooOld') return failed('updateServer');
  if (found === 'offline' && android) return failed('offlineOrOld');
  if (found !== 'plansays') return failed('noServer');

  // Before the sign-in, which adds a device on the server
  if (!(await mayStoreKey(deps.storage))) return failed('keyNotSaved');

  const sent = deps.newId();
  const { verifier, challenge } = await pkce();
  let callback: string;
  try {
    ({ url: callback } = await deps.plugin.signIn({
      url: authorizeUrl(origin, {
        state: sent,
        challenge,
        // No source of the model name yet; the server shows it in the account's device list
        deviceName: android ? 'Android phone' : 'iPhone',
        locale: deps.language(),
      }),
      callbackScheme: CALLBACK_SCHEME,
    }));
  } catch (e) {
    if ((e as { code?: unknown } | undefined)?.code === CANCELLED) return { kind: 'cancelled' };
    console.error('The sign-in sheet failed', nameOf(e));
    return failed('noSignIn');
  }
  const read = readCallback(callback, sent);
  if (read === 'refused') return failed('noSignIn');

  const key = await client.token(read.code, verifier);
  if (key === 'refused') return failed('noSignIn');
  if (key === 'offline') return failed('offline');
  try {
    await deps.plugin.setKey({ key });
  } catch (e) {
    console.error('Could not save the device key', nameOf(e));
    return failed('keyNotSaved');
  }

  const keyed = deps.client(origin, key);
  const status = await keyed.status();
  if ('status' in status) return failed(status.status);
  const { account, updatedAt } = status;
  if (paused?.address === origin && paused.account === account) return { kind: 'resumed' };
  return first(
    { address: origin, account, key, client: keyed, ...(updatedAt !== undefined && { updatedAt }) },
    deps,
  );
}

// Saves the side not kept as a file first; a closed share sheet changes nothing and keeps the key
export const finishChoice = (keep: 'phone' | 'server', deps: ConnectDeps): Promise<ConnectResult> =>
  alone(deps, () => finishOnce(keep, deps));

// Cancel at the choice: the phone stays unconnected and its key is removed
export async function abandonChoice(deps: Pick<ConnectDeps, 'plugin'>): Promise<void> {
  pending = undefined;
  await deps.plugin.deleteKey();
}

// A choose while connected: the account was replaced on another device. The choice is finished
// with the connected server's key
export async function resumeChoice(
  c: Pick<Connection, 'address' | 'account'>,
  deps: Pick<ConnectDeps, 'plugin'>,
): Promise<void> {
  const { key } = await deps.plugin.getKey();
  if (key === undefined) throw new Error('No device key is stored for the connected server');
  pending = { address: c.address, account: c.account, key };
}

async function finishOnce(keep: 'phone' | 'server', deps: ConnectDeps): Promise<ConnectResult> {
  if (pending === undefined) throw new Error('No connect is waiting for a choice');
  const { address, account, key } = pending;
  const s: Session = { address, account, key, client: deps.client(address, key) };
  const got = await s.client.document();
  if ('status' in got && got.status !== 'empty') return failed(got.status);
  // Cleared on another device meanwhile, or by an attempt that failed after it: only the phone has
  // training
  if ('status' in got) return upload(s, deps, false);

  if (keep === 'server') {
    const saved = await exported(() => deps.exportPhone());
    if (saved !== true) return saved;
    return download(s, deps, got);
  }
  const tracks = await serverTracks(s.client, got.doc);
  if ('status' in tracks) return failed(tracks.status);
  const saved = await exported(() => deps.exportServer(got.doc, tracks));
  if (saved !== true) return saved;
  return upload(s, deps, true, tracks);
}

async function exported(save: () => Promise<boolean>): Promise<true | ConnectResult> {
  try {
    return (await save()) ? true : { kind: 'cancelled' };
  } catch (e) {
    console.error('The export before connecting failed', nameOf(e));
    return failed('exportFailed');
  }
}
