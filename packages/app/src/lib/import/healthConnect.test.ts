import { act, renderHook, waitFor } from '@testing-library/react';
import {
  countedRuns,
  logFor,
  logSession,
  pacedReps,
  periodVolume,
  watchWorkout,
} from '@plansays/engine';
import type { RunSession, SessionLog } from '@plansays/engine';
import type { NativeActivity, NativeFoundRun } from '@plansays/capacitor-watch';
import { emptyDocument, makeOperation, newChainState } from '@plansays/training';
import type { FoundRun, Operation, TrainingDocument } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recorded } from '../../test/laps';
import { fixturePlans } from '../../test/plans';
import { ANSWER_LIMIT_MS } from '../health/answerInTime';
import { RUN_SUMMARIES_KEY } from '../runStore';
import { readWriteStorage } from '../storage';
import { createTrainingStore } from '../trainingStore';
import { IMPORT_KEY } from './importState';
import { loadImportFailure } from './importStatus';
import { useRunImport } from './useRunImport';

// The passes on Android, with the real import, store and rules; only the plugin is faked
const plugin = vi.hoisted(() => ({
  status: vi.fn(),
  foundRuns: vi.fn(),
  foundActivities: vi.fn(),
  efforts: vi.fn(),
  notify: vi.fn(),
  birthDate: vi.fn(),
  markHandled: vi.fn(),
  deletedRuns: vi.fn(),
  confirmDeleted: vi.fn(),
  finished: vi.fn(),
  addListener: vi.fn(),
}));
vi.mock('@plansays/capacitor-watch', () => ({ RunImport: plugin }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return { ...actual, Capacitor: { ...actual.Capacitor, getPlatform: () => 'android' } };
});
const files = vi.hoisted(() => new Map<string, string>());
const tracks = vi.hoisted(() => ({
  read: async (id: string) => files.get(id),
  write: async (id: string, data: string) => void files.set(id, data),
  remove: async (id: string) => void files.delete(id),
  list: async () => [...files.keys()],
}));
vi.mock('../storage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../storage')>()),
  trackStore: () => tracks,
}));
const training = vi.hoisted(() => ({ isReplaced: false }));
vi.mock('../health/forget', () => ({ isTrainingReplaced: () => training.isReplaced }));

const plan = fixturePlans.benchmark;
const sessions = plan.weeks
  .flatMap((w) => w.sessions)
  .filter((s): s is RunSession => s.kind === 'run');
const [first, second] = sessions.filter((s) => pacedReps(s, 'km').length > 0) as [
  RunSession,
  RunSession,
];
const repKph = pacedReps(first, 'km').map((r) => r.plannedKph);

// Ids of Health Connect, and the app that wrote the run
const HC1 = '5a4b8b1e-0b8f-3c43-9d6c-0f2f1f2f7a01';
const HC2 = '9d1c5a77-6a0e-3b0e-8a53-6d1f0c9b2e44';
const GARMIN = { bundleId: 'com.garmin.android.apps.connectmobile', name: 'Garmin Connect' };
const SAMSUNG = { bundleId: 'com.sec.android.app.shealth', name: 'Samsung Health' };

const laps = recorded(first, watchWorkout(first, 'outdoor', 'km'));
const distanceM = laps.reduce((sum, s) => sum + s.distanceM, 0);
const seconds = Math.round(laps.reduce((sum, s) => sum + s.durationS, 0));
const endMs = new Date(`${first.date}T12:00:00`).getTime();
const times = (laterS = 0) => ({
  start: new Date(endMs - (seconds - laterS) * 1000).toISOString(),
  end: new Date(endMs + laterS * 1000).toISOString(),
});
const curve = [
  { t: 60, d: 200 },
  { t: 120, d: 400 },
];
const curveWithHr = curve.map((p) => ({ ...p, hr: 150 }));

// As the Android plugin gives one, without laps
const health = (workoutId = HC1, over: Partial<NativeFoundRun> = {}): NativeFoundRun => ({
  workoutId,
  ...times(),
  date: first.date,
  indoor: false,
  distanceM,
  movingS: seconds,
  elapsedS: seconds,
  steps: [],
  track: curve,
  source: GARMIN,
  ...over,
});
// The same run at intervals.icu, which a watch started a few seconds later
const icu = (over: Partial<FoundRun> = {}): FoundRun => ({
  workoutId: 'icu-i7',
  ...times(4),
  indoor: false,
  distanceM: distanceM + 20,
  movingS: seconds,
  elapsedS: seconds,
  steps: [],
  track: curve,
  source: { bundleId: 'icu.intervals.garmin_connect', name: 'Garmin' },
  ...over,
});

let logs: Record<'error' | 'warn', ReturnType<typeof vi.spyOn>>;
let runsChanged: () => void;

beforeEach(() => {
  localStorage.clear();
  files.clear();
  training.isReplaced = false;
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${first.date}T18:00:00`) });
  logs = {
    error: vi.spyOn(console, 'error').mockImplementation(() => undefined),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => undefined),
  };
  plugin.status.mockResolvedValue({ available: true, asked: true, historyAsked: true });
  plugin.foundActivities.mockResolvedValue({ activities: [] });
  plugin.efforts.mockResolvedValue({ efforts: [] });
  plugin.markHandled.mockResolvedValue(undefined);
  plugin.deletedRuns.mockResolvedValue({ workoutIds: [], anchor: 'a0' });
  plugin.confirmDeleted.mockResolvedValue(undefined);
  plugin.finished.mockResolvedValue(undefined);
  plugin.addListener.mockImplementation(async (event: string, listener: () => void) => {
    expect(event).toBe('runsChanged');
    runsChanged = listener;
    return { remove: async () => undefined };
  });
  finds();
});
afterEach(() => {
  // What only the iPhone has
  expect(plugin.notify).not.toHaveBeenCalled();
  expect(plugin.birthDate).not.toHaveBeenCalled();
  // Nothing about a run
  for (const spy of Object.values(logs)) {
    const said = JSON.stringify(spy.mock.calls);
    for (const id of [HC1, HC2, 'private']) expect(said).not.toContain(id);
  }
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

function finds(runs: NativeFoundRun[] = [], late: NativeFoundRun[] = [], failed = 0) {
  plugin.foundRuns.mockResolvedValue({ runs, failed, unreadable: [], late });
}

const withPlan = (current = plan): TrainingDocument => ({
  ...emptyDocument,
  chain: newChainState(current, 'p1'),
  unit: 'km',
});

// The app with a pass that has ended
async function opened(doc = withPlan()) {
  const store = createTrainingStore(doc, {
    storage: readWriteStorage,
    tracks: () => tracks,
    flush: async () => undefined,
    fitnessWritable: true,
    fitnessStored: true,
    held: () => false,
  });
  const sent: Operation[] = [];
  const onPassEnd = vi.fn();
  const { result } = renderHook(() =>
    useRunImport({
      chain: store.doc().chain,
      enabled: true,
      recordOnly: () => false,
      doc: store.doc,
      dispatch: store.dispatch,
      dispatchRuns: (op) => {
        const before = store.doc();
        const saving = store.dispatchRuns(op);
        if (store.doc() !== before) sent.push(op);
        return saving;
      },
      unsavedImport: store.unsavedImport,
      onPassEnd,
    }),
  );
  let passes = 0;
  const passEnds = () => {
    passes++;
    return waitFor(() => expect(plugin.finished).toHaveBeenCalledTimes(passes));
  };
  await passEnds();
  return {
    store,
    // What was sent to complete a run
    details: () => sent.flatMap((op) => (op.op === 'addRunDetails' ? [op.args] : [])),
    result,
    onPassEnd,
    pass: async () => {
      act(() => runsChanged());
      await passEnds();
    },
    fromIntervals: (run: FoundRun) => act(() => result.current.importFound([run], () => true)),
    change: (body: Parameters<typeof makeOperation>[0]) =>
      store.dispatchRuns(
        makeOperation(body, { today: first.date, at: `${first.date}T17:00:00.000Z` }, []) as never,
      ),
    log: (session = first) => {
      const current = store.doc().chain?.current.plan;
      return current && logFor(current, session.id);
    },
    plannedNames: () => Object.fromEntries(store.doc().runs.map((r) => [r.id, r.planned?.nameId])),
    track: (id: string) => JSON.parse(files.get(id) ?? 'null') as unknown,
  };
}
type Opened = Awaited<ReturnType<typeof opened>>;

const handled = () =>
  plugin.markHandled.mock.calls.flatMap(([{ workoutIds }]) => workoutIds as string[]);

describe('a run from Health Connect', () => {
  it('marks its session as done, is on disk and is acknowledged', async () => {
    finds([health()]);
    const app = await opened();
    expect(app.log()).toMatchObject({ status: 'done', where: 'outdoors', runId: HC1 });
    expect(app.track(HC1)).toEqual(curve);
    expect(localStorage.getItem(RUN_SUMMARIES_KEY)).toContain(HC1);
    expect(handled()).toEqual([HC1]);
    expect(app.result.current.importFailedAt).toBeUndefined();
  });

  it('is on the day it had where it was run', async () => {
    // Shortly after midnight on this phone
    finds([health(HC1, { end: new Date(endMs + 13 * 3600_000).toISOString() })]);
    const app = await opened();
    expect(app.store.doc().runs[0]?.date).toBe(first.date);
    expect(app.log()?.runId).toBe(HC1);
  });

  // The app can end between saving and acknowledging
  it('given again counts, links and logs once, and is acknowledged then', async () => {
    finds([health()]);
    plugin.markHandled.mockRejectedValueOnce(new Error('ended'));
    const app = await opened();
    const once = app.store.doc();
    await app.pass();
    expect(app.store.doc()).toEqual(once);
    expect(handled().filter((id) => id === HC1)).toHaveLength(2);
    expect(app.result.current.importFailedAt).toBeUndefined();
  });

  it('given again after it was unlinked stays unlinked', async () => {
    finds([health()]);
    plugin.markHandled.mockRejectedValueOnce(new Error('ended'));
    const app = await opened();
    await app.change({ op: 'unlinkRun', args: { runId: HC1 } });
    await app.pass();
    expect(app.log()).toBeUndefined();
    expect(app.store.doc().runs).toHaveLength(1);
  });

  it('is acknowledged when the import refuses it, so that it is not read for ever', async () => {
    finds([health(HC1, { movingS: -1 }), health(HC2, { end: 'private' })]);
    const app = await opened();
    expect(app.store.doc().runs).toEqual([]);
    expect(handled()).toEqual([HC1, HC2]);
    expect(new Set(logs.warn.mock.calls.flat())).toEqual(
      new Set(['A run or activity was left out']),
    );
    expect(app.result.current.importFailedAt).toBeUndefined();
  });

  it('is not acknowledged when it was not saved', async () => {
    finds([health()]);
    const setItem = vi.spyOn(readWriteStorage, 'setItem').mockReturnValue(false);
    const app = await opened();
    expect(handled()).toEqual([]);
    expect(app.result.current.importFailedAt).toBeDefined();
    setItem.mockRestore();
    await app.pass();
    expect(handled()).toEqual([HC1]);
    expect(app.store.doc().runs).toHaveLength(1);
  });

  it('is not acknowledged while other training takes the place of this one', async () => {
    training.isReplaced = true;
    finds([health()]);
    await opened();
    expect(handled()).toEqual([]);
  });

  it('deleted there is reported again when other training takes the place of this one', async () => {
    finds([health()]);
    const app = await opened();
    plugin.confirmDeleted.mockClear();
    plugin.deletedRuns.mockImplementationOnce(async () => {
      training.isReplaced = true;
      return { workoutIds: [HC1], anchor: 'a1' };
    });
    await app.pass();
    expect(plugin.deletedRuns).toHaveBeenCalledTimes(2);
    expect(plugin.confirmDeleted).not.toHaveBeenCalled();
  });

  it('is followed by the next ones when there were too many for one pass', async () => {
    finds([health()]);
    plugin.markHandled.mockImplementationOnce(async () => {
      finds([health(HC2, { date: second.date, distanceM: second.estimatedDistanceM as number })]);
      runsChanged();
    });
    const app = await opened();
    expect(handled()).toEqual([HC1, HC2]);
    expect(app.log(first)?.runId).toBe(HC1);
    // Once, after the last of them
    expect(app.onPassEnd).toHaveBeenCalledOnce();
  });

  it('deleted there goes here too, and its session stays done', async () => {
    finds([health()]);
    const app = await opened();
    finds();
    plugin.deletedRuns.mockResolvedValue({ workoutIds: [HC1], anchor: 'a1' });
    await app.pass();
    expect(app.store.doc().runs).toEqual([]);
    expect(app.log()).toMatchObject({ status: 'done' });
    expect(app.log()).not.toHaveProperty('runId');
    expect(plugin.confirmDeleted).toHaveBeenLastCalledWith({ anchor: 'a1' });
  });

  it('comes in beside an activity, whose dropped value is logged without its id', async () => {
    const activity: NativeActivity = {
      workoutId: HC2,
      ...times(),
      type: 'cycle',
      durationS: 3600,
      avgHr: 999,
      source: GARMIN,
    };
    finds([health()]);
    plugin.foundActivities.mockResolvedValue({ activities: [activity] });
    const app = await opened();
    expect(app.store.doc().activities).toMatchObject([{ id: HC2, type: 'cycle' }]);
    expect(handled()).toEqual([HC1, HC2]);
    expect(logs.warn).toHaveBeenCalledWith('Part of a run or activity was left out');
  });
});

describe('without a plan', () => {
  const withoutPlan = (doc: TrainingDocument = emptyDocument): TrainingDocument => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { chain, ...rest } = doc;
    return rest;
  };

  it('a run is recorded, on disk and acknowledged', async () => {
    finds([health()]);
    const app = await opened(emptyDocument);
    expect(app.store.doc().runs).toMatchObject([{ id: HC1, date: first.date, hasTrack: true }]);
    expect(app.track(HC1)).toEqual(curve);
    expect(localStorage.getItem(RUN_SUMMARIES_KEY)).toContain(HC1);
    expect(handled()).toEqual([HC1]);
    expect(app.result.current.importFailedAt).toBeUndefined();
  });

  it('a run given again keeps its planned run and its details, and is acknowledged', async () => {
    finds([health(HC1, { steps: laps, track: curveWithHr })]);
    plugin.markHandled.mockRejectedValueOnce(new Error('ended'));
    const before = withoutPlan((await opened()).store.doc());
    expect(before.runs[0]?.planned?.nameId).toBe(first.nameId);
    plugin.finished.mockClear();
    plugin.markHandled.mockClear();
    finds([health()]);
    const app = await opened(before);
    expect(app.store.doc()).toEqual(before);
    expect(app.track(HC1)).toEqual(curveWithHr);
    expect(handled()).toEqual([HC1]);
  });

  it('a run the app refuses is acknowledged, and said without its id', async () => {
    finds([health(HC1, { movingS: -1 }), health(HC2)]);
    const app = await opened(emptyDocument);
    expect(app.store.doc().runs).toMatchObject([{ id: HC2 }]);
    expect(handled()).toEqual([HC1, HC2]);
    expect(logs.warn.mock.calls).toEqual([['A run or activity was left out']]);
  });

  it('a run is not acknowledged before it is saved', async () => {
    finds([health()]);
    const setItem = vi.spyOn(readWriteStorage, 'setItem').mockReturnValue(false);
    const app = await opened(emptyDocument);
    expect(handled()).toEqual([]);
    expect(app.result.current.importFailedAt).toBeDefined();
    // Held by now, but still not on disk
    await app.pass();
    expect(handled()).toEqual([]);
    setItem.mockRestore();
    await app.pass();
    expect(handled()).toEqual([HC1]);
    expect(localStorage.getItem(RUN_SUMMARIES_KEY)).toContain(HC1);
    expect(app.result.current.importFailedAt).toBeUndefined();
  });

  it('a plan made while the runs are read has its session marked', async () => {
    const app = await opened(emptyDocument);
    plugin.foundRuns.mockImplementationOnce(async () => {
      await app.store.replace(withPlan(), new Map());
      return { runs: [health()], failed: 0, unreadable: [], late: [] };
    });
    await app.pass();
    expect(app.log()?.runId).toBe(HC1);
    expect(handled()).toEqual([HC1]);
  });

  it('a plan that ends while the runs are read leaves them recorded', async () => {
    const app = await opened();
    plugin.foundRuns.mockImplementationOnce(async () => {
      await app.store.replace(emptyDocument, new Map());
      return { runs: [health()], failed: 0, unreadable: [], late: [] };
    });
    await app.pass();
    expect(app.store.doc().runs).toMatchObject([{ id: HC1 }]);
    expect(handled()).toEqual([HC1]);
    expect(app.result.current.importFailedAt).toBeUndefined();
  });

  it('data that comes after its run is filled in', async () => {
    finds([health()]);
    const app = await opened(emptyDocument);
    finds([], [health(HC1, { track: curveWithHr, avgHr: 148 })]);
    await app.pass();
    expect(app.track(HC1)).toEqual(curveWithHr);
    expect(app.store.doc().runs[0]?.avgHr).toBe(148);
    expect(handled()).toEqual([HC1, HC1]);
  });

  it('activities come in, and what is deleted there goes here too', async () => {
    const ride: NativeActivity = {
      workoutId: HC2,
      ...times(),
      type: 'cycle',
      durationS: 3600,
      source: GARMIN,
    };
    finds([health()]);
    plugin.foundActivities.mockResolvedValueOnce({ activities: [ride] });
    const app = await opened(emptyDocument);
    expect(app.store.doc().activities).toMatchObject([{ id: HC2 }]);
    expect(handled()).toEqual([HC1, HC2]);
    finds();
    plugin.deletedRuns.mockResolvedValue({ workoutIds: [HC1, HC2], anchor: 'a1' });
    await app.pass();
    expect(app.store.doc()).toMatchObject({ runs: [], activities: [] });
    expect(files.size).toBe(0);
    expect(plugin.confirmDeleted).toHaveBeenLastCalledWith({ anchor: 'a1' });
  });
});

describe('the same run from intervals.icu and Health Connect', () => {
  // Both orders: each brings the run in by its own way
  const fromHealth = (run: NativeFoundRun) => async (app: Opened) => {
    finds([run]);
    await app.pass();
    finds();
  };
  const fromIntervals = (run: FoundRun) => (app: Opened) => app.fromIntervals(run);
  const orders = (a: NativeFoundRun, b: FoundRun) =>
    [
      ['Health Connect first', [fromHealth(a), fromIntervals(b)]],
      ['intervals.icu first', [fromIntervals(b), fromHealth(a)]],
    ] as const;

  it.each(orders(health(), icu()))(
    'without a plan it counts once in the totals, %s',
    async (_, steps) => {
      const app = await opened(emptyDocument);
      for (const step of steps) await step(app);
      const { runs } = app.store.doc();
      expect(runs.map((r) => r.id).sort()).toEqual([HC1, 'icu-i7']);
      expect(periodVolume(countedRuns(runs), 'all', first.date, first.date).runs).toBe(1);
    },
  );

  it.each(orders(health(), icu()))('marks one session, %s', async (order, steps) => {
    const app = await opened();
    for (const step of steps) await step(app);
    const holder = order === 'Health Connect first' ? HC1 : 'icu-i7';
    expect(app.log()?.runId).toBe(holder);
    expect(app.store.doc().chain?.current.plan.log).toHaveLength(1);
    expect(Object.values(app.plannedNames()).filter((name) => name !== undefined)).toHaveLength(1);
  });

  it.each([
    ...orders(health(), icu({ steps: laps })).map((o) => ['icu-i7', ...o] as const),
    ...orders(health(HC1, { steps: laps }), icu()).map((o) => [HC1, ...o] as const),
  ])('the copy with laps that fit holds the session: %s, %s', async (holder, _, steps) => {
    const app = await opened();
    for (const step of steps) await step(app);
    expect(app.log()).toMatchObject({ runId: holder, repKph });
    expect(app.store.doc().chain?.current.plan.log).toHaveLength(1);
    expect(app.plannedNames()).toEqual({
      [HC1]: undefined,
      'icu-i7': undefined,
      [holder]: first.nameId,
    });
    expect(JSON.parse(localStorage.getItem(IMPORT_KEY) ?? '{}')).toMatchObject({
      fromWatch: [{ workoutId: holder }],
    });
  });

  it.each(orders(health(HC1, { steps: laps }), icu({ steps: laps })))(
    'links nothing once the runner unlinked the first, %s',
    async (order, [one, other]) => {
      const app = await opened();
      await one(app);
      const runId = order === 'Health Connect first' ? HC1 : 'icu-i7';
      await app.change({ op: 'unlinkRun', args: { runId } });
      await other(app);
      expect(app.store.doc().chain?.current.plan).toEqual(plan);
      expect(app.store.doc().runs).toHaveLength(2);
      expect(handled()).toEqual([HC1]);
    },
  );

  it.each([
    ['Health Connect', orders(health(), icu({ steps: laps }))[0][1]],
    ['intervals.icu', orders(health(HC1, { steps: laps }), icu())[1][1]],
  ])('leaves a log the runner changed after %s brought it', async (_, [one, other]) => {
    const app = await opened();
    await one(app);
    const entry = { ...app.log(), effort: 5 } as SessionLog;
    await app.change({ op: 'logSession', args: { entry } });
    await other(app);
    expect(app.log()).toEqual(entry);
  });

  it.each(orders(health(HC1, { steps: laps }), icu({ steps: laps })))(
    'leaves a log written by hand its own, %s',
    async (_, steps) => {
      const byHand: SessionLog = {
        sessionId: first.id,
        date: first.date,
        status: 'done',
        where: 'outdoors',
        effort: 4,
      };
      const app = await opened(withPlan(logSession(plan, byHand, first.date)));
      for (const step of steps) await step(app);
      expect(app.log()).toEqual(byHand);
    },
  );
});

describe('the same run from two apps in Health Connect', () => {
  const copy = health(HC2, { ...times(9), distanceM: distanceM - 30, source: SAMSUNG });

  it('marks one session in one pass', async () => {
    finds([health(), copy]);
    const app = await opened();
    expect(app.store.doc().runs).toHaveLength(2);
    expect(app.store.doc().chain?.current.plan.log).toHaveLength(1);
    expect(handled()).toEqual([HC1, HC2]);
  });

  it('marks one session in two passes', async () => {
    finds([health()]);
    const app = await opened();
    finds([copy]);
    await app.pass();
    expect(app.store.doc().chain?.current.plan.log).toHaveLength(1);
    expect(app.log()?.runId).toBe(HC1);
    expect(handled()).toEqual([HC1, HC2]);
  });
});

describe('data that comes after its run', () => {
  const planOf = (app: Opened) => app.store.doc().chain?.current.plan;

  it('puts a curve with a heart rate in place of one without, once, and changes no log', async () => {
    finds([health()]);
    const app = await opened();
    const before = planOf(app);
    finds([], [health(HC1, { track: curveWithHr })]);
    await app.pass();
    expect(app.track(HC1)).toEqual(curveWithHr);
    expect(app.details()).toEqual([
      { runId: HC1, steps: [], track: curveWithHr, distanceM, replacesTrack: true },
    ]);
    expect(planOf(app)).toEqual(before);
    expect(handled()).toEqual([HC1, HC1]);
    // The app can end before the acknowledgement, and be given it again
    await app.pass();
    expect(app.details()).toHaveLength(1);
  });

  it('fills in distance, climb, average heart rate and laps, and leaves the session open', async () => {
    finds([health(HC1, { distanceM: 0, track: [] })]);
    const app = await opened();
    expect(app.log()).toBeUndefined();
    finds([], [health(HC1, { track: [], steps: laps, ascentM: 40, avgHr: 148 })]);
    await app.pass();
    const [run] = app.store.doc().runs;
    expect(run).toMatchObject({ distanceM, ascentM: 40, avgHr: 148, hasTrack: false });
    expect(run?.steps).toHaveLength(laps.length);
    expect(app.log()).toBeUndefined();
  });

  it('brings laps to a run with a curve, which stays', async () => {
    finds([health(HC1, { track: curveWithHr })]);
    const app = await opened();
    const before = planOf(app);
    const other = curveWithHr.map((p) => ({ ...p, hr: 120 }));
    finds([], [health(HC1, { track: other, steps: laps })]);
    await app.pass();
    expect(app.store.doc().runs[0]?.steps).toHaveLength(laps.length);
    expect(app.track(HC1)).toEqual(curveWithHr);
    expect(app.details()[0]).not.toHaveProperty('replacesTrack');
    expect(planOf(app)).toEqual(before);
  });

  it('does not bring back a deleted run, and is acknowledged', async () => {
    finds([], [health(HC1, { track: curveWithHr })]);
    const app = await opened();
    expect(app.store.doc().runs).toEqual([]);
    expect(files.size).toBe(0);
    expect(handled()).toEqual([HC1]);
  });

  it('is not acknowledged when it was not saved, and does not hold back a new run', async () => {
    finds([health()]);
    const app = await opened();
    const next = health(HC2, { date: second.date, start: times().end, end: times(3600).end });
    finds([next], [health(HC1, { track: curveWithHr })]);
    const write = vi.spyOn(tracks, 'write').mockImplementation(async (id, data) => {
      if (data.includes('hr')) throw new Error('full');
      files.set(id, data);
    });
    await app.pass();
    expect(handled()).toEqual([HC1, HC2]);
    expect(app.result.current.importFailedAt).toBeDefined();
    write.mockRestore();
    finds([], [health(HC1, { track: curveWithHr })]);
    await app.pass();
    expect(handled()).toEqual([HC1, HC2, HC1]);
    expect(app.track(HC1)).toEqual(curveWithHr);
    expect(app.result.current.importFailedAt).toBeUndefined();
  });

  it('is acknowledged when it makes no sense', async () => {
    finds([health()]);
    const app = await opened();
    finds([], [health(HC1, { movingS: -1, track: curveWithHr })]);
    await app.pass();
    expect(app.track(HC1)).toEqual(curve);
    expect(handled()).toEqual([HC1, HC1]);
  });
});

describe('without an answer of Health Connect', () => {
  it('reads nothing when it is not connected, and ends the pass', async () => {
    plugin.status.mockResolvedValue({ available: true, asked: false, historyAsked: false });
    const app = await opened();
    expect(plugin.foundRuns).not.toHaveBeenCalled();
    expect(app.onPassEnd).toHaveBeenCalledOnce();
    expect(app.result.current).toMatchObject({ settled: true, importFailedAt: undefined });
  });

  it('ends the pass without a word to the runner when the status is refused', async () => {
    plugin.status.mockRejectedValue(new TypeError('private'));
    const app = await opened();
    expect(app.onPassEnd).toHaveBeenCalledOnce();
    expect(app.result.current).toMatchObject({ settled: true, importFailedAt: undefined });
    expect(logs.warn.mock.calls).toEqual([['Could not ask Health Connect for runs: TypeError']]);
  });

  it('ends the pass when the status never comes, and lets runs from intervals.icu in', async () => {
    const wait = globalThis.setTimeout;
    const limit = vi
      .spyOn(globalThis, 'setTimeout')
      .mockImplementation(((task: () => void, ms?: number) =>
        wait(task, ms === ANSWER_LIMIT_MS ? 0 : ms)) as typeof setTimeout);
    plugin.status.mockReturnValue(new Promise(() => undefined));
    const app = await opened();
    limit.mockRestore();
    expect(app.onPassEnd).toHaveBeenCalledOnce();
    await app.fromIntervals(icu());
    expect(app.log()?.runId).toBe('icu-i7');
  });

  it('names only the kind of an error', async () => {
    plugin.foundRuns.mockRejectedValue(new TypeError('private'));
    const app = await opened();
    expect(logs.error.mock.calls).toEqual([['Run import failed: TypeError']]);
    expect(app.result.current.importFailedAt).toBeDefined();
    expect(app.onPassEnd).toHaveBeenCalledOnce();
  });

  it('names only the kind of an error when it cannot listen for new runs', async () => {
    plugin.addListener.mockRejectedValue(new TypeError('private'));
    await opened();
    await waitFor(() =>
      expect(logs.error.mock.calls).toEqual([['Run import listener failed: TypeError']]),
    );
  });
});

describe('disconnected during a pass', () => {
  const notConnected = { available: true, asked: false, historyAsked: false };
  const failsOnce = async () => {
    plugin.foundRuns.mockRejectedValueOnce(new TypeError('private'));
    const app = await opened();
    expect(app.result.current.importFailedAt).toBeDefined();
    logs.error.mockClear();
    return app;
  };
  const disconnects = () => {
    plugin.status.mockResolvedValue(notConnected);
    throw new TypeError('private');
  };

  it.each([
    ['runs', plugin.foundRuns],
    ['activities', plugin.foundActivities],
    ['deletions', plugin.deletedRuns],
  ])('ends quietly and clears an earlier failure: the %s', async (_, call) => {
    const app = await failsOnce();
    call.mockImplementationOnce(async () => disconnects());
    await app.pass();
    expect(app.result.current.importFailedAt).toBeUndefined();
    expect(loadImportFailure(readWriteStorage)).toBeUndefined();
    expect(logs.error).not.toHaveBeenCalled();
    expect(app.onPassEnd).toHaveBeenCalledTimes(2);
  });

  it('is a failed import all the same when the runs could not be saved', async () => {
    finds([health()]);
    const setItem = vi.spyOn(readWriteStorage, 'setItem').mockImplementation(() => {
      plugin.status.mockResolvedValue(notConnected);
      return false;
    });
    const app = await opened();
    setItem.mockRestore();
    expect(app.result.current.importFailedAt).toBeDefined();
    expect(logs.error.mock.calls).toEqual([['Run import failed: NotSavedError']]);
  });

  it('is a failed import when the state is not known', async () => {
    plugin.foundRuns.mockImplementationOnce(async () => {
      plugin.status.mockRejectedValue(new RangeError('private'));
      throw new TypeError('private');
    });
    const app = await opened();
    expect(app.result.current.importFailedAt).toBeDefined();
    expect(logs.error.mock.calls).toEqual([['Run import failed: TypeError']]);
  });

  it('clears an earlier failure when the next pass finds it', async () => {
    const app = await failsOnce();
    plugin.status.mockResolvedValue(notConnected);
    await app.pass();
    expect(app.result.current.importFailedAt).toBeUndefined();
    expect(loadImportFailure(readWriteStorage)).toBeUndefined();
  });

  it('keeps an earlier failure when the next pass gets no answer', async () => {
    const app = await failsOnce();
    plugin.status.mockRejectedValue(new RangeError('private'));
    await app.pass();
    expect(app.result.current.importFailedAt).toBeDefined();
  });
});
