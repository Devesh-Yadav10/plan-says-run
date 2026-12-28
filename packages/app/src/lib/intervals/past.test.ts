import type { RunRecord, RunSummary } from '@plansays/engine';
import { emptyDocument, makeOperation } from '@plansays/training';
import type { Outcome, TrainingDocument } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { foundActivity, garminStub } from '../../test/foundActivity';
import { fixturePlans } from '../../test/plans';
import { addDays } from '../dates';
import { createTrainingStore } from '../trainingStore';
import type { TrainingStore } from '../trainingStore';
import { IntervalsError } from './client';
import type { Access, FoundActivity, IntervalsFailure } from './client';
import { PAST_KEY, createPastRuns, forgetReplacedPast, noDetailsOf, noteNoDetails } from './past';
import { createPause } from './pause';
import { RUNS_KEY, createRunsCheck, forgetReplaced } from './runs';

const SINCE = '2026-12-01';
const BEFORE = '2026-11-30';
const OF = { runsSince: SINCE, id: 'i7' };
const MINUTE = 60_000;

const run = (id: string, date: string, over: Partial<FoundActivity> = {}): FoundActivity =>
  foundActivity(id, date, { movingS: 1700, ...over });
// One a day, newest first
const daily = (count: number, last = BEFORE): FoundActivity[] =>
  Array.from({ length: count }, (_, i) => run(`d${i}`, addDays(last, -i)));
// On one day, a minute long each and none a copy of another
const sameDay = (count: number, date: string, name: string): FoundActivity[] =>
  Array.from({ length: count }, (_, i) => {
    const start = new Date(Date.parse(`${date}T00:00:00.000Z`) + i * MINUTE).toISOString();
    return run(`${name}${i}`, date, { start, elapsedS: 60, movingS: 60, distanceM: 200 });
  });

const summaryOf = ({ track, ...rest }: RunRecord): RunSummary => ({
  ...rest,
  hasTrack: track.length > 0,
  bests: [],
});

// all: newest first, as intervals.icu gives them
function setUp(all: FoundActivity[], stored?: unknown) {
  const values = new Map<string, string>();
  if (stored !== undefined) {
    values.set(PAST_KEY, typeof stored === 'string' ? stored : JSON.stringify(stored));
  }
  const state = {
    now: 0,
    all,
    held: { kind: 'token', value: 'secret' } as Access | undefined,
    runs: [] as RunSummary[],
    current: true,
    saveFails: false,
    keepFails: false,
    ignoresLimit: false,
    cap: Infinity, // the most the server gives, whatever the limit
    error: undefined as Error | undefined,
  };
  const calls: string[] = [];
  const saved: RunRecord[][] = [];
  let during: ((at: 'list' | 'save') => void) | undefined;
  const pause = createPause(() => state.now);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => !state.keepFails && !!values.set(key, value),
  };
  const create = () =>
    createPastRuns({
      client: () => ({
        async activities(oldest, newest, limit = Infinity) {
          calls.push(`${oldest} ${newest} ${limit}`);
          during?.('list');
          if (state.error !== undefined) throw state.error;
          if (state.ignoresLimit) return state.all;
          return state.all
            .filter(({ date }) => !date || date <= newest)
            .slice(0, Math.min(limit, state.cap));
        },
      }),
      access: { read: async () => state.held },
      storage,
      pause,
      runs: () => state.runs,
      async save(records) {
        saved.push([...records]);
        during?.('save');
        if (state.saveFails) throw new Error('secret detail');
        state.runs = [...state.runs, ...records.map(summaryOf)];
      },
    });
  const reader = create();
  const page = (of: typeof OF | { runsSince: string } = OF) => reader.page(of, () => state.current);
  return {
    reader,
    relaunch: create,
    page,
    state,
    pause,
    storage,
    calls,
    saved,
    ids: () => saved.map((records) => records.map((r) => r.id)),
    stored: () => JSON.parse(values.get(PAST_KEY) ?? 'null') as Record<string, unknown> | null,
    fail: (reason: IntervalsFailure, retryAfterMs?: number) =>
      void (state.error = new IntervalsError(reason, retryAfterMs)),
    on: (listener: typeof during) => void (during = listener),
    // Every page until one is the last or fails
    async all() {
      const results = [];
      for (let i = 0; i < 20; i++) {
        const result = await page();
        results.push(result);
        if (result !== 'more') break;
      }
      return results;
    },
  };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  // A new launch: nothing replaces the training
  createRunsCheck({} as Parameters<typeof createRunsCheck>[0]);
});
afterEach(() => vi.restoreAllMocks());

describe('reading past runs', () => {
  it('takes 4 requests for 1,200 activities, each run once', async () => {
    const t = setUp(daily(1200));
    t.reader.start(OF);
    expect(await t.all()).toEqual(['more', 'more', 'more', 'done']);
    expect(t.calls).toEqual([
      '1970-01-01 2026-11-30 500',
      `1970-01-01 ${addDays(BEFORE, -499)} 500`,
      `1970-01-01 ${addDays(BEFORE, -998)} 500`,
      `1970-01-01 ${addDays(BEFORE, -1199)} 500`,
    ]);
    const ids = t.ids().flat();
    expect(ids).toHaveLength(1200);
    expect(new Set(ids).size).toBe(1200);
    expect(t.reader.place(OF)).toEqual({
      status: 'done',
      added: 1200,
      oldest: addDays(BEFORE, -1199),
      leftOut: false,
    });
  });

  it('keeps what the list says of a run, without laps and curves', async () => {
    const t = setUp([run('a', '2026-11-20', { avgHr: 150, ascentM: 40 })]);
    t.reader.start(OF);
    expect(await t.page()).toBe('more');
    expect(t.saved).toEqual([
      [
        {
          id: 'icu-a',
          source: { bundleId: 'icu.intervals.coros', app: 'COROS' },
          start: '2026-11-20T07:00:00.000Z',
          end: '2026-11-20T07:30:00.000Z',
          date: '2026-11-20',
          location: 'outdoor',
          distanceM: 6000,
          movingS: 1700,
          elapsedS: 1800,
          ascentM: 40,
          avgHr: 150,
          track: [],
        },
      ],
    ]);
  });

  it('keeps its place under its key', async () => {
    const t = setUp(daily(500));
    t.reader.start(OF);
    expect(t.stored()).toEqual({
      of: OF,
      status: 'reading',
      leftOut: false,
      added: [],
      noDetails: [],
    });
    expect(await t.page()).toBe('more');
    const oldest = addDays(BEFORE, -499);
    expect(t.stored()).toMatchObject({ of: OF, status: 'reading', newest: oldest, oldest });
    expect(t.stored()?.['added']).toHaveLength(500);
  });

  it('leaves out Strava, no source, another sport and empty Garmin entries, and says the last', async () => {
    const t = setUp([
      run('strava', '2026-11-20', { source: 'STRAVA' }),
      { id: 'bare', date: '2026-11-19', indoor: false, analyzed: false },
      run('ride', '2026-11-18', { type: 'Ride' }),
    ]);
    t.reader.start(OF);
    expect(await t.all()).toEqual(['more', 'done']);
    expect(t.reader.place(OF)).toMatchObject({ added: 0, leftOut: false });

    t.state.all = [garminStub('g', '2026-11-20'), run('a', '2026-11-19')];
    t.reader.start(OF);
    expect(await t.all()).toEqual(['more', 'done']);
    expect(t.ids().flat()).toEqual(['icu-a']);
    expect(t.reader.place(OF)).toMatchObject({ added: 1, leftOut: true });
  });

  it('takes no run of the day new runs start, nor one after it', async () => {
    const t = setUp([run('c', '2026-12-05'), run('b', SINCE), run('a', BEFORE)]);
    t.state.ignoresLimit = true;
    t.reader.start(OF);
    await t.page();
    expect(t.ids()).toEqual([['icu-a']]);
  });

  it('leaves out a run Health has already, and one of two copies on the same page', async () => {
    const t = setUp([
      run('health', '2026-11-20'),
      run('short', '2026-11-19', { distanceM: 5900 }),
      run('long', '2026-11-19', { source: 'SUUNTO', distanceM: 6000 }),
    ]);
    const held = { start: '2026-11-20T07:01:00.000Z', end: '2026-11-20T07:31:00.000Z' };
    t.state.runs = [{ id: 'uuid-1', ...held } as RunSummary];
    t.reader.start(OF);
    await t.page();
    expect(t.ids()).toEqual([['icu-long']]);
    expect(t.reader.place(OF).added).toBe(1);
  });

  it('says how many values make no sense, without naming a run', async () => {
    const t = setUp([run('a', '2026-11-20', { distanceM: -5 }), run('b', '2026-11-19')]);
    t.reader.start(OF);
    expect(await t.page()).toBe('more');
    expect(t.ids()).toEqual([['icu-b']]);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['Left out values of past runs that make no sense: 1'],
    ]);
  });

  it('says only what kind of entries make no sense', async () => {
    const t = setUp([{ id: 'bare', date: '2026-11-19', indoor: false, analyzed: false }]);
    t.reader.start(OF);
    await t.page();
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['Left out entries of intervals.icu that make no sense: source 1'],
    ]);
  });
});

describe('the end of the list', () => {
  it('comes with 500 activities on one day: that day is left behind', async () => {
    const t = setUp([...sameDay(600, BEFORE, 'x'), run('old', '2026-11-29')]);
    t.reader.start(OF);
    expect(await t.all()).toEqual(['more', 'done']);
    expect(t.calls.map((c) => c.split(' ')[1])).toEqual([BEFORE, '2026-11-29']);
    expect(t.ids()[1]).toEqual(['icu-old']);
    expect(t.reader.place(OF).added).toBe(501);
  });

  it('comes at once when the limit is ignored, as that is everything', async () => {
    const t = setUp(daily(700));
    t.state.ignoresLimit = true;
    t.reader.start(OF);
    expect(await t.all()).toEqual(['done']);
    expect(t.reader.place(OF).added).toBe(700);
  });

  it('comes before the first day asked for, whatever intervals.icu answers', async () => {
    const newest = '1970-01-01';
    const t = setUp(sameDay(500, newest, 'x'), { of: OF, status: 'reading', newest });
    expect(await t.page()).toBe('done');
  });

  it('is a failure when no entry of a full page has a day', async () => {
    const t = setUp(Array.from({ length: 500 }, () => ({ indoor: false, analyzed: false })));
    t.reader.start(OF);
    expect(await t.page()).toBe('failed');
    expect(t.reader.place(OF).status).toBe('reading');
    expect(t.saved).toEqual([]);
  });

  it('comes only once a page brings no older day, as a server may give fewer than asked', async () => {
    const t = setUp(daily(250));
    t.state.cap = 100;
    t.reader.start(OF);
    expect(await t.all()).toEqual(['more', 'more', 'more', 'done']);
    expect(t.calls.map((c) => c.split(' ')[1])).toEqual(
      [0, -99, -198, -249].map((days) => addDays(BEFORE, days)),
    );
    const ids = t.ids().flat();
    expect(new Set(ids).size).toBe(250);
    expect(ids).toHaveLength(250);
    expect(t.reader.place(OF)).toMatchObject({ added: 250, oldest: addDays(BEFORE, -249) });
  });

  it('comes with an empty list', async () => {
    const t = setUp([]);
    t.reader.start(OF);
    expect(await t.page()).toBe('done');
    expect(t.reader.place(OF)).toEqual({ status: 'done', added: 0, leftOut: false });
  });
});

describe('starting and stopping', () => {
  it('is idle before the first start, and reads nothing', async () => {
    const t = setUp(daily(3));
    expect(t.reader.place(OF)).toEqual({ status: 'idle', added: 0, leftOut: false });
    expect(await t.page()).toBeUndefined();
    expect(t.calls).toEqual([]);
  });

  it('goes on from the same place after a stop halfway, also with a new reader', async () => {
    const t = setUp(daily(700));
    t.reader.start(OF);
    expect(await t.page()).toBe('more');
    t.reader.stop();
    expect(await t.page()).toBeUndefined();
    const again = t.relaunch();
    expect(again.place(OF)).toMatchObject({ status: 'stopped', added: 500 });
    expect(again.start(OF)).toBe(true);
    expect(await again.page(OF, () => true)).toBe('more');
    expect(t.calls).toHaveLength(2);
    expect(t.calls[1]).toBe(`1970-01-01 ${addDays(BEFORE, -499)} 500`);
    expect(again.place(OF).added).toBe(700);
  });

  it('a stop changes nothing when nothing is read', async () => {
    const t = setUp([]);
    t.reader.stop();
    expect(t.stored()).toBeNull();
    t.reader.start(OF);
    await t.page();
    t.reader.stop();
    expect(t.reader.place(OF).status).toBe('done');
  });

  it('does not bring back a run the runner deleted, nor its copy, with another look', async () => {
    const t = setUp([
      run('kept', '2026-11-20'),
      run('gone', '2026-11-19'),
      run('copy', '2026-11-19', { distanceM: 5000 }),
    ]);
    t.reader.start(OF);
    await t.all();
    t.state.runs = t.state.runs.filter((r) => r.id !== 'icu-gone');
    t.state.all = [run('late', '2026-11-25'), ...t.state.all];
    t.reader.start(OF);
    expect(t.reader.place(OF)).toEqual({ status: 'reading', added: 2, leftOut: false });
    expect(await t.all()).toEqual(['more', 'done']);
    expect(t.calls[2]).toBe(t.calls[0]);
    expect(t.ids().flat()).toEqual(['icu-kept', 'icu-gone', 'icu-late']);
    expect(t.reader.place(OF).added).toBe(3);
  });

  it('does not bring back a run that came in as a new one and was deleted, after a reconnect', async () => {
    const t = setUp([
      run('held', '2026-12-12'),
      run('gone', '2026-12-11'),
      run('copy', '2026-12-11', { distanceM: 5000 }),
      run('old', '2026-11-20'),
    ]);
    const handled = ['held', 'gone'];
    t.storage.setItem(RUNS_KEY, JSON.stringify({ closed: false, handled, tries: {} }));
    const times = { start: '2026-12-12T07:00:00.000Z', end: '2026-12-12T07:30:00.000Z' };
    t.state.runs = [{ id: 'icu-held', ...times } as RunSummary];
    const again = { ...OF, runsSince: '2026-12-20' };
    t.reader.start(again);
    await t.page(again);
    expect(t.ids()).toEqual([['icu-old']]);
    expect(t.reader.place(again).added).toBe(2);
  });

  it('nor when it was deleted long before the reconnect', async () => {
    const t = setUp([run('gone', '2026-12-11')]);
    let today = '2026-12-12';
    const known = new Set<string>();
    const check = createRunsCheck({
      client: () => ({
        activities: async (oldest) => t.state.all.filter(({ date = '' }) => date >= oldest),
        laps: async () => [],
        curves: async () => undefined,
      }),
      access: { read: async () => t.state.held },
      storage: t.storage,
      pause: t.pause,
      today: () => today,
      now: () => Date.parse(`${today}T12:00:00.000Z`),
      knownIds: () => known,
      importFound: async (found) => found.forEach((r) => known.add(r.workoutId)),
    });
    await check.check(SINCE, () => true);
    expect(known).toEqual(new Set(['icu-gone']));
    known.clear();
    today = addDays(today, 40);
    await check.check(SINCE, () => true);
    expect(known.size).toBe(0);

    const again = { ...OF, runsSince: today };
    t.reader.start(again);
    await t.page(again);
    expect(t.saved).toEqual([[]]);
  });

  it.each([
    ['day', { ...OF, runsSince: '2026-11-15' }],
    ['account', { ...OF, id: 'i8' }],
    ['account that is not named', { runsSince: SINCE }],
  ])('is idle from the top for another %s, and remembers the runs', async (_, other) => {
    const t = setUp(daily(600));
    t.reader.start(OF);
    await t.page();
    noteNoDetails(t.storage, 'icu-d1');
    expect(t.reader.place(other)).toEqual({ status: 'idle', added: 500, leftOut: false });
    expect(await t.page(other)).toBeUndefined();
    t.reader.start(other);
    expect(await t.page(other)).toBe('more');
    expect(t.calls[1]).toBe(`1970-01-01 ${addDays(other.runsSince, -1)} 500`);
    expect(noDetailsOf(t.storage)).toEqual(new Set(['icu-d1']));
    expect(new Set(t.ids().flat()).size).toBe(t.ids().flat().length);
  });

  it('says when the start could not be saved', () => {
    const t = setUp([]);
    t.state.keepFails = true;
    expect(t.reader.start(OF)).toBe(false);
  });

  it.each(['{', '[]', 'null', '{"of":{"runsSince":"x"},"status":7,"added":{},"noDetails":3}'])(
    'takes the unreadable place %s as empty',
    async (stored) => {
      const t = setUp([run('a', BEFORE)], stored);
      expect(t.reader.place(OF)).toEqual({ status: 'idle', added: 0, leftOut: false });
      expect(noDetailsOf(t.storage)).toEqual(new Set());
      t.reader.start(OF);
      expect(await t.page()).toBe('done');
      expect(t.ids()).toEqual([['icu-a']]);
    },
  );
});

describe('when something fails', () => {
  it.each([
    ['ended', 'ended'],
    ['forbidden', 'notAllowed'],
    ['offline', 'offline'],
    ['failed', 'failed'],
  ] as const)('a list that is %s says %s and keeps the place', async (reason, kind) => {
    const t = setUp(daily(2));
    t.reader.start(OF);
    const before = t.stored();
    t.fail(reason);
    expect(await t.page()).toBe(kind);
    expect(t.stored()).toEqual(before);
    expect(t.saved).toEqual([]);
  });

  it('has ended without an access', async () => {
    const t = setUp([]);
    t.state.held = undefined;
    t.reader.start(OF);
    expect(await t.page()).toBe('ended');
    expect(t.calls).toEqual([]);
  });

  it('starts the pause when intervals.icu is busy, and asks nothing while paused', async () => {
    const t = setUp(daily(2));
    t.reader.start(OF);
    t.fail('busy', 30 * MINUTE);
    expect(await t.page()).toBe('offline');
    await expect(t.pause.isOn()).resolves.toBe(true);
    t.state.error = undefined;
    expect(await t.page()).toBe('offline');
    expect(t.calls).toHaveLength(1);
    t.state.now += 30 * MINUTE;
    expect(await t.page()).toBe('more');
  });

  it('keeps the place when the runs could not be saved, and saves them before it moves', async () => {
    const t = setUp(daily(2));
    t.reader.start(OF);
    const before = t.stored();
    t.state.saveFails = true;
    t.on((at) => at === 'save' && expect(t.stored()).toEqual(before));
    expect(await t.page()).toBe('failed');
    expect(t.stored()).toEqual(before);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('secret detail');
    t.state.saveFails = false;
    expect(await t.page()).toBe('more');
    expect(t.ids()).toEqual([
      ['icu-d0', 'icu-d1'],
      ['icu-d0', 'icu-d1'],
    ]);
  });

  it('asks for a save also without a new run, as one may still be unsaved', async () => {
    const t = setUp([run('a', BEFORE)]);
    t.reader.start(OF);
    // Held in memory only, after a save that failed
    t.state.runs = [{ id: 'icu-a', start: '', end: '' } as RunSummary];
    t.state.saveFails = true;
    expect(await t.page()).toBe('failed');
    expect(t.saved).toEqual([[]]);
    expect(t.reader.place(OF).added).toBe(0);
  });

  it('killed before the place is saved, it reads the page again: no run twice, the count right', async () => {
    const t = setUp(daily(3));
    t.reader.start(OF);
    t.state.keepFails = true;
    expect(await t.page()).toBe('failed');
    expect(t.state.runs).toHaveLength(3);
    t.state.keepFails = false;
    const again = t.relaunch();
    expect(await again.page(OF, () => true)).toBe('more');
    expect(t.ids()).toEqual([['icu-d0', 'icu-d1', 'icu-d2'], []]);
    expect(again.place(OF)).toMatchObject({ status: 'reading', added: 3 });
  });

  it('logs what intervals.icu answered, and only the name of an unexpected error', async () => {
    const t = setUp([]);
    t.reader.start(OF);
    t.state.error = new IntervalsError('failed', undefined, 422);
    await t.page();
    t.state.error = new TypeError('secret detail');
    expect(await t.page()).toBe('failed');
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['Could not read past runs from intervals.icu: IntervalsError 422'],
      ['Could not read past runs from intervals.icu: TypeError'],
    ]);
  });
});

describe('a page that is not wanted any more', () => {
  it('saves and notes nothing when the list comes too late', async () => {
    const t = setUp(daily(2));
    t.reader.start(OF);
    const before = t.stored();
    t.on(() => void (t.state.current = false));
    expect(await t.page()).toBeUndefined();
    expect(t.saved).toEqual([]);
    expect(t.stored()).toEqual(before);
  });

  it('saves nothing after a stop during the request', async () => {
    const t = setUp(daily(2));
    t.reader.start(OF);
    t.on(() => t.reader.stop());
    expect(await t.page()).toBeUndefined();
    expect(t.saved).toEqual([]);
    expect(t.reader.place(OF).status).toBe('stopped');
  });

  it.each(['offline', 'failed', 'ended', 'forbidden'] as const)(
    'says nothing when the answer after a stop is %s',
    async (reason) => {
      const t = setUp([]);
      t.reader.start(OF);
      t.fail(reason);
      t.on(() => t.reader.stop());
      expect(await t.page()).toBeUndefined();
    },
  );

  it('still starts the pause when intervals.icu is busy after a stop', async () => {
    const t = setUp([]);
    t.reader.start(OF);
    t.fail('busy');
    t.on(() => t.reader.stop());
    expect(await t.page()).toBeUndefined();
    await expect(t.pause.isOn()).resolves.toBe(true);
  });

  it('says nothing when the save fails after a stop', async () => {
    const t = setUp(daily(2));
    t.reader.start(OF);
    t.state.saveFails = true;
    t.on((at) => at === 'save' && t.reader.stop());
    expect(await t.page()).toBeUndefined();
    expect(t.reader.place(OF)).toMatchObject({ status: 'stopped', added: 0 });
  });

  it('stays stopped when the stop comes during the save, and notes the runs', async () => {
    const t = setUp(daily(600));
    t.reader.start(OF);
    t.on((at) => at === 'save' && t.reader.stop());
    expect(await t.page()).toBe('more');
    expect(t.reader.place(OF)).toMatchObject({ status: 'stopped', added: 500 });
  });

  it('notes the runs saved by then, but no place of another connection', async () => {
    const t = setUp(daily(2));
    const other = { runsSince: '2026-12-20', id: 'i8' };
    t.reader.start(OF);
    t.on((at) => {
      if (at !== 'save') return;
      t.state.current = false;
      t.reader.start(other);
    });
    expect(await t.page()).toBeUndefined();
    expect(t.reader.place(other)).toEqual({ status: 'reading', added: 2, leftOut: false });
  });

  it('says nothing of a request that failed', async () => {
    const t = setUp([]);
    t.reader.start(OF);
    t.fail('ended');
    t.on(() => void (t.state.current = false));
    expect(await t.page()).toBeUndefined();
  });
});

describe('other training taking the place of this one', () => {
  it('drops its runs, so they come again from the top', async () => {
    const t = setUp(daily(3));
    t.reader.start(OF);
    await t.page();
    noteNoDetails(t.storage, 'icu-d0');
    noteNoDetails(t.storage, 'icu-d1');
    forgetReplacedPast(t.storage, new Set(['icu-d1', 'uuid-1']));
    expect(t.reader.place(OF)).toEqual({ status: 'idle', added: 2, leftOut: false });
    expect(noDetailsOf(t.storage)).toEqual(new Set(['icu-d0']));
    t.state.runs = [];
    t.reader.start(OF);
    await t.page();
    expect(t.ids()[1]).toEqual(['icu-d1']);
  });

  it('keeps the place when it only drops a run without details', async () => {
    const t = setUp(daily(1));
    t.reader.start(OF);
    await t.page();
    noteNoDetails(t.storage, 'icu-new');
    forgetReplacedPast(t.storage, new Set(['icu-new']));
    expect(t.reader.place(OF)).toMatchObject({ status: 'done', added: 1 });
    expect(noDetailsOf(t.storage)).toEqual(new Set());
  });

  it('writes nothing when none of its runs go', () => {
    const t = setUp([]);
    forgetReplacedPast(t.storage, new Set(['icu-d1']));
    expect(t.stored()).toBeNull();
  });

  it.each(['list', 'save'] as const)('notes nothing from then on: at the %s', async (when) => {
    const t = setUp(daily(2));
    t.reader.start(OF);
    const before = t.stored();
    let goOn: () => void = () => undefined;
    t.on((at) => {
      if (at === when) goOn = forgetReplaced(t.storage, new Set());
    });
    expect(await t.page()).toBeUndefined();
    expect(t.saved).toHaveLength(when === 'list' ? 0 : 1);
    expect(t.reader.start(OF)).toBe(false);
    t.reader.stop();
    noteNoDetails(t.storage, 'icu-d0');
    expect(t.stored()).toEqual(before);

    // It could not take over after all
    t.on(undefined);
    goOn();
    expect(await t.page()).toBe('more');
    expect(t.reader.place(OF).added).toBe(2);
  });
});

describe('runs without details', () => {
  it('are noted once each, also before any past run was asked for', () => {
    const t = setUp([]);
    expect(noDetailsOf(t.storage)).toEqual(new Set());
    noteNoDetails(t.storage, 'icu-a');
    noteNoDetails(t.storage, 'icu-a');
    noteNoDetails(t.storage, 'icu-b');
    expect(t.stored()?.['noDetails']).toEqual(['icu-a', 'icu-b']);
    expect(t.reader.place(OF).status).toBe('idle');
  });

  it('stay while a page is read', async () => {
    const t = setUp(daily(1));
    t.reader.start(OF);
    t.on((at) => at === 'save' && noteNoDetails(t.storage, 'icu-x'));
    await t.page();
    expect(noDetailsOf(t.storage)).toEqual(new Set(['icu-x']));
  });
});

it('changes nothing but the runs of the training, and tells the runner nothing', async () => {
  const at = '2026-12-20T08:00:00.000Z';
  const today = '2026-12-20';
  const t = setUp([]);
  const files = new Map<string, string>();
  const store: TrainingStore = createTrainingStore(emptyDocument, {
    storage: { ...t.storage, removeItem: () => true },
    tracks: () => ({
      read: async (id) => files.get(id),
      write: async (id, data) => void files.set(id, data),
      remove: async (id) => void files.delete(id),
      list: async () => [...files.keys()],
    }),
    flush: async () => undefined,
    fitnessWritable: true,
    fitnessStored: true,
    held: () => false,
  });
  const { request } = fixturePlans.benchmark;
  const args = { request, id: 'c1', unit: 'km' as const };
  store.dispatch(makeOperation({ op: 'startPlan', args }, { today: request.startDate, at }, []));
  const before = store.doc();
  // A day of the plan with a run in it
  const planned = before.chain?.current.plan.weeks[0]?.sessions.find((s) => s.kind === 'run');
  const day = planned?.date ?? '';
  expect(day).not.toBe('');
  const since = addDays(day, 1);

  const outcomes: Outcome['kind'][] = [];
  const reader = createPastRuns({
    client: () => ({ activities: async () => [run('a', day), run('b', addDays(day, -30))] }),
    access: { read: async () => ({ kind: 'token', value: 't' }) },
    storage: t.storage,
    pause: t.pause,
    runs: () => store.doc().runs,
    async save(records) {
      const op = makeOperation({ op: 'recordRuns', args: { records } }, { today, at }, []);
      const { outcome, saved } = await store.dispatchRuns(
        op as Parameters<TrainingStore['dispatchRuns']>[0],
      );
      outcomes.push(outcome.kind);
      if (!saved) throw new Error('not saved');
    },
  });
  reader.start({ runsSince: since });
  expect(await reader.page({ runsSince: since }, () => true)).toBe('more');

  const rest = ({ runs, ...others }: TrainingDocument) => ({ others, count: runs.length });
  expect(rest(store.doc())).toEqual({ others: rest(before).others, count: 2 });
  expect(store.doc().chain).toBe(before.chain);
  expect(outcomes).toEqual(['none']);
  expect(files.size).toBe(0);
});
