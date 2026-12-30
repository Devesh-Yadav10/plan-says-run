import { ENGINE_VERSION, logFor } from '@plansays/engine';
import type { IsoDate, RunRecord, TrackPoint } from '@plansays/engine';
import { applyOperation, emptyDocument, fingerprint, makeOperation } from '@plansays/training';
import type { Operation, OperationBody, TrainingDocument } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chainOf } from '../export/collect';
import type { ExportTraining } from '../export/collect';
import exampleJson from '../export/example-export.json';
import type { PlanStorage } from '../planStore';
import type { Saved } from '../trainingStore';
import type { Client, LogPage, SendAnswer } from './client';
import { createSync } from './controller';
import type { SyncDeps } from './controller';
import { enqueue, rebuild } from './queue';
import type { Recordings } from './recordings';
import { SYNC_KEY } from './state';
import type { SyncState } from './types';

// A bug in the queue's pure steps, as opposed to a change the phone's engine refuses
const fault = vi.hoisted(() => ({ onAnswer: false, applyLog: false }));
vi.mock('./queue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./queue')>();
  return {
    ...actual,
    onAnswer(...args: Parameters<typeof actual.onAnswer>) {
      if (fault.onAnswer) throw new TypeError('a bug');
      return actual.onAnswer(...args);
    },
    applyLog(...args: Parameters<typeof actual.applyLog>) {
      if (fault.applyLog) throw new TypeError('a bug');
      return actual.applyLog(...args);
    },
  };
});

const today = '2026-12-16' as IsoDate;
const at = '2026-12-16T09:30:00.000Z';
const later = '2026-12-16T10:00:00.000Z';

const doc: TrainingDocument = {
  ...emptyDocument,
  chain: chainOf((exampleJson as unknown as { training: ExportTraining }).training),
  unit: 'mi',
};

const make = (body: OperationBody): Operation => makeOperation(body, { today, at }, []);
const goalTime = (id: string, goalTimeS: number): Operation =>
  make({
    op: 'setGoalTime',
    args: { goalTimeS },
    entry: { id, note: { kind: 'goalTime', timeS: goalTimeS } },
  });
const badMove = (id: string): Operation =>
  make({
    op: 'moveSession',
    args: { sessionId: 'no-such-session', toDate: '2026-12-20' as IsoDate },
    entry: {
      id,
      note: { kind: 'move', session: 'easy', fromDate: '2026-12-19', toDate: '2026-12-20' },
    },
  });
const track: TrackPoint[] = [{ t: 0, lat: 52.5, lon: 13.4 } as unknown as TrackPoint];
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
const runsOf = (id: string): Operation =>
  make({ op: 'recordRuns', args: { records: [recordOf(id)] } });

const after = (d: TrainingDocument, ...ops: Operation[]): TrainingDocument =>
  ops.reduce((x, op) => applyOperation(x, op).doc, d);

const empty: SyncState = {
  connection: { address: 'https://run.example.com', account: 'a', generation: 'gen-1' },
  confirmed: { version: 3, doc },
  queue: [],
};
const withQueue = (...ops: Operation[]): SyncState =>
  ops.reduce((s, op, i) => enqueue(s, op, doc, `id-${i}`), empty);

const applied = (version: number, docAfter: TrainingDocument): SendAnswer => ({
  status: 'applied',
  generation: 'gen-1',
  version,
  fingerprint: fingerprint(docAfter),
  outcome: { kind: 'none' },
});

const page = (operations: LogPage['operations'], more = false): ReturnType<Client['operations']> =>
  Promise.resolve({ operations, more });

function memoryStorage() {
  const entries = new Map<string, string>();
  const storage: PlanStorage & { failing: boolean } = {
    failing: false,
    getItem: (k) => entries.get(k) ?? null,
    setItem(k, v) {
      if (storage.failing) return false;
      entries.set(k, v);
      return true;
    },
    removeItem: (k) => void entries.delete(k),
  };
  return storage;
}

const stored = (storage: PlanStorage): SyncState | null => {
  const text = storage.getItem(SYNC_KEY);
  return text === null ? null : (JSON.parse(text) as SyncState);
};

const unused = () => Promise.reject(new Error('not expected'));

function setup(initial: SyncState, client: Partial<Client> = {}, inPlace = false) {
  const fullClient: Client = {
    probe: unused,
    status: unused,
    send: unused,
    operations: () => page([]),
    document: unused,
    track: unused,
    upload: unused,
    clear: unused,
    token: unused,
    ...client,
  };
  const saved: Saved = { saved: true, archiveFailed: false, logUnsaved: false };
  let shown = rebuild(initial).doc;
  const replaced: { doc: TrainingDocument; tracks: ReadonlyMap<string, string> }[] = [];
  const store = {
    doc: () => shown,
    forgetTreadmill: vi.fn<SyncDeps['store']['forgetTreadmill']>(),
    failing: false,
    replace(next: TrainingDocument, tracks: ReadonlyMap<string, string>) {
      if (store.failing) return Promise.reject(new Error('disk full'));
      replaced.push({ doc: next, tracks });
      shown = next;
      return Promise.resolve(saved);
    },
    // What App does before calling changed
    apply(op: Operation) {
      shown = applyOperation(shown, op).doc;
    },
  };
  const storage = memoryStorage();
  const keychain = { deleteKey: vi.fn(() => Promise.resolve()) };
  const replaceAll = vi.fn<Exclude<SyncDeps['replaceAll'], 'inPlace'>>(() => Promise.resolve());
  const onError = vi.fn<SyncDeps['onError']>();
  const recorded = new Map<string, Recordings>();
  const recordings = {
    write: vi.fn<SyncDeps['recordings']['write']>(async (id, r) => void recorded.set(id, r)),
    remove: vi.fn<SyncDeps['recordings']['remove']>(async (id) => void recorded.delete(id)),
  };
  // The tracks on the phone, by run id
  const files = new Map<string, string>();
  const tracks = {
    read: vi.fn(async (id: string) => files.get(id)),
    write: vi.fn(async (id: string, data: string) => void files.set(id, data)),
  };
  let ids = 0;
  const sync = createSync(initial, {
    client: fullClient,
    storage,
    store,
    keychain,
    now: () => later,
    newId: () => `new-${ids++}`,
    replaceAll: inPlace ? 'inPlace' : replaceAll,
    onError,
    recordings,
    tracks: () => tracks,
  });
  const change = (op: Operation) => {
    store.apply(op);
    sync.changed(op);
  };
  return {
    sync,
    store,
    replaced,
    storage,
    keychain,
    replaceAll,
    onError,
    change,
    recorded,
    recordings,
    files,
    tracks,
  };
}

const confirmedAt = (version: number) => expect.objectContaining({ version });

const sentIds = (send: { mock: { calls: Parameters<Client['send']>[] } }) =>
  send.mock.calls.map(([e]) => e.id);

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('sync controller', () => {
  afterEach(() => {
    fault.onAnswer = false;
    fault.applyLog = false;
  });

  it('changes made during a send go after it, in order', async () => {
    const g1 = goalTime('e1', 3000);
    const g2 = goalTime('e2', 3100);
    const first = deferred<SendAnswer>();
    const send = vi
      .fn<Client['send']>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(applied(5, after(doc, g1, g2)));
    const { sync, change, storage } = setup(empty, { send });

    change(g1);
    change(g2);
    expect(sentIds(send)).toEqual(['new-0']);
    first.resolve(applied(4, after(doc, g1)));
    await sync.syncNow();

    expect(sentIds(send)).toEqual(['new-0', 'new-1']);
    expect(send.mock.calls[1]?.[0].base).toBe(3);
    expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
    expect(stored(storage)?.confirmed.version).toBe(5);
    expect(stored(storage)?.queue).toEqual([]);
  });

  it('sync on open catches up before sending', async () => {
    const other = goalTime('o1', 2900);
    const mine = goalTime('e1', 3000);
    const calls: string[] = [];
    const operations = vi.fn<Client['operations']>(() => {
      calls.push('operations');
      return page([{ version: 4, id: 'other-1', operation: other }]);
    });
    const send = vi.fn<Client['send']>((entry) => {
      calls.push(`send ${entry.id}`);
      return Promise.resolve(applied(5, after(doc, other, mine)));
    });
    const { sync, replaced } = setup(withQueue(mine), { operations, send });

    await sync.syncNow();

    expect(calls).toEqual(['operations', 'send id-0']);
    expect(operations).toHaveBeenCalledWith('gen-1', confirmedAt(3));
    expect(fingerprint(replaced[0]?.doc ?? doc)).toBe(fingerprint(after(doc, other, mine)));
    expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
  });

  it('keeps the last change the server names, for state from before the app kept it', async () => {
    const operations = vi.fn<Client['operations']>().mockResolvedValue({
      operations: [],
      more: false,
      last: 'op-3',
    });
    const { sync, storage } = setup(empty, { operations });
    await sync.syncNow();
    expect(stored(storage)?.confirmed).toMatchObject({ version: 3, last: 'op-3' });
    await sync.syncNow();
    expect(operations.mock.lastCall?.[1]).toMatchObject({ version: 3, last: 'op-3' });
  });

  it("another device's run arrives and is saved through replace", async () => {
    const operations = vi
      .fn<Client['operations']>()
      .mockReturnValueOnce(page([{ version: 4, id: 'other-1', operation: runsOf('r1') }], true))
      .mockReturnValueOnce(page([{ version: 5, id: 'other-2', operation: runsOf('r2') }]));
    const { sync, replaced } = setup(empty, { operations });

    await sync.syncNow();

    expect(operations.mock.calls).toEqual([
      ['gen-1', confirmedAt(3)],
      ['gen-1', confirmedAt(4)],
    ]);
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.doc.runs.map((r) => r.id).sort()).toEqual(['r1', 'r2']);
    expect(replaced[0]?.tracks).toEqual(
      new Map([
        ['r1', JSON.stringify(track)],
        ['r2', JSON.stringify(track)],
      ]),
    );
    expect(sync.connection()).toEqual(empty.connection);
  });

  describe('the details of a run added on another device', () => {
    const listed = make({
      op: 'recordRuns',
      args: { records: [{ ...recordOf('r1'), track: [] }] },
    });
    const details = (t: number) =>
      make({ op: 'addRunDetails', args: { runId: 'r1', steps: [], track: [{ t, d: t * 3 }] } });
    const known = { ...empty, confirmed: { version: 3, doc: after(doc, listed) } };

    it('arrive with the track of a run this phone already shows, the first ones only', async () => {
      const { sync, replaced } = setup(known, {
        operations: () =>
          page([
            { version: 4, id: 'other-1', operation: details(60) },
            { version: 5, id: 'other-2', operation: details(90) },
          ]),
      });
      await sync.syncNow();
      expect(replaced).toHaveLength(1);
      expect(replaced[0]?.doc.runs).toMatchObject([{ id: 'r1', hasTrack: true }]);
      expect(replaced[0]?.tracks).toEqual(new Map([['r1', '[{"t":60,"d":180}]']]));
    });

    const replacing = (t: number) =>
      make({
        op: 'addRunDetails',
        args: { runId: 'r1', steps: [], track: [{ t, d: t * 3, hr: 140 }], replacesTrack: true },
      });
    const jsonOf = (t: number) => `[{"t":${t},"d":${t * 3},"hr":140}]`;
    const tracked = { ...empty, confirmed: { version: 3, doc: after(doc, listed, details(60)) } };

    it('arrive with a track that replaces the one here, also when nothing else changed', async () => {
      const { sync, replaced } = setup(tracked, {
        operations: () => page([{ version: 4, id: 'other-1', operation: replacing(60) }]),
      });
      await sync.syncNow();
      expect(replaced.map((r) => r.tracks)).toEqual([new Map([['r1', jsonOf(60)]])]);
    });

    it('bring no track when they only fill what the run came without', async () => {
      const filling = make({
        op: 'addRunDetails',
        args: { runId: 'r1', steps: [], track: [{ t: 90, d: 270 }], avgHr: 140 },
      });
      const { sync, replaced } = setup(tracked, {
        operations: () => page([{ version: 4, id: 'other-1', operation: filling }]),
      });
      await sync.syncNow();
      expect(replaced).toHaveLength(1);
      expect(replaced[0]?.doc.runs).toMatchObject([{ avgHr: 140, hasTrack: true }]);
      expect(replaced[0]?.tracks).toEqual(new Map());
    });

    it('leave the track of a waiting change that replaces theirs', async () => {
      const { sync, replaced } = setup(enqueue(tracked, replacing(90), doc, 'mine'), {
        send: () => Promise.resolve({ status: 'offline' }),
        operations: () => page([{ version: 4, id: 'other-1', operation: replacing(60) }]),
      });
      await sync.syncNow();
      expect(replaced[0]?.tracks).toEqual(new Map([['r1', jsonOf(90)]]));
    });

    it('that wait to be sent are shown with their track when it was not written', async () => {
      const waiting = make({
        op: 'addRunDetails',
        args: { ...replacing(90).args, avgHr: 140 },
      } as Parameters<typeof make>[0]);
      const { sync, store, replaced } = setup(enqueue(tracked, waiting, doc, 'mine'), {
        send: () => Promise.resolve({ status: 'offline' }),
      });
      await store.replace(tracked.confirmed.doc, new Map());
      replaced.length = 0;
      await sync.syncNow();
      expect(replaced.map((r) => r.tracks)).toEqual([new Map([['r1', jsonOf(90)]])]);
    });

    it('keep their recording among the tracks while they wait', async () => {
      const { sync, change, recorded, storage } = setup(tracked, {
        send: () => Promise.resolve({ status: 'offline' }),
      });
      change(replacing(90));
      await sync.syncNow();
      expect([...recorded.values()]).toEqual([{ r1: [{ t: 90, d: 270, hr: 140 }] }]);
      expect(stored(storage)?.queue).toMatchObject([
        { operation: { args: { track: [], replacesTrack: true } }, recordings: ['r1'] },
      ]);
    });

    it('of Health Connect wait with their recording among the tracks, not in the backed-up state', async () => {
      const id = '5a4b8b1e-0b8f-3c43-9d6c-0f2f1f2f7a01';
      const { start, end, date, distanceM, movingS, elapsedS } = recordOf(id);
      const hr = [{ t: 60, d: 200, hr: 151 }];
      const found = {
        ...{ workoutId: id, start, end, date, distanceM, movingS, elapsedS },
        ...{ indoor: false, steps: [], track: hr },
        source: { bundleId: 'com.garmin.android.apps.connectmobile', name: 'Garmin Connect' },
      };
      const { sync, change, recorded, storage } = setup(empty, {
        send: () => Promise.resolve({ status: 'offline' }),
      });
      change(
        make({
          op: 'importRuns',
          args: {
            ...{ runs: [found], unreadable: [], sent: {}, recordOnly: false },
            ...{ fromWatch: [], treadmill: [], efforts: [], moveEntryId: 'm1' },
          },
        }),
      );
      const late = [{ t: 60, d: 200, hr: 152 }];
      change(
        make({
          op: 'addRunDetails',
          args: { runId: id, steps: [], track: late, distanceM, replacesTrack: true },
        }),
      );
      await sync.syncNow();
      expect([...recorded.values()]).toEqual([{ [id]: hr }, { [id]: late }]);
      expect(stored(storage)?.queue).toMatchObject([{ recordings: [id] }, { recordings: [id] }]);
      expect(storage.getItem(SYNC_KEY)).not.toMatch(/"hr":15[12]/);
    });

    it('keep their track when a later change lists the run again', async () => {
      const { sync, replaced } = setup(empty, {
        operations: () =>
          page([
            { version: 4, id: 'other-1', operation: listed },
            { version: 5, id: 'other-2', operation: details(60) },
            { version: 6, id: 'other-3', operation: listed },
          ]),
      });
      await sync.syncNow();
      expect(replaced[0]?.tracks).toEqual(new Map([['r1', '[{"t":60,"d":180}]']]));
    });

    it('bring no track for a run that has none', async () => {
      const { sync, replaced } = setup(empty, {
        operations: () => page([{ version: 4, id: 'other-1', operation: listed }]),
      });
      await sync.syncNow();
      expect(replaced.map((r) => [r.doc.runs.length, r.tracks.size])).toEqual([[1, 0]]);
    });

    it('stay with their run when a download replaces everything while they wait', async () => {
      const second = make({
        op: 'recordRuns',
        args: { records: [{ ...recordOf('r2'), track: [] }] },
      });
      const { sync, replaceAll } = setup(enqueue(known, details(60), doc, 'mine'), {
        operations: () => Promise.resolve({ status: 'download' }),
        document: () =>
          Promise.resolve({
            generation: 'gen-1',
            version: 5,
            doc: after(known.confirmed.doc, second),
          }),
      });
      await sync.syncNow();
      expect(replaceAll.mock.calls[0]?.[1]).toEqual(new Map([['r1', [{ t: 60, d: 180 }]]]));
    });
  });

  // The queue is on disk before the track and the summary are, and the app can be killed in between
  describe('a run only the waiting changes have', () => {
    const offline = () => Promise.resolve<SendAnswer>({ status: 'offline' });
    const listed = make({
      op: 'recordRuns',
      args: { records: [{ ...recordOf('r1'), track: [] }] },
    });
    const details = make({
      op: 'addRunDetails',
      args: { runId: 'r1', steps: [], track: [{ t: 60, d: 180 }] },
    });

    it.each([
      ['details', after(doc, listed), details, '[{"t":60,"d":180}]'],
      ['a recorded run', doc, runsOf('r1'), JSON.stringify(track)],
    ])('is shown with its track: %s', async (_, confirmed, waiting, json) => {
      const initial = enqueue(
        { ...empty, confirmed: { version: 3, doc: confirmed } },
        waiting,
        doc,
        'q',
      );
      const { sync, store, replaced } = setup(initial, { send: offline });
      await store.replace(confirmed, new Map());
      replaced.length = 0;
      await sync.syncNow();
      expect(replaced).toHaveLength(1);
      expect(replaced[0]?.doc.runs).toMatchObject([{ id: 'r1', hasTrack: true }]);
      expect(replaced[0]?.tracks).toEqual(new Map([['r1', json]]));
    });

    it('is shown with the track of the server when that has come in too', async () => {
      const { sync, store, replaced } = setup(withQueue(runsOf('r1')), {
        send: offline,
        operations: () =>
          page([
            { version: 4, id: 'other-1', operation: listed },
            { version: 5, id: 'other-2', operation: details },
          ]),
      });
      await store.replace(doc, new Map());
      replaced.length = 0;
      await sync.syncNow();
      expect(replaced[0]?.tracks).toEqual(new Map([['r1', '[{"t":60,"d":180}]']]));
    });
  });

  it('a start time set on another device is shown', async () => {
    const session = doc.chain?.current.plan.weeks
      .flatMap((w) => w.sessions)
      .find((s) => s.date >= today);
    if (session === undefined) throw new Error('no session left');
    const time = make({
      op: 'setStartTime',
      args: { planId: doc.chain?.currentId ?? 'none', plannedId: session.id, time: '18:00' },
    });
    const { sync, replaced } = setup(empty, {
      operations: () => page([{ version: 4, id: 'other-1', operation: time }]),
    });

    await sync.syncNow();

    expect(replaced.map((r) => r.doc.startTimes)).toEqual([{ [session.id]: '18:00' }]);
  });

  it('a run unlinked on another device no longer waits for its treadmill speeds here', async () => {
    const plan = doc.chain?.current.plan;
    const session = plan?.weeks
      .flatMap((w) => w.sessions)
      .find((x) => x.kind === 'run' && logFor(plan, x.id) === undefined);
    if (session === undefined) throw new Error('example has an open run');
    const recorded = after(
      doc,
      make({ op: 'recordRuns', args: { records: [{ ...recordOf('r1'), date: session.date }] } }),
    );
    const { sync, store, replaced } = setup(
      { ...empty, confirmed: { version: 3, doc: recorded } },
      {
        operations: () =>
          page([
            {
              version: 4,
              id: 'other-1',
              operation: make({
                op: 'linkRun',
                args: { runId: 'r1', sessionId: session.id, moveEntryId: 'm1' },
              }),
            },
            {
              version: 5,
              id: 'other-2',
              operation: make({ op: 'unlinkRun', args: { runId: 'r1' } }),
            },
          ]),
      },
    );

    await sync.syncNow();

    expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
    expect(store.forgetTreadmill.mock.calls).toEqual([['r1']]);
    expect(replaced.at(-1)?.doc.chain?.current.plan.log ?? []).toEqual(plan?.log ?? []);
  });

  it('nothing visible changed, nothing is replaced', async () => {
    const { sync, replaced } = setup(withQueue(goalTime('e1', 3000)), {
      send: () => Promise.resolve(applied(4, after(doc, goalTime('e1', 3000)))),
    });

    await sync.syncNow();

    expect(replaced).toEqual([]);
  });

  describe('re-check', () => {
    const o1 = goalTime('o1', 2900);
    const o2 = goalTime('o2', 2800);
    // The server's plan before the held change; its re-check answer carries the plan after it
    const server = after(doc, o1, o2);
    const g1 = goalTime('e1', 3000);
    const g2 = goalTime('e2', 3200);
    const g3 = goalTime('e3', 3300);

    async function held(client: Partial<Client> = {}) {
      const send = vi
        .fn<Client['send']>()
        .mockResolvedValueOnce({ status: 'recheck', version: 5, document: after(server, g1) });
      const operations = vi
        .fn<Client['operations']>()
        .mockReturnValueOnce(page([]))
        .mockReturnValueOnce(
          page([
            { version: 4, id: 'other-1', operation: o1 },
            { version: 5, id: 'other-2', operation: o2 },
          ]),
        )
        .mockReturnValue(page([]));
      const ctx = setup(withQueue(g1, g2, g3), { send, operations, ...client });
      await ctx.sync.syncNow();
      return { ...ctx, send, operations };
    }

    it('a recheck answer stops sending and reports the label and how many wait', async () => {
      const { sync, send } = await held();

      expect(send).toHaveBeenCalledTimes(1);
      expect(sync.status()).toEqual({
        kind: 'recheck',
        change: { note: { kind: 'goalTime', timeS: 3000 } },
        behind: 2,
      });
    });

    it("a recheck answer catches up, so the preview has the server's plan before the change", async () => {
      const { sync, operations } = await held();

      expect(operations.mock.calls).toEqual([
        ['gen-1', confirmedAt(3)],
        ['gen-1', confirmedAt(3)],
      ]);
      const found = sync.recheck();
      expect(found?.entry).toMatchObject({ id: 'id-0', operation: g1 });
      expect(fingerprint(found?.before ?? doc)).toBe(fingerprint(server));
      expect(found?.after).toEqual(after(server, g1));
    });

    it('apply recheck sends again and then the rest', async () => {
      const { sync, send } = await held();
      send
        .mockResolvedValueOnce(applied(6, after(server, g1)))
        .mockResolvedValueOnce(applied(7, after(server, g1, g2)))
        .mockResolvedValueOnce(applied(8, after(server, g1, g2, g3)));

      await sync.applyRecheck();

      expect(sentIds(send)).toEqual(['id-0', 'new-0', 'id-1', 'id-2']);
      expect(send.mock.calls[1]?.[0]).toMatchObject({
        base: 5,
        expect: fingerprint(after(server, g1)),
      });
      expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it('drop recheck rebuilds what is shown and sends the rest', async () => {
      const { sync, send, replaced } = await held();
      send
        .mockResolvedValueOnce(applied(6, after(server, g2)))
        .mockResolvedValueOnce(applied(7, after(server, g2, g3)));

      await sync.dropRecheck();

      expect(fingerprint(replaced.at(-1)?.doc ?? doc)).toBe(fingerprint(after(server, g2, g3)));
      expect(sentIds(send)).toEqual(['id-0', 'id-1', 'id-2']);
      expect(sync.recheck()).toBeUndefined();
      expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it.each(['updateServer', 'updateApp', 'invalid'] as const)(
      'stays while a catch-up is answered with %s, so its answer is not lost',
      async (status) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const { sync, send, operations } = await held();
        operations.mockResolvedValueOnce({ status });
        await sync.syncNow();
        expect(sync.status()).toMatchObject({ kind: 'recheck', behind: 2 });
        expect(sync.recheck()?.entry.id).toBe('id-0');

        // The answer to the recheck asks the server again, and only then shows what is wrong with it
        operations.mockResolvedValueOnce({ status });
        await sync.applyRecheck();
        expect(sync.status().kind).toBe(status === 'invalid' ? 'broken' : status);
        expect(sentIds(send)).toEqual(['id-0']);
        expect(sync.waiting()).toBe(3);

        send.mockResolvedValue({ status: 'offline' });
        await sync.syncNow();
        expect(send.mock.calls.at(-1)?.[0]).toMatchObject({
          id: 'new-0',
          expect: fingerprint(after(server, g1)),
        });
        warn.mockRestore();
      },
    );
  });

  it('a refused change is reported once', async () => {
    const g1 = goalTime('e1', 3000);
    const g2 = goalTime('e2', 3200);
    const send = vi
      .fn<Client['send']>()
      .mockResolvedValueOnce({ status: 'refused', error: { name: 'NoPlanError' } })
      .mockResolvedValueOnce(applied(4, after(doc, g2)));
    const { sync, replaced } = setup(withQueue(g1, g2), { send });

    await sync.syncNow();

    expect(sync.refusals()).toEqual([
      {
        change: { note: { kind: 'goalTime', timeS: 3000 } },
        reason: 'notAllowed',
      },
    ]);
    expect(fingerprint(replaced[0]?.doc ?? doc)).toBe(fingerprint(after(doc, g2)));
    expect(sentIds(send)).toEqual(['id-0', 'id-1']);
    sync.dismissRefusals();
    expect(sync.refusals()).toEqual([]);
  });

  it('a refusal with a problem names it', async () => {
    const { sync } = setup(withQueue(goalTime('e1', 3000)), {
      send: () =>
        Promise.resolve({
          status: 'refused',
          error: { name: 'InvalidRequestError', problem: { code: 'move-race' } },
        }),
    });

    await sync.syncNow();

    expect(sync.refusals()).toEqual([
      { change: { note: { kind: 'goalTime', timeS: 3000 } }, reason: { code: 'move-race' } },
    ]);
  });

  it('401 deletes the key, clears the state and reports disconnected', async () => {
    const send = vi.fn<Client['send']>(() => Promise.resolve({ status: 'unauthorized' }));
    const { sync, storage, keychain, change } = setup(empty, { send });

    change(goalTime('e1', 3000));
    expect(stored(storage)).not.toBeNull();
    await sync.syncNow();

    expect(keychain.deleteKey).toHaveBeenCalledTimes(1);
    expect(stored(storage)).toBeNull();
    expect(sync.status()).toEqual({ kind: 'disconnected', address: 'https://run.example.com' });
    expect(sync.connection()).toBeUndefined();
    change(goalTime('e2', 3100));
    expect(send).toHaveBeenCalledTimes(1);
  });

  describe('a missing key', () => {
    const noKey = { status: 'noKey' } as const;
    const g1 = goalTime('e1', 3000);
    const g2 = goalTime('e2', 3100);
    const marked = (...ops: Operation[]): SyncState => ({ ...withQueue(...ops), noKey: true });
    // Every call a sync makes
    const calls = () => ({
      status: vi.fn<Client['status']>(),
      send: vi.fn<Client['send']>(),
      operations: vi.fn<Client['operations']>(),
      document: vi.fn<Client['document']>(),
      track: vi.fn<Client['track']>(),
    });
    const expectNoCalls = (client: ReturnType<typeof calls>) =>
      expect(Object.values(client).flatMap((f) => f.mock.calls as unknown[])).toEqual([]);

    it('without a key the connection and the waiting changes stay', async () => {
      const send = vi.fn<Client['send']>(() => Promise.resolve(noKey));
      const { sync, storage, keychain } = setup(withQueue(g1, g2), { send });

      await sync.syncNow();

      expect(send).toHaveBeenCalledTimes(1);
      expect(sync.status()).toEqual({ kind: 'noKey' });
      expect(sync.connection()).toEqual(empty.connection);
      expect(sync.waiting()).toBe(2);
      expect(stored(storage)?.noKey).toBe(true);
      expect(stored(storage)?.queue.map((e) => e.id)).toEqual(['id-0', 'id-1']);
      expect(keychain.deleteKey).not.toHaveBeenCalled();
    });

    it('finds the missing key at launch with nothing waiting', async () => {
      const { sync, storage, keychain } = setup(empty, { operations: async () => noKey });
      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'noKey' });
      expect(stored(storage)).toMatchObject({ connection: empty.connection, noKey: true });
      expect(keychain.deleteKey).not.toHaveBeenCalled();
    });

    it('still asks to connect again after a restart, without asking the client', async () => {
      const before = setup(withQueue(g1), { operations: async () => noKey });
      await before.sync.syncNow();
      const held = stored(before.storage);
      if (held === null) throw new Error('nothing stored');

      const client = calls();
      const { sync } = setup(held, client);
      await sync.syncNow();
      await sync.syncNow();

      expect(sync.status()).toEqual({ kind: 'noKey' });
      expect(sync.waiting()).toBe(1);
      expectNoCalls(client);
    });

    it('queues and stores a change while the key is missing', async () => {
      const client = calls();
      const { sync, storage, change } = setup(marked(g1), client);

      change(g2);
      await sync.syncNow();

      expect(stored(storage)?.queue.map((e) => e.id)).toEqual(['id-0', 'new-0']);
      expect(stored(storage)?.noKey).toBe(true);
      expect(sync.status()).toEqual({ kind: 'noKey' });
      expectNoCalls(client);
    });

    it('resume catches up, then sends each waiting change once', async () => {
      const order: string[] = [];
      const { sync, storage } = setup(marked(g1, g2), {
        operations: () => {
          order.push('operations');
          // The first change reached the server before the key was gone
          return page([{ version: 4, id: 'id-0', operation: g1 }]);
        },
        send: (entry) => {
          order.push(`send ${entry.id}`);
          return Promise.resolve(applied(5, after(doc, g1, g2)));
        },
      });

      await sync.resume();

      expect(order).toEqual(['operations', 'send id-1']);
      expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
      expect(stored(storage)).toMatchObject({ queue: [], confirmed: { version: 5 } });
      expect(stored(storage)).not.toHaveProperty('noKey');
    });

    describe('after a restore that left the tracks out', () => {
      const points: TrackPoint[] = [
        { t: 0, d: 0 },
        { t: 60, d: 200 },
      ];
      const json = JSON.stringify(points);
      const confirmed = { version: 3, doc: after(doc, runsOf('r1'), runsOf('r2'), runsOf('r3')) };
      const restored: SyncState = { ...empty, confirmed, noKey: true };
      const lacking: SyncState = { ...empty, confirmed, lacksTracks: true };
      const giving = () => vi.fn<Client['track']>(async () => points);

      it('resume fetches the tracks the phone lacks, and only once', async () => {
        const track = giving();
        const { sync, storage, files } = setup(restored, { track });
        files.set('r2', json);
        await sync.resume();
        expect(track.mock.calls).toEqual([['r1'], ['r3']]);
        expect([...files]).toEqual([
          ['r2', json],
          ['r1', json],
          ['r3', json],
        ]);
        expect(stored(storage)).not.toHaveProperty('lacksTracks');
        files.clear();
        await sync.syncNow();
        expect(track).toHaveBeenCalledTimes(2);
      });

      it('a sync without that sign-in fetches none', async () => {
        const track = giving();
        const { sync } = setup({ ...empty, confirmed }, { track });
        await sync.syncNow();
        expect(track).not.toHaveBeenCalled();
      });

      it.each(['offline', 'updateServer', 'unauthorized', 'noKey'] as const)(
        'the connection stays when a track is answered %s, and the next sync goes on',
        async (status) => {
          const track = giving().mockResolvedValueOnce(points).mockResolvedValueOnce({ status });
          const { sync, storage, files, onError } = setup(restored, { track });
          await sync.resume();
          expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
          expect(stored(storage)?.lacksTracks).toBe(true);
          expect([...files.keys()]).toEqual(['r1']);
          await sync.syncNow();
          expect(track.mock.calls).toEqual([['r1'], ['r2'], ['r2'], ['r3']]);
          expect(stored(storage)).not.toHaveProperty('lacksTracks');
          expect(onError).not.toHaveBeenCalled();
        },
      );

      it('goes on after a restart', async () => {
        const { sync, files, storage } = setup(lacking, { track: giving() });
        await sync.syncNow();
        expect([...files.keys()]).toEqual(['r1', 'r2', 'r3']);
        expect(stored(storage)).not.toHaveProperty('lacksTracks');
      });

      it('a track the server lacks too is not asked for again', async () => {
        const track = giving().mockResolvedValueOnce({ status: 'notFound' });
        const { sync, storage, files } = setup(lacking, { track });
        await sync.syncNow();
        expect([...files.keys()]).toEqual(['r2', 'r3']);
        expect(stored(storage)).not.toHaveProperty('lacksTracks');
      });

      it('an answer that cannot be read keeps back only that track', async () => {
        const track = giving().mockResolvedValueOnce({ status: 'invalid' });
        const { sync, storage, files } = setup(lacking, { track });
        await sync.syncNow();
        expect([...files.keys()]).toEqual(['r2', 'r3']);
        expect(stored(storage)?.lacksTracks).toBe(true);
      });

      it('a file that cannot be read is left alone, and the others still come', async () => {
        const track = giving();
        const { sync, storage, files, tracks, onError } = setup(lacking, { track });
        tracks.read.mockRejectedValueOnce(new Error('disk error'));
        await sync.syncNow();
        expect([...files.keys()]).toEqual(['r2', 'r3']);
        expect(stored(storage)?.lacksTracks).toBe(true);
        expect(onError).not.toHaveBeenCalled();
      });

      it('a track that cannot be saved stops nothing, and is tried again', async () => {
        const track = giving();
        const { sync, storage, files, tracks, onError } = setup(lacking, { track });
        tracks.write.mockRejectedValueOnce(new Error('disk full'));
        await sync.syncNow();
        expect(track).toHaveBeenCalledTimes(1);
        expect(sync.status().kind).toBe('upToDate');
        expect(stored(storage)?.lacksTracks).toBe(true);
        expect(onError).not.toHaveBeenCalled();
        await sync.syncNow();
        expect([...files.keys()]).toEqual(['r1', 'r2', 'r3']);
      });

      it('a change made meanwhile is sent first, and the track it came with stays', async () => {
        const newer = JSON.stringify([...points, { t: 120, d: 400 }]);
        const order: string[] = [];
        const first = deferred<TrackPoint[]>();
        const track = vi.fn<Client['track']>((id) => {
          order.push(`track ${id}`);
          return order.length === 1 ? first.promise : Promise.resolve(points);
        });
        const send: Client['send'] = async (entry) => {
          order.push(`send ${entry.id}`);
          return applied(4, after(confirmed.doc, g1));
        };
        const { sync, change, files } = setup(lacking, { track, send });
        const syncing = sync.syncNow();
        await vi.waitFor(() => expect(order).toEqual(['track r1']));
        change(g1);
        // What the change could have saved
        files.set('r1', newer);
        first.resolve(points);
        await syncing;
        expect(order).toEqual(['track r1', 'send new-0', 'track r2', 'track r3']);
        expect([...files]).toEqual([
          ['r1', newer],
          ['r2', json],
          ['r3', json],
        ]);
      });

      it('fetches nothing until the change waiting for an answer is gone', async () => {
        const track = giving();
        const hold = { kind: 'recheck', id: 'id-0', version: 3, document: after(doc, g1) } as const;
        const waiting: SyncState = { ...withQueue(g1), confirmed, hold, lacksTracks: true };
        const { sync } = setup(waiting, { track });
        await sync.syncNow();
        expect(track).not.toHaveBeenCalled();
        await sync.dropRecheck();
        expect(track).toHaveBeenCalledTimes(3);
      });

      it('saves nothing after a disconnect', async () => {
        const first = deferred<TrackPoint[]>();
        const track = vi.fn<Client['track']>(() => first.promise);
        const { sync, files } = setup(lacking, { track });
        const syncing = sync.syncNow();
        await vi.waitFor(() => expect(track).toHaveBeenCalled());
        await sync.disconnect();
        first.resolve(points);
        await syncing;
        expect(files.size).toBe(0);
      });
    });

    it('a re-check waits through a missing key', async () => {
      const document = after(doc, g1);
      const operations = vi
        .fn<Client['operations']>()
        .mockReturnValueOnce(page([]))
        .mockResolvedValueOnce(noKey)
        .mockReturnValue(page([]));
      const { sync } = setup(withQueue(g1, g2), {
        send: () => Promise.resolve({ status: 'recheck', version: 3, document }),
        operations,
      });

      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'noKey' });
      await sync.resume();

      expect(sync.status()).toMatchObject({ kind: 'recheck', behind: 1 });
      expect(sync.recheck()).toMatchObject({ entry: { id: 'id-0' }, after: document });
    });

    it.each(['applyRecheck', 'dropRecheck'] as const)(
      '%s sends nothing while the key is missing',
      async (answer) => {
        const client = calls();
        const hold = { kind: 'recheck', id: 'id-0', version: 3, document: after(doc, g1) } as const;
        const { sync, storage } = setup({ ...marked(g1, g2), hold }, client);
        await sync[answer]();
        expectNoCalls(client);
        expect(stored(storage)?.noKey).toBe(true);
        expect(sync.waiting()).toBe(answer === 'applyRecheck' ? 2 : 1);
      },
    );

    it('asks no more once the key is found missing, also for what came meanwhile', async () => {
      const client = calls();
      let answer: (a: typeof noKey) => void = () => undefined;
      client.operations.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const { sync, storage, change } = setup(empty, client);
      const first = sync.syncNow();
      change(g1);
      void sync.syncNow();
      answer(noKey);
      await first;
      expect(client.operations).toHaveBeenCalledTimes(1);
      expect(client.send).not.toHaveBeenCalled();
      expect(stored(storage)).toMatchObject({ noKey: true, queue: [{ id: 'new-0' }] });
    });

    const got = { generation: 'gen-1', version: 5, doc: after(doc, runsOf('r1')) };
    it.each<[string, Partial<Client>]>([
      ['the document', { document: async () => noKey }],
      [
        'the date of another training',
        { document: async () => ({ ...got, generation: 'gen-2' }), status: async () => noKey },
      ],
      ['a track', { document: async () => got, track: async () => noKey }],
    ])('a missing key while %s loads replaces nothing', async (_, client) => {
      const { sync, storage, replaced, replaceAll, keychain } = setup(withQueue(g1), {
        operations: async () => ({ status: 'download' }),
        ...client,
      });

      await sync.syncNow();

      expect(sync.status()).toEqual({ kind: 'noKey' });
      expect(replaceAll).not.toHaveBeenCalled();
      expect(replaced).toEqual([]);
      expect(stored(storage)).toMatchObject({ confirmed: { version: 3 }, queue: [{ id: 'id-0' }] });
      expect(keychain.deleteKey).not.toHaveBeenCalled();
    });

    it('a 401 still forgets the connection', async () => {
      const { sync, storage, keychain } = setup(withQueue(g1), {
        operations: async () => ({ status: 'unauthorized' }),
      });
      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'disconnected', address: 'https://run.example.com' });
      expect(stored(storage)).toBeNull();
      expect(keychain.deleteKey).toHaveBeenCalledTimes(1);
    });

    it('a key store that fails is not a missing key', async () => {
      const send = vi
        .fn<Client['send']>()
        .mockRejectedValueOnce(new Error('keystore'))
        .mockResolvedValueOnce(applied(4, after(doc, g1)));
      const { sync, storage, change } = setup(empty, { send });

      change(g1);
      await vi.waitFor(() => expect(sync.status()).toEqual({ kind: 'stopped' }));
      expect(stored(storage)).not.toHaveProperty('noKey');
      expect(sync.connection()).toEqual(empty.connection);

      await sync.syncNow();
      expect(sentIds(send)).toEqual(['new-0', 'new-0']);
      expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it('disconnect works without a key', async () => {
      const { sync, storage, keychain, change } = setup(marked(), calls());
      change(g1);
      expect(stored(storage)).not.toBeNull();
      await sync.disconnect();
      expect(stored(storage)).toBeNull();
      expect(keychain.deleteKey).toHaveBeenCalledTimes(1);
      expect(sync.status()).toEqual({ kind: 'disconnected', address: 'https://run.example.com' });
    });
  });

  it('counts the changes that have not reached the server', async () => {
    const { sync } = setup(withQueue(goalTime('e1', 3000), goalTime('e2', 3100)));
    expect(sync.waiting()).toBe(2);
    await sync.disconnect();
    expect(sync.waiting()).toBe(0);
  });

  it('a retired sync saves nothing, sends nothing and keeps the changes it is told of', async () => {
    const send = vi.fn<Client['send']>();
    const { sync, change, storage, store } = setup(empty, { send });
    const before = store.doc();
    sync.retire();
    const g1 = goalTime('e1', 3000);
    change(g1);
    await sync.syncNow();
    expect(send).not.toHaveBeenCalled();
    expect(storage.getItem(SYNC_KEY)).toBeNull();
    expect(sync.retired()).toEqual([{ op: g1, before, after: store.doc() }]);
  });

  it('disconnect deletes the key and the sync state and keeps what is shown', async () => {
    const { sync, storage, keychain, replaced } = setup(withQueue(goalTime('e1', 3000)));

    await sync.disconnect();

    expect(keychain.deleteKey).toHaveBeenCalledTimes(1);
    expect(stored(storage)).toBeNull();
    expect(replaced).toEqual([]);
    expect(sync.connection()).toBeUndefined();
  });

  it('a failed key delete on disconnect still clears the sync state first', async () => {
    const { sync, storage, keychain, change } = setup(empty, {
      send: () => Promise.resolve({ status: 'offline' }),
    });
    change(goalTime('e1', 3000));
    expect(stored(storage)).not.toBeNull();
    keychain.deleteKey.mockRejectedValueOnce(new Error('keychain'));

    await expect(sync.disconnect()).rejects.toThrow('keychain');

    expect(stored(storage)).toBeNull();
    expect(sync.status()).toEqual({ kind: 'disconnected', address: 'https://run.example.com' });
  });

  it('offline reports waiting with the count', async () => {
    const send = vi.fn<Client['send']>(() => Promise.resolve({ status: 'offline' }));
    const operations = vi
      .fn<Client['operations']>()
      .mockResolvedValueOnce({ status: 'offline' })
      .mockReturnValue(page([]));
    const { sync, storage } = setup(withQueue(goalTime('e1', 3000), goalTime('e2', 3100)), {
      send,
      operations,
    });

    await sync.syncNow();
    expect(send).not.toHaveBeenCalled();
    expect(sync.status()).toEqual({ kind: 'waiting', count: 2, offline: true });

    await sync.syncNow();
    expect(send).toHaveBeenCalledTimes(1);
    expect(sync.status()).toEqual({ kind: 'waiting', count: 2, offline: true });
    expect(stored(storage)).toBeNull();
  });

  describe('a server that is too old', () => {
    const old = { status: 'updateServer' } as const;
    const g1 = goalTime('e1', 3000);
    const serverDoc = after(doc, runsOf('r1'), goalTime('o1', 2900));
    const got = () => Promise.resolve({ generation: 'gen-1', version: 5, doc: serverDoc });
    const download = () => Promise.resolve({ status: 'download' } as const);

    it.each<[string, Partial<Client>]>([
      ['sending', { send: () => Promise.resolve(old) }],
      ['catching up', { operations: () => Promise.resolve(old) }],
      ['downloading', { operations: download, document: () => Promise.resolve(old) }],
      [
        'downloading a track',
        { operations: download, document: got, track: () => Promise.resolve(old) },
      ],
    ])('found while %s asks to update it and keeps the changes', async (_, client) => {
      const { sync, storage, replaceAll } = setup(withQueue(g1), client);
      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'updateServer', count: 1 });
      expect(stored(storage)?.queue.map((e) => e.id)).toEqual(['id-0']);
      expect(replaceAll).not.toHaveBeenCalled();
    });

    it('syncs again once it is updated', async () => {
      const operations = vi
        .fn<Client['operations']>()
        .mockResolvedValueOnce(old)
        .mockReturnValue(page([]));
      const send = vi.fn<Client['send']>(() => Promise.resolve(applied(4, after(doc, g1))));
      const { sync } = setup(withQueue(g1), { operations, send });
      await sync.syncNow();
      expect(send).not.toHaveBeenCalled();
      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it('tries again when the app opens while a change is on its way to it', async () => {
      const first = deferred<SendAnswer>();
      const send = vi
        .fn<Client['send']>()
        .mockReturnValueOnce(first.promise)
        .mockResolvedValue(applied(4, after(doc, g1)));
      const { sync, change } = setup(empty, { send });
      change(g1);
      const opened = sync.syncNow();
      first.resolve(old);
      await opened;
      expect(sentIds(send)).toEqual(['new-0', 'new-0']);
      expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it('out of reach after that reads as offline', async () => {
      const operations = vi
        .fn<Client['operations']>()
        .mockResolvedValueOnce(old)
        .mockResolvedValue({ status: 'offline' });
      const { sync } = setup(withQueue(g1), { operations });
      await sync.syncNow();
      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'waiting', count: 1, offline: true });
    });
  });

  it("a sync state that can't be saved stays in memory and is saved on the next change", async () => {
    const send = vi.fn<Client['send']>(() => Promise.resolve({ status: 'offline' }));
    const { sync, storage, change } = setup(empty, { send });

    storage.failing = true;
    change(goalTime('e1', 3000));
    await sync.syncNow();
    expect(stored(storage)).toBeNull();
    expect(sync.status()).toMatchObject({ kind: 'waiting', count: 1 });

    storage.failing = false;
    change(goalTime('e2', 3100));
    expect(stored(storage)?.queue.map((e) => e.id)).toEqual(['new-0', 'new-1']);
  });

  it('download replaces everything and keeps the queue on top', async () => {
    const g1 = goalTime('e1', 3000);
    const mine = runsOf('r2');
    const serverDoc = after(doc, runsOf('r1'), g1, goalTime('o1', 2900));
    const serverTrack: TrackPoint[] = [{ t: 5 } as unknown as TrackPoint];
    const document = vi.fn<Client['document']>(() =>
      Promise.resolve({ generation: 'gen-1', version: 5, doc: serverDoc }),
    );
    const trackOf = vi.fn<Client['track']>(() => Promise.resolve(serverTrack));
    const { sync, replaceAll } = setup(withQueue(g1, mine), {
      // The server's plan differs from what the phone has after g1, so it downloads
      send: vi.fn<Client['send']>().mockResolvedValueOnce(applied(4, serverDoc)),
      document,
      track: trackOf,
    });

    await sync.syncNow();

    expect(trackOf.mock.calls).toEqual([['r1']]);
    expect(replaceAll).toHaveBeenCalledTimes(1);
    const [shown, tracks, state] = replaceAll.mock.calls[0] ?? [];
    expect(fingerprint(shown ?? doc)).toBe(fingerprint(serverDoc));
    expect(shown?.runs.map((r) => r.id).sort()).toEqual(['r1', 'r2']);
    expect(tracks).toEqual(
      new Map([
        ['r1', serverTrack],
        ['r2', track],
      ]),
    );
    expect(state?.()).toMatchObject({
      connection: empty.connection,
      confirmed: { version: 5, doc: serverDoc },
      queue: [expect.objectContaining({ id: 'id-1', operation: mine })],
    });
  });

  it('an applied answer that needed a catch-up still downloads when the plans differ', async () => {
    const g1 = goalTime('e1', 3000);
    const other = goalTime('o1', 2900);
    const serverDoc = after(doc, other, g1, goalTime('o2', 2700));
    const document = vi.fn<Client['document']>(() =>
      Promise.resolve({ generation: 'gen-1', version: 5, doc: serverDoc }),
    );
    const { sync, replaceAll } = setup(withQueue(g1), {
      send: () => Promise.resolve(applied(5, serverDoc)),
      operations: vi
        .fn<Client['operations']>()
        .mockReturnValueOnce(page([]))
        .mockReturnValueOnce(
          page([
            { version: 4, id: 'other-1', operation: other },
            { version: 5, id: 'id-0', operation: g1 },
          ]),
        ),
      document,
    });

    await sync.syncNow();

    expect(document).toHaveBeenCalledTimes(1);
    expect(replaceAll).toHaveBeenCalledTimes(1);
  });

  it('an applied answer that needed a catch-up is compared at its own version', async () => {
    const g1 = goalTime('e1', 3000);
    const other = goalTime('o1', 2900);
    const later2 = goalTime('o2', 2700);
    const document = vi.fn<Client['document']>();
    const { sync } = setup(withQueue(g1), {
      send: () => Promise.resolve(applied(5, after(doc, other, g1))),
      operations: vi
        .fn<Client['operations']>()
        .mockReturnValueOnce(page([]))
        .mockReturnValueOnce(
          page([
            { version: 4, id: 'other-1', operation: other },
            { version: 5, id: 'id-0', operation: g1 },
            // Another device changed the plan after it
            { version: 6, id: 'other-2', operation: later2 },
          ]),
        ),
      document,
    });

    await sync.syncNow();

    expect(document).not.toHaveBeenCalled();
    expect(sync.status()).toEqual({ kind: 'upToDate', at: later });
  });

  it('a broken hold keeps its reason in the status', async () => {
    const { sync } = setup(withQueue(goalTime('e1', 3000)), {
      send: () => Promise.resolve({ status: 'idReused' }),
    });

    await sync.syncNow();

    expect(sync.status()).toEqual({ kind: 'broken', reason: 'idReused' });
  });

  describe('an answer this version cannot read', () => {
    const g1 = goalTime('e1', 3000);
    // Each way a document or an operation reaches the phone
    const ways = (status: 'updateApp' | 'invalid'): [string, Partial<Client>][] => {
      const failing = () => Promise.resolve({ status });
      const download = () => Promise.resolve({ status: 'download' as const });
      const got = { generation: 'gen-1', version: 4, doc: after(emptyDocument, runsOf('r9')) };
      return [
        ['a recheck', { send: failing }],
        ['a catch-up', { operations: failing }],
        ['a download', { operations: download, document: failing }],
        ['a track', { operations: download, document: () => Promise.resolve(got), track: failing }],
      ];
    };

    beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => undefined));
    afterEach(() => void vi.mocked(console.warn).mockRestore());

    it.each(ways('updateApp'))('waits for an update of the app: %s', async (_, client) => {
      const { sync, storage } = setup(withQueue(g1), client);
      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'updateApp' });
      const held = stored(storage);
      expect(held?.queue).toHaveLength(1);

      // The updated app starts from what is stored, reads the answer and sends the change
      if (held === null) throw new Error('nothing stored');
      const updated = setup(held, { send: () => Promise.resolve(applied(4, after(doc, g1))) });
      await updated.sync.syncNow();
      expect(updated.sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it.each(ways('invalid'))('is broken, and tried again by syncNow: %s', async (_, client) => {
      const { sync, storage } = setup(withQueue(g1), client);
      await sync.syncNow();
      expect(sync.status()).toEqual({ kind: 'broken', reason: 'invalid' });
      const held = stored(storage);

      if (held === null) throw new Error('nothing stored');
      const again = setup(held, { send: () => Promise.resolve(applied(4, after(doc, g1))) });
      await again.sync.syncNow();
      expect(again.sync.status()).toEqual({ kind: 'upToDate', at: later });
    });
  });

  it('a new generation asks which training to keep', async () => {
    const serverDoc = after(emptyDocument, runsOf('r9'));
    const send = vi.fn<Client['send']>(() => Promise.resolve({ status: 'download' }));
    const { sync, replaceAll, change } = setup(withQueue(goalTime('e1', 3000)), {
      send,
      document: () => Promise.resolve({ generation: 'gen-2', version: 1, doc: serverDoc }),
      status: () =>
        Promise.resolve({
          account: 'a',
          generation: 'gen-2',
          version: 1,
          updatedAt: '2026-12-19T08:00:00.000Z',
          minimumClient: '0.1.0',
        }),
    });

    await sync.syncNow();

    const chain = doc.chain;
    if (chain === undefined) throw new Error('example has a plan');
    const { request } = chain.current.plan;
    if (request.kind !== 'race') throw new Error('example is a race plan');
    expect(sync.status()).toEqual({
      kind: 'choose',
      phone: {
        plan: { request: { ...request, race: { ...request.race, goalTimeS: 3000 } }, unit: 'mi' },
        race: request.race.date,
        runs: 0,
        training: true,
      },
      server: { runs: 1, training: true, updatedAt: '2026-12-19T08:00:00.000Z' },
    });
    expect(replaceAll).not.toHaveBeenCalled();
    change(goalTime('e2', 3100));
    await sync.syncNow();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a catch-up operation the phone cannot apply asks to update Plan Says Run', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const send = vi.fn<Client['send']>();
    const { sync, storage } = setup(withQueue(goalTime('e1', 3000)), {
      operations: () => page([{ version: 4, id: 'other-1', operation: badMove('m1') }]),
      send,
    });

    await sync.syncNow();

    expect(sync.status()).toEqual({ kind: 'updateApp' });
    expect(stored(storage)?.hold).toEqual({ kind: 'updateApp' });
    expect(send).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.any(String), expect.any(String));
    warn.mockRestore();
  });

  it('a bug while handling an answer stops syncing and is reported, not an app update', async () => {
    fault.onAnswer = true;
    const { sync, storage, onError } = setup(withQueue(goalTime('e1', 3000)), {
      send: () => Promise.resolve(applied(4, after(doc, goalTime('e1', 3000)))),
    });

    await expect(sync.syncNow()).rejects.toThrow('a bug');

    expect(sync.status()).toEqual({ kind: 'stopped' });
    expect(onError).toHaveBeenCalledWith(new TypeError('a bug'));
    expect(stored(storage)?.hold).toBeUndefined();
  });

  it('a bug while applying the log stops syncing and is reported, not an app update', async () => {
    fault.applyLog = true;
    const { sync, storage, onError } = setup(empty, {
      operations: () => page([{ version: 4, id: 'other-1', operation: goalTime('o1', 2900) }]),
    });

    await expect(sync.syncNow()).rejects.toThrow('a bug');

    expect(sync.status()).toEqual({ kind: 'stopped' });
    expect(onError).toHaveBeenCalledWith(new TypeError('a bug'));
    expect(stored(storage)?.hold).toBeUndefined();
  });

  it('a log out of order is a bug and throws', async () => {
    const { sync, onError } = setup(empty, {
      operations: () => page([{ version: 9, id: 'other-1', operation: goalTime('o1', 2900) }]),
    });

    await expect(sync.syncNow()).rejects.toThrow(/does not follow/);
    expect(sync.status()).toEqual({ kind: 'stopped' });
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('a catch-up cut off partway changes nothing, and the retry saves every track', async () => {
    const operations = vi
      .fn<Client['operations']>()
      .mockReturnValueOnce(page([{ version: 4, id: 'other-1', operation: runsOf('r1') }], true))
      .mockResolvedValueOnce({ status: 'offline' })
      .mockReturnValueOnce(page([{ version: 4, id: 'other-1', operation: runsOf('r1') }], true))
      .mockReturnValueOnce(page([{ version: 5, id: 'other-2', operation: runsOf('r2') }]));
    const { sync, replaced, storage } = setup(empty, { operations });

    await sync.syncNow();
    expect(replaced).toEqual([]);
    expect(stored(storage)).toBeNull();
    expect(sync.status()).toEqual({ kind: 'waiting', count: 0, offline: true });

    await sync.syncNow();
    expect(operations.mock.calls.slice(2)).toEqual([
      ['gen-1', confirmedAt(3)],
      ['gen-1', confirmedAt(4)],
    ]);
    expect(replaced).toHaveLength(1);
    expect([...(replaced[0]?.tracks.keys() ?? [])].sort()).toEqual(['r1', 'r2']);
    expect(stored(storage)?.confirmed.version).toBe(5);
  });

  it('a catch-up stopped by an operation it cannot apply keeps the runs before it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { sync, replaced } = setup(empty, {
      operations: vi
        .fn<Client['operations']>()
        .mockReturnValueOnce(page([{ version: 4, id: 'other-1', operation: runsOf('r1') }], true))
        .mockReturnValueOnce(page([{ version: 5, id: 'other-2', operation: badMove('m1') }])),
    });

    await sync.syncNow();

    expect(sync.status()).toEqual({ kind: 'updateApp' });
    expect([...(replaced[0]?.tracks.keys() ?? [])]).toEqual(['r1']);
    vi.mocked(console.warn).mockRestore();
  });

  it('a change made while the download replaces everything is kept', async () => {
    const g1 = goalTime('e1', 3000);
    const later2 = goalTime('e2', 3100);
    const serverDoc = after(doc, g1, goalTime('o1', 2900));
    const ctx = setup(withQueue(g1), {
      send: vi
        .fn<Client['send']>()
        .mockResolvedValueOnce(applied(4, serverDoc))
        .mockResolvedValue({ status: 'offline' }),
      document: () => Promise.resolve({ generation: 'gen-1', version: 5, doc: serverDoc }),
    });
    let written: SyncState | undefined;
    ctx.replaceAll.mockImplementation(async (_doc, _tracks, state) => {
      ctx.change(later2);
      await Promise.resolve();
      written = state();
    });

    await ctx.sync.syncNow();

    expect(written?.queue.map((e) => e.operation)).toEqual([later2]);
    expect(stored(ctx.storage)?.queue.map((e) => e.id)).toEqual(['new-0']);
    expect(ctx.sync.status()).toMatchObject({ kind: 'waiting', count: 1 });
  });

  it('a failed replacement keeps the confirmed document the phone still holds', async () => {
    const g1 = goalTime('e1', 3000);
    const later2 = goalTime('e2', 3100);
    const serverDoc = after(doc, g1, goalTime('o1', 2900));
    const ctx = setup(withQueue(g1), {
      send: vi.fn<Client['send']>().mockResolvedValueOnce(applied(4, serverDoc)),
      document: () => Promise.resolve({ generation: 'gen-1', version: 5, doc: serverDoc }),
    });
    ctx.replaceAll.mockImplementation(async () => {
      ctx.change(later2);
      await Promise.resolve();
      throw new Error('disk full');
    });

    await expect(ctx.sync.syncNow()).rejects.toThrow('disk full');

    // g1 was applied before the download
    expect(stored(ctx.storage)?.confirmed.version).toBe(4);
    expect(fingerprint(stored(ctx.storage)?.confirmed.doc ?? serverDoc)).toBe(
      fingerprint(after(doc, g1)),
    );
    expect(stored(ctx.storage)?.queue.map((e) => e.operation)).toEqual([later2]);
    expect(stored(ctx.storage)?.hold).toBeUndefined();
    expect(ctx.sync.status()).toEqual({ kind: 'stopped' });
  });

  describe('a download that replaces in place', () => {
    const g1 = goalTime('e1', 3000);
    const mine = runsOf('r2');
    // The server's plan differs from what is shown after g1, so it is downloaded
    const serverDoc = after(doc, runsOf('r1'), g1, goalTime('o1', 2900));
    const document = () =>
      Promise.resolve({ generation: 'gen-1', version: 5, doc: serverDoc } as const);

    it("shows the server's training without its tracks, and sends the rest of the queue", async () => {
      const send = vi
        .fn<Client['send']>()
        .mockResolvedValueOnce(applied(4, serverDoc))
        .mockResolvedValueOnce(applied(6, after(serverDoc, mine)));
      const ctx = setup(withQueue(g1, mine), { send, document }, true);

      await ctx.sync.syncNow();

      expect(send.mock.calls.map(([e]) => e.id)).toEqual(['id-0', 'id-1']);
      expect(ctx.replaced).toHaveLength(1);
      expect(ctx.replaced[0]?.tracks).toEqual(new Map());
      expect(fingerprint(ctx.store.doc())).toBe(fingerprint(serverDoc));
      expect(
        ctx.store
          .doc()
          .runs.map((r) => r.id)
          .sort(),
      ).toEqual(['r1', 'r2']);
      expect(stored(ctx.storage)).toMatchObject({ confirmed: { version: 6 }, queue: [] });
      expect(ctx.sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it('is up to date when nothing else was waiting', async () => {
      const operations = vi
        .fn<Client['operations']>()
        .mockResolvedValueOnce({ status: 'download' });
      const ctx = setup(empty, { operations, document }, true);

      await ctx.sync.syncNow();

      expect(fingerprint(ctx.store.doc())).toBe(fingerprint(serverDoc));
      expect(ctx.sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it('keeps and sends a change made while the document comes in', async () => {
      const unit = make({ op: 'setUnit', args: { unit: 'km' } });
      const send = vi
        .fn<Client['send']>()
        .mockResolvedValueOnce(applied(4, serverDoc))
        .mockResolvedValueOnce(applied(6, after(serverDoc, unit)));
      const ctx = setup(
        withQueue(g1),
        {
          send,
          document() {
            ctx.change(unit);
            return document();
          },
        },
        true,
      );

      await ctx.sync.syncNow();

      expect(send.mock.calls.map(([e]) => e.operation)).toEqual([g1, unit]);
      expect(ctx.store.doc().unit).toBe('km');
      expect(fingerprint(ctx.store.doc())).toBe(fingerprint(after(serverDoc, unit)));
      expect(ctx.sync.waiting()).toBe(0);
    });

    it('keeps and sends a change made while the training is saved', async () => {
      const unit = make({ op: 'setUnit', args: { unit: 'km' } });
      const send = vi
        .fn<Client['send']>()
        .mockResolvedValueOnce(applied(4, serverDoc))
        .mockResolvedValueOnce(applied(6, after(serverDoc, unit)));
      const ctx = setup(withQueue(g1), { send, document }, true);
      const { replace } = ctx.store;
      ctx.store.replace = async (...args) => {
        const saved = await replace(...args);
        if (send.mock.calls.length === 1) ctx.change(unit);
        return saved;
      };

      await ctx.sync.syncNow();

      expect(send.mock.calls.map(([e]) => e.operation)).toEqual([g1, unit]);
      expect(ctx.store.doc().unit).toBe('km');
      expect(ctx.sync.waiting()).toBe(0);
    });

    it('reports a waiting change that no longer fits', async () => {
      const send = vi.fn<Client['send']>().mockResolvedValueOnce(applied(4, serverDoc));
      const ctx = setup(withQueue(g1, badMove('e2')), { send, document }, true);
      await ctx.sync.syncNow();
      expect(ctx.sync.refusals()).toMatchObject([{ reason: 'noLongerFits' }]);
      expect(send).toHaveBeenCalledOnce();
      expect(ctx.sync.waiting()).toBe(0);
    });
  });

  describe('a log with a change made by an older engine', () => {
    const old = (op: Operation): Operation => ({ ...op, engineVersion: '0.7.0' });
    const g1 = goalTime('e1', 3000);
    const mine = runsOf('r2');
    // What the older engine made of the log is not what this one would
    const serverDoc = after(doc, runsOf('r1'), g1, goalTime('o1', 2900));
    const document = () =>
      Promise.resolve({ generation: 'gen-1', version: 6, last: 'other-2', doc: serverDoc });
    const logOf = (first: Operation) =>
      vi
        .fn<Client['operations']>()
        .mockReturnValueOnce(page([{ version: 4, id: 'other-1', operation: first }], true))
        // The answer to the phone's first change was lost
        .mockReturnValueOnce(
          page([
            { version: 5, id: 'id-0', operation: old(g1) },
            { version: 6, id: 'other-2', operation: goalTime('o1', 2900) },
          ]),
        );

    it.each<[string, Operation]>([
      ['the first', old(runsOf('r1'))],
      ['a later', runsOf('r1')],
      // An edit of a log that only the older engine put there
      ['one this version refuses, the first', old(badMove('m1'))],
    ])('downloads instead of replaying it, and sends what waits: %s', async (_, first) => {
      const send = vi.fn<Client['send']>().mockResolvedValue(applied(7, after(serverDoc, mine)));
      const operations = logOf(first);
      const ctx = setup(withQueue(g1, mine), { operations, document, send }, true);

      await ctx.sync.syncNow();

      expect(operations.mock.calls).toEqual([
        ['gen-1', confirmedAt(3)],
        ['gen-1', expect.objectContaining({ version: 4, last: 'other-1' })],
      ]);
      expect(sentIds(send)).toEqual(['id-1']);
      expect(send.mock.calls[0]?.[2]).toMatchObject({ version: 6, last: 'other-2' });
      expect(fingerprint(ctx.store.doc())).toBe(fingerprint(serverDoc));
      expect(ctx.sync.status()).toEqual({ kind: 'upToDate', at: later });
      expect(ctx.sync.refusals()).toEqual([]);
    });

    it.each([
      ['the same', ENGINE_VERSION],
      // As text it would sort before this version
      ['a newer', '0.10.0'],
      ['a much newer', '1.0.0'],
    ])('replays a change made by %s engine', async (_, engineVersion) => {
      const other = { ...runsOf('r1'), engineVersion };
      const fetched = vi.fn(document);
      const operations = () => page([{ version: 4, id: 'other-1', operation: other }]);
      const ctx = setup(empty, { operations, document: fetched });

      await ctx.sync.syncNow();

      expect(fetched).not.toHaveBeenCalled();
      expect(ctx.replaceAll).not.toHaveBeenCalled();
      expect(ctx.store.doc().runs.map((x) => x.id)).toEqual(['r1']);
      expect(stored(ctx.storage)?.confirmed).toMatchObject({ version: 4, last: 'other-1' });
      expect(ctx.sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it.each([true, false])(
      'downloads once and not on the next sync, in place: %s',
      async (inPlace) => {
        const log = [
          { version: 4, id: 'other-1', operation: old(runsOf('r1')) },
          { version: 5, id: 'other-3', operation: old(g1) },
          { version: 6, id: 'other-2', operation: goalTime('o1', 2900) },
        ];
        const operations = vi.fn<Client['operations']>((_, seen) =>
          page(log.filter((e) => e.version > seen.version)),
        );
        const fetched = vi.fn(document);
        const client = { operations, document: fetched, track: () => Promise.resolve(track) };
        const ctx = setup(empty, client, inPlace);
        await ctx.sync.syncNow();
        // Not in place, the app starts again with the state it was given
        const state = ctx.replaceAll.mock.calls[0]?.[2]();
        const next = inPlace ? ctx : setup(state as SyncState, client);

        await next.sync.syncNow();

        expect(operations.mock.calls.map(([, seen]) => seen.version)).toEqual([3, 6]);
        expect(fetched).toHaveBeenCalledTimes(1);
        expect(next.replaceAll).not.toHaveBeenCalled();
        expect(next.sync.status()).toEqual({ kind: 'upToDate', at: later });
      },
    );

    it('keeps what waits when the download restarts the app', async () => {
      const ctx = setup(withQueue(g1, mine), {
        operations: logOf(old(runsOf('r1'))),
        document,
        track: () => Promise.resolve(track),
      });

      await ctx.sync.syncNow();

      const [shown, , state] = ctx.replaceAll.mock.calls[0] ?? [];
      expect(shown?.runs.map((r) => r.id).sort()).toEqual(['r1', 'r2']);
      expect(state?.()).toMatchObject({
        confirmed: { version: 6, doc: serverDoc },
        queue: [{ id: 'id-1' }],
      });
    });

    it.each<[string, Partial<Client>, boolean]>([
      ['the document does not come', { document: async () => ({ status: 'offline' }) }, true],
      ['the training cannot be replaced', { track: async () => track }, false],
    ])('changes nothing when %s', async (_, client, inPlace) => {
      const initial = withQueue(g1, mine);
      const operations = logOf(old(runsOf('r1')));
      const ctx = setup(initial, { operations, document, ...client }, inPlace);
      ctx.replaceAll.mockRejectedValue(new Error('disk full'));
      const { confirmed } = initial;
      const queue = initial.queue.map(({ id }) => ({ id }));

      await ctx.sync.syncNow().catch(() => undefined);

      expect(ctx.sync.waiting()).toBe(2);
      expect(stored(ctx.storage) ?? initial).toMatchObject({ queue, confirmed });
    });

    it.each([true, false])(
      'a run unlinked on another device waits no longer, in place: %s',
      async (inPlace) => {
        const unlink = old(make({ op: 'unlinkRun', args: { runId: 'r1' } }));
        const operations = () => page([{ version: 4, id: 'other-1', operation: unlink }]);
        const ctx = setup(
          empty,
          { operations, document, track: () => Promise.resolve(track) },
          inPlace,
        );
        await ctx.sync.syncNow();
        expect(ctx.store.forgetTreadmill.mock.calls).toEqual([['r1']]);
      },
    );
  });

  it('a change made after an error is saved in the queue, and Try again sends it', async () => {
    const e2 = goalTime('e2', 3100);
    const send = vi
      .fn<Client['send']>()
      .mockResolvedValueOnce({ status: 'refused', error: { name: 'NoPlanError' } })
      .mockResolvedValueOnce(applied(4, after(doc, e2)));
    const ctx = setup(empty, { send });
    ctx.store.failing = true;
    ctx.change(goalTime('e1', 3000));
    await vi.waitFor(() => expect(ctx.sync.status()).toEqual({ kind: 'stopped' }));

    ctx.change(e2);
    expect(stored(ctx.storage)?.queue.map((e) => e.operation)).toEqual([e2]);
    expect(send).toHaveBeenCalledTimes(1);

    ctx.store.failing = false;
    await ctx.sync.syncNow();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1]?.[0].operation).toEqual(e2);
    expect(stored(ctx.storage)?.queue).toEqual([]);
    expect(ctx.sync.status()).toEqual({ kind: 'upToDate', at: later });
  });

  it('an error in a run started by a change stops syncing until Try again, and is reported', async () => {
    const operations = vi.fn<Client['operations']>(() => page([]));
    const ctx = setup(empty, {
      operations,
      send: vi
        .fn<Client['send']>()
        .mockResolvedValueOnce({ status: 'refused', error: { name: 'NoPlanError' } })
        .mockResolvedValueOnce(applied(4, after(doc, goalTime('e2', 3100)))),
    });
    ctx.store.failing = true;

    ctx.change(goalTime('e1', 3000));
    await vi.waitFor(() => expect(ctx.onError).toHaveBeenCalledTimes(1));

    expect(ctx.onError.mock.calls[0]?.[0]).toEqual(new Error('disk full'));
    expect(ctx.sync.status()).toEqual({ kind: 'stopped' });
    // Only for this run of the app: nothing is kept
    expect(stored(ctx.storage)?.hold).toBeUndefined();
    expect(setup(stored(ctx.storage) ?? empty).sync.status()).toEqual({ kind: 'upToDate' });

    // A change meanwhile is queued, not sent
    ctx.change(goalTime('e2', 3100));
    await Promise.resolve();
    expect(operations).toHaveBeenCalledTimes(0);

    ctx.store.failing = false;
    await ctx.sync.syncNow();
    expect(operations).toHaveBeenCalledTimes(1);
    expect(ctx.sync.status()).toEqual({ kind: 'upToDate', at: later });
  });

  describe('the recording of a waiting change', () => {
    const offline = () => Promise.resolve<SendAnswer>({ status: 'offline' });
    const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    afterEach(() => void vi.restoreAllMocks());

    it('is kept apart while the change waits, and goes once it is applied', async () => {
      const answer = deferred<SendAnswer>();
      const ctx = setup(empty, { send: () => answer.promise });
      ctx.change(runsOf('r1'));
      // Saved at once, without the recording
      expect(stored(ctx.storage)?.queue).toMatchObject([{ id: 'new-0', recordings: ['r1'] }]);
      expect(ctx.storage.getItem(SYNC_KEY)).not.toContain('52.5');
      await vi.waitFor(() => expect(ctx.recorded).toEqual(new Map([['new-0', { r1: track }]])));

      answer.resolve(applied(4, after(doc, runsOf('r1'))));
      await ctx.sync.syncNow();
      await vi.waitFor(() => expect(ctx.recorded.size).toBe(0));
      expect(ctx.sync.status()).toEqual({ kind: 'upToDate', at: later });
    });

    it('is written once, and none is for a change without one', async () => {
      const ctx = setup(empty, { send: offline });
      ctx.change(runsOf('r1'));
      ctx.change(goalTime('e1', 3000));
      ctx.change(goalTime('e2', 3100));
      await ctx.sync.syncNow();
      expect(ctx.recordings.write.mock.calls).toEqual([['new-0', { r1: track }]]);
      expect(ctx.recordings.remove).not.toHaveBeenCalled();
    });

    it('that could not be written is tried again, and the change is sent whole', async () => {
      const warn = quiet();
      const send = vi.fn<Client['send']>(offline);
      const ctx = setup(empty, { send });
      ctx.recordings.write.mockRejectedValueOnce(new Error('disk full'));
      ctx.change(runsOf('r1'));
      await vi.waitFor(() =>
        expect(warn.mock.calls).toEqual([
          ['Could not keep the recording of a waiting change', 'recordRuns', 'Error'],
        ]),
      );
      expect(send.mock.calls[0]?.[0].operation).toEqual(runsOf('r1'));

      ctx.change(goalTime('e1', 3000));
      await vi.waitFor(() => expect(ctx.recorded.has('new-0')).toBe(true));
    });

    it('that could not be removed is tried again', async () => {
      const warn = quiet();
      const ctx = setup(withQueue(runsOf('r1')), {
        send: vi
          .fn<Client['send']>()
          .mockResolvedValueOnce(applied(4, after(doc, runsOf('r1'))))
          .mockResolvedValue({ status: 'offline' }),
      });
      ctx.recordings.remove.mockRejectedValueOnce(new Error('io'));
      await ctx.sync.syncNow();
      await vi.waitFor(() =>
        expect(warn.mock.calls).toEqual([
          ['Could not remove the recording of a sent change', 'recordRuns', 'Error'],
        ]),
      );
      ctx.change(goalTime('e1', 3000));
      await vi.waitFor(() => expect(ctx.recordings.remove).toHaveBeenCalledTimes(2));
      expect(ctx.recordings.remove.mock.lastCall).toEqual(['id-0']);
    });

    it('goes when the change is applied while the recording is still being written', async () => {
      const writing = deferred<undefined>();
      const ctx = setup(empty, {
        send: () => Promise.resolve(applied(4, after(doc, runsOf('r1')))),
      });
      ctx.recordings.write.mockReturnValueOnce(writing.promise);
      ctx.change(runsOf('r1'));
      await ctx.sync.syncNow();
      expect(ctx.recordings.remove).not.toHaveBeenCalled();
      writing.resolve(undefined);
      await vi.waitFor(() => expect(ctx.recordings.remove.mock.calls).toEqual([['new-0']]));
    });

    it('goes with a disconnect', async () => {
      const ctx = setup(empty, { send: offline });
      ctx.change(runsOf('r1'));
      await vi.waitFor(() => expect(ctx.recorded.size).toBe(1));
      await ctx.sync.disconnect();
      await vi.waitFor(() => expect(ctx.recorded.size).toBe(0));
    });
  });
});
