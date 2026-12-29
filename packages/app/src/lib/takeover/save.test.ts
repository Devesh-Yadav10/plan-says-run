import type { TakeoverInput } from '@plansays/engine';
import { applyOperation, doneFor, makeOperation } from '@plansays/training';
import type { Operation, OperationBody, Takeover, TrainingDocument } from '@plansays/training';
import { describe, expect, it, vi } from 'vitest';
import { localToday } from '../dates';
import { createTrainingStore, loadTrainingDocument } from '../trainingStore';
import { RUNS, TODAY, TRACK, docWith, runOn, takeoverOf } from '../../test/takeover';
import { takeoverDraft, takeoverRequest } from './draft';
import { textFor } from '@plansays/text';
import { RUNS_IN_PORTION, broughtText, saveTakeover } from './save';
import type { SaveDeps } from './save';

const NOW = new Date(`${TODAY}T10:00:00`);

// A store of its own; saves is asked for each operation
const storeOf = (
  initial: TrainingDocument = docWith(),
  {
    saves = () => true,
    room = Infinity,
  }: { saves?: (op: Operation) => boolean; room?: number } = {},
) => {
  let doc = initial;
  const ops: Operation[] = [];
  const apply = (op: Operation) => {
    ops.push(op);
    doc = applyOperation(doc, op).doc;
    return { saved: saves(op) };
  };
  const deps: SaveDeps = {
    doc: () => doc,
    dispatch: apply,
    dispatchRuns: async (op) => apply(op),
    operation: (body, now) =>
      makeOperation(body, { today: localToday(now), at: now.toISOString() }, []),
    hasRoomFor: (chars) => chars <= room,
    saveAll: async () => ({ saved: true }),
  };
  return { deps, ops, doc: () => doc, kinds: () => ops.map((op: OperationBody) => op.op) };
};

const inputFor = (takeover: Takeover, doc = docWith()): TakeoverInput => {
  const { plan } = takeover;
  if (!plan) throw new Error('The takeover has no plan');
  const draft = takeoverDraft(plan, 'first');
  return {
    request: takeoverRequest({ ...draft, you: { level: 3, injuryHistory: false } }, plan, 'km'),
    sourceId: plan.sourceId,
    workouts: plan.workouts,
    ...doneFor(doc, takeover),
    easeBack: false,
  };
};

const withPlan = (takeover: Takeover) => ({ input: inputFor(takeover), unit: 'km' as const });

describe('saveTakeover', () => {
  it('stores activities, then runs in portions, then the plan, then birth date', async () => {
    const more = Array.from({ length: 40 }, (_, i) =>
      runOn(`2026-0${1 + Math.floor(i / 20)}-${String((i % 20) + 1).padStart(2, '0')}`),
    );
    const takeover = takeoverOf({}, { runs: [...RUNS, ...more] });
    const store = storeOf();
    const saved = await saveTakeover(takeover, withPlan(takeover), store.deps, NOW);
    expect(saved).toEqual({
      kind: 'saved',
      runs: RUNS.length + 40,
      activities: 1,
      tracksLeftOut: 0,
    });
    const portions = Math.ceil((RUNS.length + 40) / RUNS_IN_PORTION);
    expect(store.kinds()).toEqual([
      'recordActivities',
      ...Array<string>(portions).fill('recordRuns'),
      'takeOver',
      'setHr',
    ]);
    expect(store.doc().chain?.current.plan.takeover?.source).toBe('order-1');
    expect(store.doc().hr).toEqual({ birthDate: '1990-02-03' });
    expect(store.doc().unit).toBe('km');
  });

  it('adds only the runs without a plan, and the unit when none is set', async () => {
    const store = storeOf();
    await saveTakeover(takeoverOf(null, { unit: 'mi' }), undefined, store.deps, NOW);
    expect(store.doc().chain).toBeUndefined();
    expect(store.doc().runs).toHaveLength(RUNS.length);
    expect(store.doc().unit).toBe('mi');
  });

  it('keeps the unit and the heart-rate settings that are set', async () => {
    const hr = { birthDate: '1985-01-01', maxHr: 190 };
    const store = storeOf(docWith({ unit: 'mi', hr }));
    await saveTakeover(takeoverOf(null), undefined, store.deps, NOW);
    expect(store.doc()).toMatchObject({ unit: 'mi', hr });
    expect(store.kinds()).not.toContain('setHr');
  });

  it('stores nothing when the plan is refused', async () => {
    const takeover = takeoverOf();
    const { input, unit } = withPlan(takeover);
    const race = { ...input.request.race, date: '2026-12-01' };
    const store = storeOf();
    await expect(
      saveTakeover(
        takeover,
        { input: { ...input, request: { ...input.request, race } }, unit },
        store.deps,
        NOW,
      ),
    ).rejects.toThrow();
    expect(store.ops).toEqual([]);
  });

  it('stops at a portion that could not be saved, and finishes without doubles when it is started again', async () => {
    const takeover = takeoverOf();
    let isFull = true;
    const store = storeOf(docWith(), { saves: (op) => op.op !== 'recordRuns' || !isFull });
    expect(await saveTakeover(takeover, withPlan(takeover), store.deps, NOW)).toEqual({
      kind: 'failed',
    });
    expect(store.kinds()).not.toContain('takeOver');
    isFull = false;
    const again = await saveTakeover(takeover, withPlan(takeover), store.deps, NOW);
    expect(again.kind).toBe('saved');
    expect(store.doc().runs).toHaveLength(RUNS.length);
    expect(store.doc().activities).toHaveLength(1);
    expect(store.doc().chain).toBeDefined();
  });

  it('counts only what is new when the same file comes again', async () => {
    const takeover = takeoverOf();
    const store = storeOf();
    await saveTakeover(takeover, withPlan(takeover), store.deps, NOW);
    const { chain } = store.doc();
    const again = await saveTakeover(takeover, withPlan(takeover), store.deps, NOW);
    expect(again).toMatchObject({ kind: 'saved', runs: 0, activities: 0 });
    expect(store.doc().chain).toEqual(chain);
  });

  it('leaves tracks out from the oldest run on when there is little room, those of the plan last', async () => {
    const track = Array.from({ length: 2000 }, (_, i) => ({ t: i, d: i * 3, hr: 140 }));
    const old = ['2026-01-05', '2026-02-05', '2026-03-05'].map((d) => runOn(d, { track }));
    const runs = [...old, ...RUNS.map((r, i) => (i === 0 ? { ...r, track } : r))];
    const takeover = takeoverOf({}, { runs });
    const size = JSON.stringify(track).length;
    const all = storeOf();
    await saveTakeover(takeover, withPlan(takeover), all.deps, NOW);
    expect(all.doc().runs.filter((r) => r.hasTrack)).toHaveLength(4);

    const probes = vi.fn<(chars: number) => boolean>(() => false);
    await saveTakeover(
      takeover,
      withPlan(takeover),
      { ...storeOf().deps, hasRoomFor: probes },
      NOW,
    );
    const bare = Math.min(...probes.mock.calls.map(([chars]) => chars));
    const store = storeOf(docWith(), { room: bare + 2.5 * size });
    const saved = await saveTakeover(takeover, withPlan(takeover), store.deps, NOW);
    expect(saved).toMatchObject({ kind: 'saved', runs: runs.length, tracksLeftOut: 2 });
    const tracked = store.doc().runs.filter((r) => r.hasTrack);
    expect(tracked.map((r) => r.date).sort()).toEqual(['2026-03-05', '2026-11-23']);
  });

  it('stores nothing without room for the runs themselves', async () => {
    const store = storeOf(docWith(), { room: 1000 });
    const takeover = takeoverOf();
    expect(await saveTakeover(takeover, withPlan(takeover), store.deps, NOW)).toEqual({
      kind: 'noRoom',
    });
    expect(store.ops).toEqual([]);
  });

  it('starts a new portion when the tracks of one are large', async () => {
    const track = Array.from({ length: 12_000 }, (_, i) => ({ t: i, d: i * 3, hr: 140 }));
    const runs = RUNS.slice(0, 8).map((r) => ({ ...r, track }));
    const store = storeOf();
    await saveTakeover(takeoverOf(null, { runs }), undefined, store.deps, NOW);
    expect(store.kinds().filter((k) => k === 'recordRuns').length).toBeGreaterThan(1);
  });

  it('says how far it is', async () => {
    const onProgress = vi.fn();
    await saveTakeover(takeoverOf(null), undefined, storeOf().deps, NOW, onProgress);
    expect(onProgress).toHaveBeenLastCalledWith(RUNS.length, RUNS.length);
  });

  it('brings a track for a run that is here without one', async () => {
    const [run] = RUNS;
    if (!run) throw new Error('No run');
    const store = storeOf();
    await saveTakeover(takeoverOf(null, { runs: [run] }), undefined, store.deps, NOW);
    const withTrack = takeoverOf(null, { runs: [{ ...run, track: TRACK }] });
    expect(await saveTakeover(withTrack, undefined, store.deps, NOW)).toMatchObject({ runs: 0 });
    expect(store.doc().runs[0]?.hasTrack).toBe(true);
  });
});

describe('saveTakeover on a disk that is full', () => {
  // The app's own store: it shows a change before it is written
  const onDisk = () => {
    const kept = new Map<string, string>();
    const disk = { isFull: true };
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => {
        kept.set(key, value);
        return true;
      },
      removeItem: (key: string) => void kept.delete(key),
    };
    const { doc } = loadTrainingDocument(storage, TODAY);
    const store = createTrainingStore(doc, {
      storage,
      tracks: () => ({
        read: async () => undefined,
        write: async () => {
          if (disk.isFull) throw new Error('No space');
        },
        remove: async () => undefined,
        list: async () => [],
      }),
      flush: async () => undefined,
      fitnessWritable: true,
      fitnessStored: true,
      held: () => false,
    });
    const deps: SaveDeps = {
      doc: store.doc,
      dispatch: store.dispatch,
      dispatchRuns: store.dispatchRuns,
      saveAll: store.saveAll,
      operation: (body, now) =>
        makeOperation(body, { today: localToday(now), at: now.toISOString() }, []),
      hasRoomFor: () => true,
    };
    const count = () => JSON.parse(kept.get('plansays.runSummaries') ?? '[]').length as number;
    return { kept, disk, deps, count };
  };
  const takeover: Takeover = { ...takeoverOf(), runs: RUNS.map((r) => ({ ...r, track: TRACK })) };

  it('never says that runs are in while they are not, and stores them once there is space', async () => {
    const { disk, deps, count } = onDisk();
    expect(await saveTakeover(takeover, undefined, deps, NOW)).toEqual({ kind: 'failed' });
    expect(await saveTakeover(takeover, undefined, deps, NOW)).toEqual({ kind: 'failed' });
    expect(count()).toBe(0);
    disk.isFull = false;
    expect(await saveTakeover(takeover, undefined, deps, NOW)).toMatchObject({ kind: 'saved' });
    expect(count()).toBe(RUNS.length);
  });

  it('stores the plan too on the try after it', async () => {
    const { disk, deps, count, kept } = onDisk();
    const plan = withPlan(takeover);
    expect(await saveTakeover(takeover, plan, deps, NOW)).toEqual({ kind: 'failed' });
    disk.isFull = false;
    expect(await saveTakeover(takeover, plan, deps, NOW)).toMatchObject({ kind: 'saved' });
    expect(count()).toBe(RUNS.length);
    expect(JSON.parse(kept.get('plansays.plan') ?? '{}').plan.takeover.source).toBe('order-1');
  });

  it('counts what came in since the first try', async () => {
    const { disk, deps } = onDisk();
    const first = deps.doc();
    await saveTakeover(takeover, undefined, deps, NOW);
    disk.isFull = false;
    const since = { ...deps, since: first };
    expect(await saveTakeover(takeover, undefined, since, NOW)).toMatchObject({
      runs: RUNS.length,
      activities: 1,
    });
  });
});

describe('broughtText', () => {
  const said = (runs: number, activities: number, tracksLeftOut = 0) =>
    broughtText({ kind: 'saved', runs, activities, tracksLeftOut }, textFor('en'));

  it('says what came in, and what there was no room for', () => {
    expect(said(12, 3)).toBe('12 runs and 3 other activities came in from Runna.');
    expect(said(0, 0)).toBe('Everything in the Runna file was here already.');
    expect(said(12, 0, 4)).toBe(
      "12 runs came in from Runna. There wasn't enough space for the pace and heart rate curves of 4 older runs.",
    );
  });
});
