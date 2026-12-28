import type { FoundRun } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { foundActivity, garminStub as stubOf } from '../../test/foundActivity';
import { addDays } from '../dates';
import { IntervalsError } from './client';
import type {
  Access,
  Curves,
  FoundActivity,
  IntervalsClient,
  IntervalsFailure,
  Lap,
} from './client';
import { createPause } from './pause';
import { RUNS_KEY, createRunsCheck, forgetLast, forgetReplaced } from './runs';

const TODAY = '2026-12-27';
const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const SINCE = '2026-12-01';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const LAPS: Lap[] = [{ durationS: 300, distanceM: 1000 }];
const CURVES: Curves = { time: [0, 5], distance: [0, 15] };

const run = (n: number, over: Partial<FoundActivity> = {}): FoundActivity =>
  foundActivity(`i${n}`, `2026-12-${n}`, over);
const garminStub = (n: number): FoundActivity => stubOf(`g${n}`, `2026-12-${n}`);

function setUp(found: FoundActivity[] = [run(26)], stored?: string) {
  const values = new Map<string, string>(stored === undefined ? [] : [[RUNS_KEY, stored]]);
  const state = {
    now: NOW,
    today: TODAY,
    found, // newest first, as intervals.icu gives them
    held: { kind: 'token', value: 'secret' } as Access | undefined,
    known: new Set<string>(),
    unknown: undefined as string | undefined, // the run whose curves answer 404
    current: true,
    importFails: false,
    stillWanted: undefined as (() => boolean) | undefined,
  };
  const calls: string[] = [];
  const imported: FoundRun[][] = [];
  const failing = new Map<string, Error>(); // a request, or one for one run
  let during: ((call: string) => void) | undefined;
  const asked = async <T>(call: string, id: string, answer: T): Promise<T> => {
    calls.push(`${call} ${id}`);
    during?.(`${call} ${id}`);
    const error = failing.get(`${call} ${id}`) ?? failing.get(call);
    if (error !== undefined) throw error;
    return answer;
  };
  const client: Pick<IntervalsClient, 'activities' | 'laps' | 'curves'> = {
    activities: (oldest, newest) => asked('list', `${oldest} ${newest}`, state.found),
    laps: (id) => asked('laps', id, LAPS),
    curves: (id) => asked('curves', id, id === state.unknown ? 'unknownRun' : CURVES),
  };
  const pause = createPause(() => state.now);
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => !!values.set(key, value),
  };
  const create = () =>
    createRunsCheck({
      client: () => client,
      access: { read: async () => state.held },
      storage,
      pause,
      today: () => state.today,
      now: () => state.now,
      knownIds: () => state.known,
      async importFound(runs, isCurrent) {
        state.stillWanted = isCurrent;
        imported.push([...runs]);
        during?.('import');
        if (state.importFails) throw new Error('not saved');
        for (const { workoutId } of runs) state.known.add(workoutId);
      },
    });
  const runs = create();
  return {
    runs,
    relaunch: create,
    check: (since = SINCE) => runs.check(since, () => state.current),
    state,
    // On the day so many days after TODAY
    onDay(days: number) {
      state.today = addDays(TODAY, days);
      state.now = NOW + days * DAY;
    },
    pause,
    storage,
    calls,
    lists: () => calls.filter((c) => c.startsWith('list')),
    imported,
    ids: () => imported.map((list) => list.map((r) => r.workoutId)),
    saved: () => JSON.parse(values.get(RUNS_KEY) ?? 'null') as Record<string, unknown> | null,
    fail: (call: string, reason: IntervalsFailure, retryAfterMs?: number) =>
      failing.set(call, new IntervalsError(reason, retryAfterMs)),
    answers: (call: string, detail: number | 'unreadable') =>
      failing.set(call, new IntervalsError('failed', undefined, detail)),
    breaks: (call: string) => failing.set(call, new TypeError('secret detail')),
    works: () => failing.clear(),
    onCall: (listener: typeof during) => void (during = listener),
  };
}
const note = (over: object): string =>
  JSON.stringify({ closed: false, handled: [], tries: {}, ...over });
const on = { kind: 'on', at: '2026-12-27T12:00:00.000Z', closed: false, unread: 0 };

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('a check for new runs', () => {
  it('lists the last 14 days and imports the new runs together, oldest first', async () => {
    const t = setUp([run(26), run(24)], note({ from: '2026-12-13' }));
    expect(await t.check()).toEqual(on);
    expect(t.calls).toEqual([
      'list 2026-12-13 2026-12-28',
      'laps i24',
      'curves i24',
      'laps i26',
      'curves i26',
    ]);
    expect(t.ids()).toEqual([['icu-i24', 'icu-i26']]);
    expect(t.imported[0]?.[0]).toMatchObject({ steps: LAPS, track: [{ t: 5, d: 15 }] });
    expect(t.saved()).toEqual({
      checkedAt: on.at,
      from: '2026-12-13',
      closed: false,
      handled: ['i24', 'i26'],
      tries: {},
    });
  });

  it('brings a run in once, also after a new launch', async () => {
    const t = setUp();
    await t.check();
    await t.check();
    await t.relaunch().check(SINCE, () => true);
    expect(t.ids()).toEqual([['icu-i26']]);
    expect(t.calls.filter((c) => c.startsWith('laps'))).toHaveLength(1);
  });

  it('does not bring back a run the runner deleted in the app', async () => {
    const t = setUp();
    await t.check();
    t.state.known.clear();
    expect(await t.check()).toEqual(on);
    expect(t.ids()).toEqual([['icu-i26']]);
  });

  it('notes a run the app has already, such as from the server, without reading it', async () => {
    const t = setUp();
    t.state.known.add('icu-i26');
    await t.check();
    expect(t.calls).toHaveLength(1);
    expect(t.imported).toEqual([]);
    expect(t.saved()).toMatchObject({ handled: ['i26'] });
  });

  it('finds a run of 10 days ago that the watch sent late', async () => {
    const t = setUp([run(26)]);
    await t.check();
    t.state.found = [run(26), run(17)];
    await t.check();
    expect(t.ids()).toEqual([['icu-i26'], ['icu-i17']]);
  });

  it('asks for and takes no run from before the day it was allowed', async () => {
    const t = setUp([run(26), run(24)]);
    await t.check('2026-12-25');
    expect(t.calls[0]).toBe('list 2026-12-25 2026-12-28');
    expect(t.ids()).toEqual([['icu-i26']]);
    expect(t.saved()).toMatchObject({ handled: ['i26'] });
  });

  it.each([
    ['Strava', run(26, { source: 'STRAVA' })],
    ['no source', { id: 'i26', date: '2026-12-26', indoor: false, analyzed: false }],
    ['another sport', run(26, { type: 'Ride' })],
  ])('leaves an entry of %s alone, and does not note it', async (_, entry) => {
    const t = setUp([entry]);
    expect(await t.check()).toEqual(on);
    expect(t.calls).toHaveLength(1);
    expect(t.imported).toEqual([]);
    expect(t.saved()).toMatchObject({ handled: [] });
  });

  it('asks for no laps or curves of a run typed in by hand', async () => {
    const t = setUp([run(26, { source: 'MANUAL' })]);
    await t.check();
    expect(t.calls).toHaveLength(1);
    expect(t.imported[0]).toMatchObject([{ workoutId: 'icu-i26', steps: [], track: [] }]);
  });

  it('waits up to an hour for a run that is not analysed yet', async () => {
    const t = setUp([run(27, { start: '2026-12-27T11:00:00.000Z', analyzed: false })]);
    expect(await t.check()).toEqual(on);
    expect(t.calls).toHaveLength(1);
    expect(t.saved()).toMatchObject({ handled: [], tries: {} });
    t.state.now += 31 * MINUTE;
    await t.check();
    expect(t.ids()).toEqual([['icu-i27']]);
  });

  it('remembers the runs it handled for good, but not the tries of runs that are gone', async () => {
    const stored = { closed: false, handled: ['old'], tries: { gone: 2 } };
    const t = setUp([], JSON.stringify(stored));
    t.state.now += 400 * 24 * 60 * MINUTE;
    await t.check();
    expect(t.saved()).toMatchObject({ handled: ['old'], tries: {} });
  });

  it('reads a note from when it had the day of each run', async () => {
    const handled = { i26: '2026-12-26', old: '2026-11-01' };
    const t = setUp([run(26), run(25)], JSON.stringify({ closed: false, handled, tries: {} }));
    await t.check();
    expect(t.ids()).toEqual([['icu-i25']]);
    expect(t.saved()).toMatchObject({ handled: ['i26', 'old', 'i25'] });
  });

  it.each(['{', '[]', 'null', '{"handled":[4],"tries":7,"checkedAt":5}', '{"handled":"i26"}'])(
    'takes the unreadable note %s as empty',
    async (stored) => {
      const t = setUp([run(26)], stored);
      expect(t.runs.last()).toBeUndefined();
      expect(t.runs.isDue()).toBe(true);
      await t.check();
      expect(t.ids()).toEqual([['icu-i26']]);
    },
  );
});

describe('after a long break', () => {
  const LONG_AGO = '2026-06-01';
  // The run of so many days after TODAY
  const later = (days: number, over: Partial<FoundActivity> = {}): FoundActivity =>
    foundActivity(`d${days}`, addDays(TODAY, days), over);

  it('reaches back to 14 days before the last check that worked', async () => {
    const t = setUp();
    await t.check(LONG_AGO);
    t.onDay(35);
    t.state.found = [later(34), later(1), run(26)];
    expect(await t.check(LONG_AGO)).toMatchObject({ kind: 'on' });
    expect(t.lists()[1]).toBe('list 2026-12-13 2027-02-01');
    expect(t.ids()).toEqual([['icu-i26'], ['icu-d1', 'icu-d34']]);
    await t.check(LONG_AGO);
    expect(t.lists()[2]).toBe('list 2027-01-17 2027-02-01');
  });

  it('reaches back to the day it was allowed when no check has worked yet', async () => {
    const t = setUp();
    t.fail('list', 'offline');
    expect(await t.check('2026-12-25')).toEqual({ kind: 'offline' });
    t.works();
    t.onDay(35);
    t.state.found = [later(34), run(26)];
    await t.check('2026-12-25');
    expect(t.lists()[1]).toBe('list 2026-12-25 2027-02-01');
    expect(t.ids()).toEqual([['icu-i26', 'icu-d34']]);
  });

  it('never reaches back to before the day it was allowed', async () => {
    const t = setUp();
    await t.check('2026-12-20');
    t.onDay(35);
    await t.check('2026-12-20');
    expect(t.lists()[1]).toBe('list 2026-12-20 2027-02-01');
  });

  it('brings the old runs in without a request of their own', async () => {
    const t = setUp([]);
    await t.check(LONG_AGO);
    t.onDay(40);
    // 10 of the last 14 days, the oldest on the 14th day before
    const newer = Array.from({ length: 10 }, (_, i) => later(35 - i));
    const old = Array.from({ length: 30 }, (_, i) => later(25 - i));
    t.state.found = [...newer, ...old];
    t.calls.length = 0;
    expect(await t.check(LONG_AGO)).toMatchObject({ kind: 'on', unread: 0 });
    const oldestFirst = [...newer].reverse();
    expect(t.calls.slice(1)).toEqual(
      oldestFirst.flatMap(({ id }) => [`laps ${id}`, `curves ${id}`]),
    );
    expect(t.ids()).toEqual([[...old.reverse(), ...oldestFirst].map(({ id }) => `icu-${id}`)]);
    const [imported = []] = t.imported;
    for (const found of imported.slice(0, 30))
      expect(found).toMatchObject({ steps: [], track: [] });
    for (const found of imported.slice(30)) expect(found).toMatchObject({ steps: LAPS });
  });

  it('brings an old run in that could not be read before', async () => {
    const t = setUp();
    t.fail('laps', 'failed');
    expect(await t.check(LONG_AGO)).toMatchObject({ unread: 1 });
    t.onDay(35);
    t.calls.length = 0;
    expect(await t.check(LONG_AGO)).toMatchObject({ kind: 'on', unread: 0 });
    expect(t.calls).toHaveLength(1);
    expect(t.imported).toMatchObject([[{ workoutId: 'icu-i26', steps: [], track: [] }]]);
    expect(t.saved()).toMatchObject({ handled: ['i26'], tries: {} });
  });

  it('goes on where the limit stopped it', async () => {
    const t = setUp([]);
    await t.check(LONG_AGO);
    t.onDay(35);
    t.state.found = [later(34), later(32), later(30), later(28), later(10), later(5)];
    t.fail('laps d32', 'busy');
    expect(await t.check(LONG_AGO)).toEqual({ kind: 'offline' });
    expect(t.ids()).toEqual([['icu-d5', 'icu-d10', 'icu-d28', 'icu-d30']]);
    t.works();
    t.onDay(55);
    await t.check(LONG_AGO);
    expect(t.lists()[2]).toBe(`list ${addDays(TODAY, 21)} ${addDays(TODAY, 56)}`);
    expect(t.ids()[1]).toEqual(['icu-d32', 'icu-d34']);
    expect(t.saved()).toMatchObject({ from: addDays(TODAY, 41) });
  });

  it('does not move the window with a list that failed', async () => {
    const t = setUp();
    await t.check(LONG_AGO);
    t.onDay(35);
    t.fail('list', 'offline');
    await t.check(LONG_AGO);
    expect(t.saved()).toMatchObject({ from: '2026-12-13' });
  });

  it('keeps the window open for runs that could not be saved, until they are', async () => {
    const t = setUp();
    await t.check(LONG_AGO);
    t.onDay(35);
    t.state.found = [later(34), later(3)];
    t.state.importFails = true;
    expect(await t.check(LONG_AGO)).toEqual({ kind: 'failed' });
    expect(t.saved()).toMatchObject({ from: addDays(TODAY, 3) });
    t.state.importFails = false;
    t.onDay(50);
    expect(await t.check(LONG_AGO)).toMatchObject({ kind: 'on' });
    expect(t.lists()[2]).toBe(`list ${addDays(TODAY, 3)} ${addDays(TODAY, 51)}`);
    expect(t.ids()[2]).toEqual(['icu-d3', 'icu-d34']);
    expect(t.saved()).toMatchObject({ from: addDays(TODAY, 36) });
  });

  it('does not move the window with a check that is not wanted any more', async () => {
    const t = setUp();
    await t.check(LONG_AGO);
    t.onDay(35);
    t.state.found = [later(34)];
    t.onCall((call) => {
      if (call === 'import') t.state.current = false;
    });
    await t.check(LONG_AGO);
    expect(t.saved()).toMatchObject({ from: '2026-12-13', handled: ['i26', 'd34'] });
  });

  it('keeps the window open for a run that waits for its analysis', async () => {
    // Its day where it was run can be long before that of its start
    const waiting = { start: '2026-12-27T11:50:00.000Z', analyzed: false };
    const t = setUp([foundActivity('i1', '2026-12-02', waiting)], note({ from: '2026-12-01' }));
    await t.check(LONG_AGO);
    expect(t.imported).toEqual([]);
    expect(t.saved()).toMatchObject({ from: '2026-12-02' });
  });

  it.each([
    ['without the day', {}],
    ['with a damaged day', { from: '2026-13-45' }],
  ])('begins 14 days before the last check of a note %s', async (_, over) => {
    const t = setUp([], note({ checkedAt: '2026-11-20T12:00:00.000Z', ...over }));
    await t.check(LONG_AGO);
    expect(t.lists()).toEqual(['list 2026-11-06 2026-12-28']);
  });

  it('lists the last 14 days when the clock was set back', async () => {
    const t = setUp([], note({ from: '2027-03-01', checkedAt: '2027-03-15T12:00:00.000Z' }));
    await t.check(LONG_AGO);
    expect(t.lists()).toEqual(['list 2026-12-13 2026-12-28']);
    expect(t.saved()).toMatchObject({ from: '2026-12-13' });
  });

  it.each([
    ['the day', { from: '2026-11-06' }],
    ['only the last check', { checkedAt: '2026-11-20T12:00:00.000Z' }],
  ])('goes on from there after a new connection, with a note of %s', async (_, over) => {
    const t = setUp([], note({ checkedAt: '2026-12-01T12:00:00.000Z', ...over }));
    forgetLast(t.storage);
    expect(t.runs.last()).toBeUndefined();
    await t.check(LONG_AGO);
    expect(t.lists()).toEqual(['list 2026-11-06 2026-12-28']);
  });
});

describe('when something fails', () => {
  it.each([
    ['ended', 'ended'],
    ['forbidden', 'notAllowed'],
    ['offline', 'offline'],
    ['failed', 'failed'],
  ] as const)('a list that is %s says %s and notes nothing', async (reason, kind) => {
    const t = setUp();
    t.fail('list', reason);
    expect(await t.check()).toEqual({ kind });
    expect(t.saved()).toBeNull();
    expect(t.runs.isDue()).toBe(true);
  });

  it('has ended without an access', async () => {
    const t = setUp();
    t.state.held = undefined;
    expect(await t.check()).toEqual({ kind: 'ended' });
    expect(t.calls).toEqual([]);
  });

  it('asks nothing while paused, and starts the pause when intervals.icu is busy', async () => {
    const t = setUp();
    t.fail('list', 'busy', 30 * MINUTE);
    expect(await t.check()).toEqual({ kind: 'offline' });
    t.works();
    t.state.now += 29 * MINUTE;
    expect(await t.check()).toEqual({ kind: 'offline' });
    expect(t.calls).toHaveLength(1);
    t.state.now += MINUTE;
    expect(await t.check()).toMatchObject({ kind: 'on' });
  });

  it('keeps what it read when the limit is reached halfway, and gets the rest later', async () => {
    const t = setUp([run(26), run(25), run(24)]);
    t.fail('curves i25', 'busy');
    expect(await t.check()).toEqual({ kind: 'offline' });
    expect(t.ids()).toEqual([['icu-i24']]);
    expect(t.calls).not.toContain('laps i26');
    await expect(t.pause.isOn()).resolves.toBe(true);
    expect(t.saved()).toMatchObject({ handled: ['i24'], tries: {} });
    t.works();
    t.state.now += 15 * MINUTE;
    await t.check();
    expect(t.ids()).toEqual([['icu-i24'], ['icu-i25', 'icu-i26']]);
  });

  it('stops when sending workouts reached the limit meanwhile', async () => {
    const t = setUp();
    t.onCall((call) => call.startsWith('laps') && t.pause.start());
    expect(await t.check()).toEqual({ kind: 'offline' });
    expect(t.calls).not.toContain('curves i26');
  });

  it.each(['offline', 'ended'] as const)('stops at %s, with what it read', async (reason) => {
    const t = setUp([run(26), run(25), run(24)]);
    t.fail('laps i25', reason);
    expect(await t.check()).toEqual({ kind: reason });
    expect(t.ids()).toEqual([['icu-i24']]);
    expect(t.calls).not.toContain('laps i26');
  });

  const track = [{ t: 5, d: 15 }];
  it.each([
    ['laps', 'failed', { steps: [], track }],
    ['laps', 'forbidden', { steps: [], track }],
    ['curves', 'failed', { steps: LAPS, track: [] }],
    ['laps and curves', 'failed', { steps: [], track: [] }],
  ] as const)(
    'one run whose %s are %s does not hold up the others, and comes in with the rest at the third try',
    async (parts, reason, details) => {
      const t = setUp([run(26), run(25)]);
      for (const part of parts.split(' and ')) t.fail(`${part} i25`, reason);
      expect(await t.check()).toEqual({ ...on, unread: 1 });
      expect(t.ids()).toEqual([['icu-i26']]);
      expect(t.saved()).toMatchObject({ tries: { i25: { count: 1, at: on.at } } });
      expect(t.runs.isDue()).toBe(false);
      t.state.now += 60 * MINUTE;
      expect(await t.check()).toMatchObject({ unread: 1 });
      expect(t.saved()).toMatchObject({ tries: { i25: { count: 2 } } });
      t.state.now += 60 * MINUTE;
      expect(await t.check()).toMatchObject({ kind: 'on', unread: 0 });
      expect(t.ids()).toEqual([['icu-i26'], ['icu-i25']]);
      expect(t.imported[1]).toMatchObject([{ distanceM: 6000, ...details }]);
      expect(t.saved()).toMatchObject({ tries: {}, handled: ['i26', 'i25'] });
    },
  );

  it('takes a run whose curves intervals.icu does not know as one without them', async () => {
    const t = setUp([run(26), run(25)]);
    t.state.unknown = 'i25';
    expect(await t.check()).toEqual(on);
    expect(t.imported).toMatchObject([
      [
        { steps: LAPS, track: [] },
        { steps: LAPS, track },
      ],
    ]);
    expect(t.saved()).toMatchObject({ tries: {} });
  });

  it('an outage does not use up the tries, however often the runner looks', async () => {
    const t = setUp([run(26), run(25)]);
    t.fail('laps', 'failed');
    for (let i = 0; i < 6; i++) {
      expect(await t.check()).toMatchObject({ kind: 'on', unread: 2 });
      t.state.now += 11 * MINUTE;
    }
    // Counted at 0 and 66 minutes
    expect(await t.check()).toMatchObject({ unread: 2 });
    expect(t.saved()).toMatchObject({ tries: { i25: { count: 2 }, i26: { count: 2 } } });
    t.works();
    expect(await t.check()).toMatchObject({ kind: 'on', unread: 0 });
    expect(t.imported).toMatchObject([[{ steps: LAPS }, { steps: LAPS }]]);
  });

  it('still knows after a new launch that a run could not be read', async () => {
    const t = setUp();
    t.fail('laps', 'failed');
    await t.check();
    expect(t.relaunch().last()).toEqual({ ...on, unread: 1 });
  });

  it('no longer counts a run as unread that came in another way', async () => {
    const t = setUp();
    t.fail('laps', 'failed');
    await t.check();
    t.state.known.add('icu-i26');
    expect(await t.check()).toEqual(on);
    expect(t.saved()).toMatchObject({ tries: {} });
  });

  it('comes in at once after its third try when only saving it failed', async () => {
    const tries = { i26: { count: 3, at: on.at } };
    const t = setUp([run(26)], JSON.stringify({ closed: false, handled: [], tries }));
    t.fail('laps', 'failed');
    expect(await t.check()).toEqual(on);
    expect(t.ids()).toEqual([['icu-i26']]);
  });

  it.each([
    ['only a count', 1, 2],
    ['a damaged time', { count: 1, at: 'x' }, 2],
    ['a time in the future', { count: 1, at: '2027-01-01T00:00:00.000Z' }, 2],
    ['a damaged count', { count: 'x', at: on.at }, 1],
    ['nothing useful', null, 1],
  ])('reads a noted try with %s', async (_, noted, count) => {
    const t = setUp(
      [run(26)],
      JSON.stringify({ closed: false, handled: [], tries: { i26: noted } }),
    );
    t.fail('laps', 'failed');
    expect(await t.check()).toEqual({ ...on, unread: 1 });
    expect(t.saved()).toMatchObject({ tries: { i26: { count, at: on.at } } });
  });

  it('says in the log what intervals.icu answered', async () => {
    const t = setUp([run(26), run(25)]);
    t.answers('laps i25', 503);
    t.answers('curves i26', 'unreadable');
    await t.check();
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['Could not read a run from intervals.icu: failed, IntervalsError 503'],
      ['Could not read a run from intervals.icu: failed, IntervalsError unreadable'],
    ]);
    t.answers('list', 422);
    await t.check();
    expect(vi.mocked(console.error).mock.calls).toEqual([
      ['Could not check intervals.icu for runs: IntervalsError 422'],
    ]);
  });

  it('says once per check how many entries make no sense, and why, without naming one', async () => {
    const bare = { indoor: false, analyzed: false };
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { start, ...noStart } = run(21);
    const t = setUp([
      garminStub(27),
      run(26),
      { ...run(25), source: 'STRAVA' },
      run(24, { type: 'Ride' }),
      { id: 'i23', ...bare },
      { id: 'i22', ...bare },
      noStart,
      bare,
    ]);
    await t.check();
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['Left out entries of intervals.icu that make no sense: source 2, start 1, id 1'],
    ]);
  });

  it('counts no try when the connection is lost after a part that failed', async () => {
    const t = setUp();
    t.fail('laps i26', 'failed');
    t.fail('curves i26', 'offline');
    expect(await t.check()).toEqual({ kind: 'offline' });
    expect(t.saved()).toMatchObject({ tries: {}, handled: [] });
  });

  it('a run of an absurd time does not hold up the others', async () => {
    const t = setUp([run(26), run(25, { elapsedS: 1e13 })]);
    t.fail('laps i25', 'failed');
    for (let i = 0; i < 3; i++) expect(await t.check()).toEqual(on);
    expect(t.ids()).toEqual([['icu-i26']]);
  });

  it('says that it could not note what it handled, without naming a run', async () => {
    const t = setUp();
    t.storage.setItem = () => false;
    expect(await t.check()).toEqual(on);
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['Could not save the state of the runs from intervals.icu'],
    ]);
  });

  it('logs only the name of an unexpected error', async () => {
    const t = setUp([run(26), run(25)]);
    t.breaks('laps i25');
    expect(await t.check()).toEqual({ ...on, unread: 1 });
    expect(t.ids()).toEqual([['icu-i26']]);
    const said = JSON.stringify([vi.mocked(console.warn).mock.calls]);
    expect(said).toContain('TypeError');
    expect(said).not.toContain('secret detail');
    expect(said).not.toContain('i25');
  });

  it('handles nothing when the runs could not be saved, so they come again', async () => {
    const t = setUp();
    t.state.importFails = true;
    expect(await t.check()).toEqual({ kind: 'failed' });
    expect(t.saved()).toMatchObject({ handled: [] });
    t.state.importFails = false;
    expect(await t.check()).toEqual(on);
    expect(t.ids()).toEqual([['icu-i26'], ['icu-i26']]);
  });
});

describe('a check that is not wanted any more', () => {
  it.each(['list', 'laps', 'curves'])('imports and notes nothing after the %s', async (at) => {
    const t = setUp([run(26), run(25)]);
    t.onCall((call) => {
      if (call.startsWith(at)) t.state.current = false;
    });
    expect(await t.check()).toBeUndefined();
    expect(t.imported).toEqual([]);
    expect(t.saved()).toBeNull();
    expect(t.calls).not.toContain('laps i26');
  });

  it('does not note a run the app holds either', async () => {
    const t = setUp();
    t.state.known.add('icu-i26');
    t.onCall(() => void (t.state.current = false));
    expect(await t.check()).toBeUndefined();
    expect(t.saved()).toBeNull();
  });

  it('still notes the runs that were saved by then', async () => {
    const t = setUp();
    t.onCall((call) => {
      if (call === 'import') t.state.current = false;
    });
    expect(await t.check()).toBeUndefined();
    expect(t.saved()).toMatchObject({ handled: ['i26'] });
    // The time would be taken for that of a check for the next account
    expect(t.runs.last()).toBeUndefined();
  });

  it('is asked again when the import comes to its turn, and then says nothing', async () => {
    const t = setUp();
    t.state.importFails = true;
    t.onCall((call) => {
      if (call !== 'import') return;
      expect(t.state.stillWanted?.()).toBe(true);
      t.state.current = false;
      expect(t.state.stillWanted?.()).toBe(false);
    });
    expect(await t.check()).toBeUndefined();
    expect(t.saved()).toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('says nothing of a request that failed', async () => {
    const t = setUp();
    t.fail('list', 'ended');
    t.onCall(() => void (t.state.current = false));
    expect(await t.check()).toBeUndefined();
  });
});

describe('Garmin closing', () => {
  it('shows when the newest Garmin entry is empty, while a COROS run still comes in', async () => {
    const t = setUp([garminStub(27), run(26), run(25, { source: 'GARMIN_CONNECT' })]);
    expect(await t.check()).toEqual({ ...on, closed: true });
    expect(t.ids()).toEqual([['icu-i25', 'icu-i26']]);
    expect(t.saved()).toMatchObject({
      closed: true,
      handled: ['i25', 'i26'],
    });
    expect(t.saved()?.['handled']).not.toContain('g27');
    expect(t.relaunch().last()).toEqual({ ...on, closed: true });
  });

  it('is over once a newer Garmin entry has its details, also of another sport', async () => {
    const ride = run(27, { source: 'GARMIN_CONNECT', type: 'Ride' });
    expect(await setUp([ride, garminStub(26)]).check()).toEqual(on);
  });
});

describe('the next check', () => {
  it('is due 15 minutes after the last one, or when that lies in the future', async () => {
    const t = setUp();
    expect(t.runs.last()).toBeUndefined();
    expect(t.runs.isDue()).toBe(true);
    await t.check();
    expect(t.runs.last()).toEqual(on);
    t.state.now += 15 * MINUTE - 1;
    expect(t.runs.isDue()).toBe(false);
    t.state.now += 1;
    expect(t.runs.isDue()).toBe(true);
    t.state.now = NOW - 1;
    expect(t.runs.isDue()).toBe(true);
  });
});

describe('forgetLast', () => {
  it('forgets when the last check was, and keeps the runs', async () => {
    const t = setUp();
    await t.check();
    expect(t.runs.isDue()).toBe(false);
    forgetLast(t.storage);
    expect(t.runs.isDue()).toBe(true);
    expect(t.runs.last()).toBeUndefined();
    expect(t.saved()).toMatchObject({ handled: ['i26'] });
  });

  it('writes nothing without a check', () => {
    const t = setUp();
    forgetLast(t.storage);
    expect(t.saved()).toBeNull();
  });
});

describe('forgetReplaced', () => {
  it('lets the runs come again, and leaves the others', async () => {
    const t = setUp([run(26), run(25)]);
    await t.check();
    forgetReplaced(t.storage, new Set(['icu-i26', 'health-1']));
    expect(t.saved()).toMatchObject({ checkedAt: on.at, handled: ['i25'] });
    t.state.known.clear();
    await t.relaunch().check(SINCE, () => true);
    expect(t.ids()).toEqual([['icu-i25', 'icu-i26'], ['icu-i26']]);
    expect(t.saved()).toMatchObject({ handled: ['i25', 'i26'] });
  });

  it.each(['laps', 'import'])('lets nothing be noted from then on: at the %s', async (at) => {
    const t = setUp([run(25), run(24)]);
    await t.check();
    // Held already but not noted yet, as after a download
    t.state.known.add('icu-i23');
    t.state.found = [run(26), run(25), run(24), run(23)];
    let goOn: () => void = () => undefined;
    t.onCall((call) => {
      if (call.startsWith(at)) goOn = forgetReplaced(t.storage, new Set(['icu-i25', 'icu-i23']));
    });
    await t.check();
    // i26 came in too late to be in the training that takes over
    expect(t.saved()?.['handled']).toEqual(['i24']);

    // It could not take over after all, so the app still holds them
    t.onCall(undefined);
    goOn();
    await t.check();
    expect(t.saved()?.['handled']).toEqual(['i24', 'i26', 'i25', 'i23']);
    expect(t.ids()).toEqual([['icu-i24', 'icu-i25'], ['icu-i26']]);
  });

  it('writes nothing when no run was handled', () => {
    const t = setUp();
    forgetReplaced(t.storage, new Set(['icu-i26']));
    expect(t.saved()).toBeNull();
  });
});
