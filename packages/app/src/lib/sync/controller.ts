import { ENGINE_VERSION } from '@plansays/engine';
import type { RunRecord, TrackPoint } from '@plansays/engine';
import type { SyncedChange } from '@plansays/text';
import { applyOperation, fingerprint, recordsToStore, trackToStore } from '@plansays/training';
import type { Operation, TrainingDocument } from '@plansays/training';
import type { PlanStorage } from '../planStore';
import { loadTrack } from '../runStore';
import type { TrackStore } from '../trackStore';
import { trackJson, trackedIds } from '../trainingStore';
import type { TrainingStore } from '../trainingStore';
import { isAtLeast } from '../version';
import { errorName } from '../wipe/launch';
import type { Client, SendAnswer, Seen } from './client';
import {
  applyLog,
  changeOf,
  checkOrder,
  enqueue,
  isRefusal,
  nextToSend,
  onAnswer,
  rebuild,
  resolveRecheck,
} from './queue';
import type { RefusedChange, Step } from './queue';
import { recordingsOf } from './recordings';
import type { RecordingStore } from './recordings';
import { clearSyncState, saveSyncState } from './state';
import type { Connection, Hold, QueueEntry, SyncState, Summary } from './types';

export type SyncStatus =
  | { kind: 'upToDate'; at?: string }
  | { kind: 'waiting'; count: number; offline: boolean }
  | { kind: 'recheck'; change: SyncedChange; behind: number }
  | { kind: 'updateServer'; count: number }
  | { kind: 'updateApp' }
  | { kind: 'tooLarge' }
  | { kind: 'broken'; reason: 'idReused' | 'invalid' }
  // An unexpected error on this phone, for this run of the app; Try again (syncNow) clears it
  | { kind: 'stopped' }
  // This phone has no key; the connection and the waiting changes stay
  | { kind: 'noKey' }
  | { kind: 'disconnected'; address: string }
  | { kind: 'choose'; phone: Summary; server: Summary };

export type SyncDeps = {
  client: Client;
  storage: PlanStorage;
  store: Pick<TrainingStore, 'doc' | 'replace' | 'forgetTreadmill'>;
  keychain: { deleteKey(): Promise<void> };
  now: () => string;
  newId: () => string;
  // Replaces the phone's training and the sync state as a whole, then restarts the app; state is
  // read when the commit is made, so a change made meanwhile is in it; undefined after a disconnect.
  // 'inPlace': the store shows the server's training, whose tracks load when they are asked for, and
  // sending goes on
  replaceAll:
    | 'inPlace'
    | ((
        doc: TrainingDocument,
        tracks: ReadonlyMap<string, TrackPoint[]>,
        state: () => SyncState | undefined,
      ) => Promise<void>);
  // An unexpected error in a run; the run has stopped syncing until syncNow
  onError: (e: unknown) => void;
  recordings: RecordingStore;
  tracks: () => Pick<TrackStore, 'read' | 'write'>;
};

// A change made while a sync was retired, with what was shown before and after it
export type Retired = {
  readonly op: Operation;
  readonly before: TrainingDocument;
  readonly after: TrainingDocument;
};

export type Sync = {
  status(): SyncStatus;
  connection(): Connection | undefined;
  // The changes that have not reached the server
  waiting(): number;
  subscribe(listener: () => void): () => void;
  // After the store applied the operation; seen: what was shown after it, when not now
  changed(op: Operation, seen?: TrainingDocument): void;
  // Catches up, then sends until the queue is empty, held, or stopped by an error
  syncNow(): Promise<void>;
  // After the runner signed in to this account again: syncs as before the key was missing, and
  // fetches the tracks this phone lacks
  resume(): Promise<void>;
  // before: the confirmed plan, the server's before the change once caught up; after: the
  // server's plan with the change
  recheck(): { entry: QueueEntry; before: TrainingDocument; after: TrainingDocument } | undefined;
  applyRecheck(): Promise<void>;
  dropRecheck(): Promise<void>;
  // Shown once, then cleared by dismissRefusals
  refusals(): readonly RefusedChange[];
  dismissRefusals(): void;
  disconnect(): Promise<void>;
  // While a choice replaces this sync: it saves nothing and sends nothing, and keeps the changes
  // it is told of for the sync that replaces it
  retire(): void;
  retired(): readonly Retired[] | undefined;
};

export const hasTraining = (doc: TrainingDocument): boolean =>
  doc.chain !== undefined ||
  doc.pastPlans.length > 0 ||
  doc.runs.length > 0 ||
  doc.activities.length > 0;

export function summaryOf(doc: TrainingDocument, updatedAt?: string): Summary {
  const request = doc.chain?.current.plan.request;
  return {
    ...(request !== undefined && { plan: { request, unit: doc.unit ?? 'km' } }),
    ...(request?.kind === 'race' && { race: request.race.date }),
    runs: doc.runs.length,
    training: hasTraining(doc),
    ...(updatedAt !== undefined && { updatedAt }),
  };
}

// The tracks an operation adds, by run; an import's come from its outcome. What a run no longer needs
// adds none
function tracksOf(
  before: TrainingDocument,
  op: Operation,
): readonly Pick<RunRecord, 'id' | 'track'>[] {
  if (op.op === 'recordRuns') return recordsToStore(before, op.args.records);
  if (op.op === 'addRunDetails') {
    const track = trackToStore(before, op.args);
    return track.length === 0 ? [] : [{ id: op.args.runId, track }];
  }
  if (op.op !== 'importRuns') return [];
  const { outcome } = applyOperation(before, op);
  return outcome.kind === 'import' ? outcome.records : [];
}

// The run whose stored track the operation replaces
const replacedBy = (before: TrainingDocument, op: Operation): string | undefined =>
  op.op === 'addRunDetails' && op.args.replacesTrack && trackToStore(before, op.args).length > 0
    ? op.args.runId
    : undefined;

// The tracks the queued changes add to `doc`, and the runs whose track they replace; every change
// applies, as after a rebuild
function queuedTracks(
  doc: TrainingDocument,
  queue: readonly QueueEntry[],
): { tracks: Map<string, readonly TrackPoint[]>; replaced: ReadonlySet<string> } {
  const tracks = new Map<string, readonly TrackPoint[]>();
  const replaced = new Set<string>();
  let before = doc;
  for (const { operation } of queue) {
    const id = replacedBy(before, operation);
    if (id !== undefined) replaced.add(id);
    for (const { id, track } of tracksOf(before, operation)) tracks.set(id, track);
    before = applyOperation(before, operation).doc;
  }
  return { tracks, replaced };
}

// The fingerprint covers the plan only; the rest of what is shown is compared as JSON
const shownBesidePlan = (doc: TrainingDocument): string =>
  JSON.stringify([
    doc.runs,
    doc.activities,
    doc.pastPlans,
    doc.unit,
    doc.hr,
    doc.fitness,
    doc.startTimes,
    doc.strengthApp,
  ]);
const sameShown = (a: TrainingDocument, b: TrainingDocument): boolean =>
  fingerprint(a) === fingerprint(b) && shownBesidePlan(a) === shownBesidePlan(b);

export function createSync(initial: SyncState, deps: SyncDeps): Sync {
  const { client, storage, store } = deps;
  let state: SyncState | undefined = initial;
  const address = initial.connection.address;
  let offline = false;
  let choosing: { phone: Summary; server: Summary } | undefined;
  let refused: RefusedChange[] = [];
  const listeners = new Set<() => void>();
  let running: Promise<void> | undefined;
  let again = false;
  let catchUpWanted = false;
  let retired: { list: Retired[]; shown: TrainingDocument } | undefined;
  let stopped = false;

  const notify = () => {
    for (const listener of listeners) listener();
  };

  // The changes whose recording may be stored, with their kind, and those whose recording is
  const mayBeStored = new Map<string, Operation['op']>();
  for (const { id, operation } of initial.queue) {
    if (recordingsOf(operation) !== undefined) mayBeStored.set(id, operation.op);
  }
  const written = new Set<string>();
  let keeping = false;
  let keepAgain = false;

  // Stores the recordings of the queued changes and removes the others. No change waits for its
  // recording; what fails is tried again at the next commit
  async function keepRecordings(): Promise<void> {
    if (keeping) {
      keepAgain = true;
      return;
    }
    keeping = true;
    do {
      keepAgain = false;
      for (const { id, operation } of state?.queue ?? []) {
        const recordings = written.has(id) ? undefined : recordingsOf(operation);
        if (recordings === undefined) continue;
        mayBeStored.set(id, operation.op);
        try {
          await deps.recordings.write(id, recordings);
          written.add(id);
        } catch (e) {
          console.warn(
            'Could not keep the recording of a waiting change',
            operation.op,
            errorName(e),
          );
        }
      }
      const queued = new Set(state?.queue.map((e) => e.id));
      for (const [id, op] of [...mayBeStored]) {
        if (queued.has(id)) continue;
        written.delete(id);
        try {
          await deps.recordings.remove(id);
          mayBeStored.delete(id);
        } catch (e) {
          console.warn('Could not remove the recording of a sent change', op, errorName(e));
        }
      }
    } while (keepAgain);
    keeping = false;
  }

  // A failed save keeps the state in memory; the next change saves it whole
  function commit(next: SyncState): void {
    if (next === state || retired !== undefined) return;
    state = next;
    if (!saveSyncState(storage, next)) console.warn('Could not save the sync state');
    void keepRecordings();
    notify();
  }

  function setOffline(value: boolean): void {
    if (offline === value) return;
    offline = value;
    notify();
  }

  // A change waiting for a recheck stays: its answer runs the catch-up that found this again
  function holdAll(hold: Exclude<Hold, { kind: 'recheck' }>): void {
    if (state === undefined) return;
    if (state.hold?.kind === 'recheck') catchUpWanted = true;
    else commit({ ...state, hold });
  }

  // why: an error name or the server's answer, never a body
  function holdUpdateApp(why: string): void {
    if (state === undefined) return;
    console.warn('This Plan Says Run cannot apply a change from the server', why);
    holdAll({ kind: 'updateApp' });
  }

  function holdUpdateServer(): void {
    setOffline(false);
    holdAll({ kind: 'updateServer' });
  }

  // Nothing newer would read it, so only another try can end this
  function holdBroken(): void {
    if (state === undefined) return;
    console.warn('An answer of the server cannot be read');
    holdAll({ kind: 'broken', reason: 'invalid' });
  }

  function report(entries: readonly QueueEntry[]): void {
    if (entries.length === 0) return;
    refused = [
      ...refused,
      ...entries.map((e) => ({ change: changeOf(e.operation), reason: 'noLongerFits' as const })),
    ];
    notify();
  }

  // Rebuilds what is shown from the confirmed document and the queue; tracks: those catch-up
  // brought. Runs that had none here also get those of the queue: the app can be killed after the queue
  // is on disk, but before the track is. replaced: the runs whose track catch-up replaces, which can
  // leave the document as it was; a waiting change that replaces it too comes after that
  async function show(
    tracks: ReadonlyMap<string, string> = new Map(),
    replaced: ReadonlySet<string> = new Set(),
  ): Promise<void> {
    if (state === undefined) return;
    const { doc, state: next, dropped } = rebuild(state);
    if (dropped.length > 0) commit(next);
    report(dropped);
    const shown = store.doc();
    if (sameShown(shown, doc) && replaced.size === 0) return;
    const had = trackedIds(shown);
    const tracked = trackedIds(doc);
    const waiting = queuedTracks(next.confirmed.doc, next.queue);
    const queued = [...waiting.tracks].map(([id, track]) => [id, JSON.stringify(track)] as const);
    const known = new Map([
      ...queued,
      ...tracks,
      ...queued.filter(([id]) => waiting.replaced.has(id)),
    ]);
    const isNew = (id: string) => !had.has(id) || replaced.has(id) || waiting.replaced.has(id);
    await store.replace(doc, new Map([...known].filter(([id]) => tracked.has(id) && isNew(id))));
  }

  async function disconnected(): Promise<void> {
    state = undefined;
    choosing = undefined;
    // The state first: a key left behind by a failed delete reconnects nothing without it
    clearSyncState(storage);
    void keepRecordings();
    try {
      await deps.keychain.deleteKey();
    } finally {
      notify();
    }
  }

  function markNoKey(): void {
    if (state === undefined) return;
    setOffline(false);
    commit({ ...state, noKey: true });
  }

  // Pages are applied to `next` and kept whole: an answer that stops catch-up partway changes nothing,
  // so no run arrives without its track. false when sending has to stop; else the plan's fingerprint
  // at version `at`, when the log passed it. An older engine can have made another plan of the
  // same change, so from the first such change on the log is only read, and the document downloaded
  async function catchUp(at?: number): Promise<false | { print?: string }> {
    if (state === undefined) return false;
    let next: SyncState = state;
    let print: string | undefined;
    const logged = new Set<string>();
    const read = new Set<string>();
    const tracks = new Map<string, string>();
    const replaced = new Set<string>();
    const unlinked = new Set<string>();
    let seen: Seen = next.confirmed;
    let replays = true;
    // Changes queued while the pages came in stay queued
    const keep = async (done: boolean): Promise<void> => {
      if (state === undefined) return;
      const queue = state.queue.filter((e) => !logged.has(e.id));
      const synced = done && queue.length === 0;
      if (logged.size > 0 || synced) {
        commit({
          ...state,
          confirmed: next.confirmed,
          queue,
          ...(synced && { syncedAt: deps.now() }),
        });
      }
      for (const id of unlinked) store.forgetTreadmill(id);
      await show(tracks, replaced);
    };
    const holdAfter = async (why: string): Promise<false> => {
      await keep(false);
      holdUpdateApp(why);
      return false;
    };
    for (;;) {
      const page = await client.operations(next.connection.generation, seen);
      if (state === undefined) return false;
      if ('status' in page) {
        switch (page.status) {
          case 'offline':
            setOffline(true);
            return false;
          case 'updateServer':
            holdUpdateServer();
            return false;
          case 'unauthorized':
            await disconnected();
            return false;
          case 'noKey':
            markNoKey();
            return false;
          case 'download':
            setOffline(false);
            return (await download()) ? {} : false;
          case 'diverged':
            setOffline(false);
            await download({ choose: true });
            return false;
          case 'updateApp':
            setOffline(false);
            return holdAfter(page.status);
          case 'invalid':
            setOffline(false);
            await keep(false);
            holdBroken();
            return false;
        }
      }
      setOffline(false);
      if (next.confirmed.last === undefined && page.last !== undefined) {
        next = { ...next, confirmed: { ...next.confirmed, last: page.last } };
      }
      for (const entry of page.operations) {
        replays &&= isAtLeast(entry.operation.engineVersion, ENGINE_VERSION);
        if (!replays) {
          checkOrder(seen.version, entry.version);
          seen = { version: entry.version, last: entry.id };
          read.add(entry.id);
          if (entry.operation.op === 'unlinkRun') unlinked.add(entry.operation.args.runId);
          continue;
        }
        const before = next.confirmed.doc;
        try {
          next = applyLog(next, [entry]);
        } catch (e) {
          // What the phone's engine refuses comes from a newer one; anything else, a log out of
          // order included, is a bug
          if (!isRefusal(e)) throw e;
          return holdAfter(e.name);
        }
        seen = next.confirmed;
        logged.add(entry.id);
        if (entry.operation.op === 'unlinkRun') unlinked.add(entry.operation.args.runId);
        if (entry.version === at) print = fingerprint(next.confirmed.doc);
        for (const [id, json] of trackJson(tracksOf(before, entry.operation))) {
          tracks.set(id, json);
        }
        const id = replacedBy(before, entry.operation);
        if (id !== undefined) replaced.add(id);
      }
      if (!page.more) break;
    }
    if (!replays) {
      const contained = { ids: new Set([...logged, ...read]), unlinked };
      return (await download({ contained })) ? {} : false;
    }
    await keep(true);
    return print === undefined ? {} : { print };
  }

  // Whether sending goes on: not when the download restarts the app or waits for an answer.
  // choose: the server's history is not this phone's, so the runner says which training to keep.
  // contained: what the document is known to hold, the changes by id and the runs unlinked by them
  async function download({
    choose = false,
    contained,
  }: {
    choose?: boolean;
    contained?: { ids: ReadonlySet<string>; unlinked: ReadonlySet<string> };
  } = {}): Promise<boolean> {
    if (state === undefined) return false;
    const answer = await client.document();
    if (state === undefined) return false;
    if ('status' in answer) {
      switch (answer.status) {
        case 'offline':
          setOffline(true);
          return false;
        case 'updateServer':
          holdUpdateServer();
          return false;
        case 'unauthorized':
          await disconnected();
          return false;
        case 'noKey':
          markNoKey();
          return false;
        case 'updateApp':
          setOffline(false);
          holdUpdateApp(answer.status);
          return false;
        case 'invalid':
          setOffline(false);
          holdBroken();
          return false;
        // The account was cleared elsewhere: the phone's side of the question has training
        case 'empty':
          choosing = { phone: summaryOf(store.doc()), server: { runs: 0, training: false } };
          notify();
          return false;
      }
    }
    setOffline(false);
    const { generation, ...got } = answer;
    if (choose || generation !== state.connection.generation) {
      const status = await client.status();
      if (state === undefined) return false;
      if ('status' in status && status.status === 'noKey') {
        markNoKey();
        return false;
      }
      const updatedAt = 'updatedAt' in status ? status.updatedAt : undefined;
      choosing = { phone: summaryOf(store.doc()), server: summaryOf(got.doc, updatedAt) };
      notify();
      return false;
    }
    const isContained = (e: QueueEntry): boolean => contained?.ids.has(e.id) ?? false;
    const forgetUnlinked = () => contained?.unlinked.forEach((id) => store.forgetTreadmill(id));
    if (deps.replaceAll === 'inPlace') {
      const queue = state.queue.filter((e) => !isContained(e));
      commit({
        ...state,
        confirmed: got,
        queue,
        ...(queue.length === 0 && { syncedAt: deps.now() }),
      });
      forgetUnlinked();
      await show();
      return true;
    }
    const tracks = new Map<string, TrackPoint[]>();
    for (const run of got.doc.runs) {
      if (!run.hasTrack) continue;
      const track = await client.track(run.id);
      if (state === undefined) return false;
      if (Array.isArray(track)) tracks.set(run.id, track);
      else if (track.status === 'offline') {
        setOffline(true);
        return false;
      } else if (track.status === 'updateServer') {
        holdUpdateServer();
        return false;
      } else if (track.status === 'unauthorized') {
        await disconnected();
        return false;
      } else if (track.status === 'noKey') {
        markNoKey();
        return false;
      } else if (track.status === 'updateApp') {
        holdUpdateApp(track.status);
        return false;
      } else if (track.status === 'invalid') {
        holdBroken();
        return false;
      }
    }
    const {
      doc,
      state: next,
      dropped,
    } = rebuild({
      ...state,
      confirmed: got,
      queue: state.queue.filter((e) => !isContained(e)),
    });
    report(dropped);
    // The queued changes' runs keep their tracks
    for (const [id, track] of queuedTracks(got.doc, next.queue).tracks) tracks.set(id, [...track]);
    const kept = trackedIds(doc);
    const { confirmed } = state;
    const sent = state.queue.filter(isContained);
    forgetUnlinked();
    // Set first, so a change made while replaceAll runs is queued on the state it writes
    state = next;
    notify();
    try {
      await deps.replaceAll(doc, new Map([...tracks].filter(([id]) => kept.has(id))), () => state);
    } catch (e) {
      // The training store still holds the earlier document, without the changes the download had
      if (state !== undefined) commit({ ...state, confirmed, queue: [...sent, ...state.queue] });
      throw e;
    }
    // A change made after replaceAll's commit is lost on the restart, as with a restore. The
    // restarted app syncs again
    return false;
  }

  async function handle(entry: QueueEntry, answer: SendAnswer): Promise<boolean> {
    if (state === undefined) return false;
    if (answer.status === 'offline') {
      setOffline(true);
      return false;
    }
    setOffline(false);
    let step: Step;
    try {
      step = onAnswer(state, entry, answer, deps.now());
    } catch (e) {
      // The server applied a change the phone's engine refuses: a newer engine
      if (!isRefusal(e)) throw e;
      holdUpdateApp(e.name);
      return false;
    }
    commit(step.state);
    if (step.refused !== undefined) {
      refused = [...refused, step.refused];
      notify();
      await show();
    }
    switch (step.effect) {
      case 'none':
        return true;
      case 'disconnect':
        await disconnected();
        return false;
      case 'noKey':
        markNoKey();
        return false;
      case 'download':
        return download();
      case 'choose':
        return download({ choose: true });
      case 'catchUp': {
        const caught = await catchUp(answer.status === 'applied' ? answer.version : undefined);
        if (caught === false || state === undefined) return false;
        // Either way: the plans differ at the answer's version
        const differ =
          answer.status === 'applied' &&
          caught.print !== undefined &&
          caught.print !== answer.fingerprint;
        return differ ? download() : true;
      }
    }
  }

  // Opening the app or Try again retries what a newer server or app would accept, or a server whose
  // data was repaired
  function release(): void {
    if (state === undefined) return;
    const { hold, ...rest } = state;
    if (['updateServer', 'updateApp', 'broken'].includes(hold?.kind ?? '')) commit(rest);
  }

  // The runs whose track is here or nowhere, since this app started
  const settled = new Set<string>();

  // Fetches the tracks this phone lacks, once nothing waits to be sent. Whatever fails keeps the mark, and
  // the next pass goes on from there; the sync itself goes on as if nothing happened
  async function fetchTracks(): Promise<void> {
    if (!state?.lacksTracks || state.queue.length > 0) return;
    const failed = (what: string, why: string) =>
      console.warn(`Could not ${what} a track this phone lacks`, why);
    let isComplete = true;
    for (const id of trackedIds(state.confirmed.doc)) {
      if (settled.has(id)) continue;
      try {
        if ((await loadTrack(deps.tracks(), id)) !== undefined) {
          settled.add(id);
          continue;
        }
      } catch (e) {
        failed('look for', errorName(e));
        isComplete = false;
        continue;
      }
      let what = 'fetch';
      try {
        const track = await client.track(id);
        // A change made meanwhile goes first, and can have brought a newer track
        if (state === undefined || retired !== undefined || again) return;
        if (Array.isArray(track)) {
          what = 'save';
          await deps.tracks().write(id, JSON.stringify(track));
        } else if (track.status === 'invalid' || track.status === 'updateApp') {
          failed(what, track.status);
          isComplete = false;
          continue;
        } else {
          failed(what, track.status);
          // The server lacks it too, so it is not asked for again
          if (track.status !== 'notFound') return;
        }
      } catch (e) {
        return failed(what, errorName(e));
      }
      settled.add(id);
    }
    if (state === undefined || again || !isComplete) return;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { lacksTracks, ...rest } = state;
    commit(rest);
  }

  async function pass(): Promise<void> {
    // Not even to look for a key: the one stored by now may be another account's
    if (state?.noKey) return;
    if (catchUpWanted) {
      catchUpWanted = false;
      release();
      if (state === undefined || choosing !== undefined || !(await catchUp())) return;
    }
    for (;;) {
      if (state === undefined || choosing !== undefined) return;
      const entry = nextToSend(state);
      if (entry === undefined) return fetchTracks();
      const answer = await client.send(entry, state.connection.generation, state.confirmed);
      if (!(await handle(entry, answer))) return;
    }
  }

  function run(withCatchUp: boolean): Promise<void> {
    if (retired !== undefined || stopped) return Promise.resolve();
    if (withCatchUp) catchUpWanted = true;
    if (running !== undefined) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await pass();
        } while (again);
      } catch (e) {
        stopped = true;
        notify();
        deps.onError(e);
        throw e;
      } finally {
        running = undefined;
      }
    })();
    return running;
  }

  function syncNow(): Promise<void> {
    stopped = false;
    return run(true);
  }

  function status(): SyncStatus {
    if (state === undefined) return { kind: 'disconnected', address };
    if (state.noKey) return { kind: 'noKey' };
    if (choosing !== undefined) return { kind: 'choose', ...choosing };
    if (stopped) return { kind: 'stopped' };
    const { hold, queue } = state;
    switch (hold?.kind) {
      case 'recheck': {
        const at = queue.findIndex((e) => e.id === hold.id);
        const entry = queue[at];
        if (entry === undefined) throw new Error('The change waiting for a recheck is not queued');
        return {
          kind: 'recheck',
          change: changeOf(entry.operation),
          behind: queue.length - at - 1,
        };
      }
      case 'updateServer':
        return { kind: 'updateServer', count: queue.length };
      case 'updateApp':
        return { kind: 'updateApp' };
      case 'tooLarge':
        return { kind: 'tooLarge' };
      case 'broken':
        return { kind: 'broken', reason: hold.reason };
      case undefined:
        if (offline || queue.length > 0) return { kind: 'waiting', count: queue.length, offline };
        return { kind: 'upToDate', ...(state.syncedAt !== undefined && { at: state.syncedAt }) };
    }
  }

  return {
    status,
    connection: () => state?.connection,
    waiting: () => state?.queue.length ?? 0,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    changed(op, seen = store.doc()) {
      if (state === undefined) return;
      if (retired !== undefined) {
        retired.list.push({ op, before: retired.shown, after: seen });
        retired.shown = seen;
        return;
      }
      commit(enqueue(state, op, seen, deps.newId()));
      // An error is reported through onError
      run(false).catch(() => undefined);
    },
    syncNow,
    resume() {
      if (state !== undefined) {
        const { noKey, ...rest } = state;
        if (noKey) commit({ ...rest, lacksTracks: true });
      }
      return syncNow();
    },
    recheck() {
      const hold = state?.hold;
      if (hold?.kind !== 'recheck') return undefined;
      const entry = state?.queue.find((e) => e.id === hold.id);
      return entry && state && { entry, before: state.confirmed.doc, after: hold.document };
    },
    async applyRecheck() {
      if (state === undefined) return;
      commit(resolveRecheck(state, 'apply', deps.newId()));
      await run(false);
    },
    async dropRecheck() {
      if (state === undefined) return;
      commit(resolveRecheck(state, 'drop', deps.newId()));
      await show();
      await run(false);
    },
    refusals: () => refused,
    dismissRefusals() {
      refused = [];
      notify();
    },
    disconnect: disconnected,
    retire() {
      retired ??= { list: [], shown: store.doc() };
    },
    retired: () => retired?.list,
  };
}
