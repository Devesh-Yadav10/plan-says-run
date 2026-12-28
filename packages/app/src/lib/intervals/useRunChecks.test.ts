import { act, renderHook } from '@testing-library/react';
import { textFor } from '@plansays/text';
import { checkDays, newChainState } from '@plansays/training';
import type { HealthConnectStatus, RunCheckStatus } from '@plansays/capacitor-watch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { healthConnected, healthStatus } from '../../test/healthConnectSync';
import { fixturePlans } from '../../test/plans';
import { holdStorage } from '../storage';
import type { Connection } from './sync';
import type { RunsState } from './useIntervalsRuns';
import { checksPause, useRunChecks } from './useRunChecks';

const platform = vi.hoisted(() => ({ name: 'android' }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return { ...actual, Capacitor: { ...actual.Capacitor, getPlatform: () => platform.name } };
});
const plugin = vi.hoisted(() => ({
  status: vi.fn(),
  setOffered: vi.fn(),
  requestNotifications: vi.fn(),
  openNotificationSettings: vi.fn(),
  setDays: vi.fn(),
  pausedUntil: vi.fn(),
  pause: vi.fn(),
  reset: vi.fn(),
  addListener: vi.fn(),
}));
vi.mock('@plansays/capacitor-watch', () => ({ RunChecks: plugin }));
const language = vi.hoisted(() => ({ code: 'en' as 'en' | 'de' }));
vi.mock('../text', () => ({ useText: () => textFor(language.code) }));

const plan = fixturePlans.benchmark;
const TODAY = plan.weeks[1]?.startDate;
if (TODAY === undefined) throw new Error('no second week');
const chain = newChainState(plan, 'c1');
const allowed = (): Connection => ({ name: 'Anna', settings: true, runsSince: '2026-12-01' });
const RUNS: RunsState = { kind: 'on', at: `${TODAY}T07:00:00Z`, closed: false, unread: 0 };
const NONE: readonly string[] = [];
const WORDS = { channel: 'Finished runs', title: 'Your run is here', body: 'How did it feel?' };

type Props = Parameters<typeof useRunChecks>[0];
const healthIs = (status: HealthConnectStatus | undefined, allowBackground = vi.fn()) => ({
  status,
  allowBackground,
});
const NO_HEALTH = healthIs(healthStatus());
const NO_RUNS: Props['stored'] = [];
const open = (over: Partial<Props> = {}) => {
  const initialProps: Props = {
    connection: allowed(),
    chain,
    waiting: NONE,
    enabled: true,
    unread: false,
    runs: RUNS,
    health: NO_HEALTH,
    stored: NO_RUNS,
    isChecking: () => false,
    check: vi.fn(),
    ...over,
  };
  const hook = renderHook((p: Props) => useRunChecks(p), { initialProps });
  return {
    ...hook,
    now: () => hook.result.current,
    set: (props: Partial<Props>) => hook.rerender({ ...initialProps, ...props }),
  };
};
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve))));
const comeBack = async () => {
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await settle();
};
type Sent = { since?: string; days: { date: string }[]; held: object[]; words: typeof WORDS };
const sent = () => plugin.setDays.mock.calls.map(([options]) => options as Sent);
const last = () => sent().at(-1);
const status = (notifications: RunCheckStatus['notifications'], offered = false, found = false) =>
  plugin.status.mockResolvedValue({ notifications, offered, found, phoneAsks: true });
const warnings = () => vi.mocked(console.warn).mock.calls;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T08:00:00`) });
  platform.name = 'android';
  language.code = 'en';
  for (const call of Object.values(plugin)) call.mockReset().mockResolvedValue(undefined);
  plugin.addListener.mockResolvedValue({ remove: vi.fn(async () => undefined) });
  status('on', true);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Health Connect', () => {
  const NOT_CONNECTED = { connection: undefined, runs: { kind: 'off' } } as const;
  const READING = healthIs(healthConnected({ background: 'on' }));
  const ASKS = healthIs(healthConnected());
  const both = { intervals: true, health: true };
  const onlyHealth = { intervals: false, health: true };

  it('gets the days without intervals.icu, and no first day for it', async () => {
    const t = open({ ...NOT_CONNECTED, health: READING });
    await settle();
    expect(sent()).toHaveLength(1);
    expect(last()?.days.length).toBeGreaterThan(0);
    expect(last()).not.toHaveProperty('since');
    expect(t.now()).toMatchObject({ notifications: 'on', looksAt: onlyHealth });
  });

  it('gets them beside intervals.icu', async () => {
    const t = open({ health: ASKS });
    await settle();
    expect(last()).toMatchObject({ since: '2026-12-01', held: [] });
    expect(t.now().looksAt).toEqual(both);
  });

  it.each<[string, RunsState]>([
    ['closed', { ...RUNS, closed: true }],
    ['ended', { kind: 'ended' }],
    ['notAllowed', { kind: 'notAllowed' }],
  ])('keeps the days when intervals.icu gives no more runs: %s', async (_, runs) => {
    status('ask', true);
    const t = open({ runs, health: ASKS });
    await settle();
    expect(last()?.days.length).toBeGreaterThan(0);
    expect(last()).not.toHaveProperty('since');
    expect(t.now()).toMatchObject({ notifications: 'ask', looksAt: onlyHealth });
  });

  it('keeps them when intervals.icu is disconnected, which stops at once', async () => {
    const t = open({ health: READING });
    await settle();
    act(() => t.now().stop());
    expect(sent()).toHaveLength(2);
    expect(last()?.days.length).toBeGreaterThan(0);
    expect(last()).not.toHaveProperty('since');
  });

  it.each<[string, Partial<Props>]>([
    ['the welcome', { enabled: false }],
    ['unread training', { unread: true }],
    [
      'a phone that never lets it look',
      { health: healthIs(healthConnected({ background: 'unavailable' })) },
    ],
  ])('gets no days: %s', async (_, props) => {
    status('ask');
    const t = open({ ...NOT_CONNECTED, health: ASKS, ...props });
    await settle();
    expect(last()?.days).toEqual([]);
    expect(t.now().asking).toBe(false);
  });

  it('waits until it is known, unless intervals.icu is enough', async () => {
    const unknown = healthIs(undefined);
    const t = open({ ...NOT_CONNECTED, health: unknown });
    await settle();
    expect(sent()).toEqual([]);
    t.set({ ...NOT_CONNECTED, health: READING });
    await settle();
    expect(last()?.days.length).toBeGreaterThan(0);
    t.unmount();
    plugin.setDays.mockClear();
    open({ health: unknown });
    await settle();
    expect(last()?.since).toBe('2026-12-01');
  });

  it.each<[string, Partial<Props>]>([
    ['is closed', { runs: { ...RUNS, closed: true } }],
    ['has ended', { runs: { kind: 'ended' } }],
    ['is not connected', NOT_CONNECTED],
  ])('leaves it to Android when it gives no answer and intervals.icu %s', async (_, props) => {
    status('ask');
    const t = open({ ...props, health: { ...healthIs(undefined), problem: 'failed' } });
    await settle();
    expect(sent()).toHaveLength(1);
    expect(last()?.days.length).toBeGreaterThan(0);
    expect(last()).not.toHaveProperty('since');
    expect(t.now()).toMatchObject({ asking: false, notifications: undefined });
    // The answer after all: not connected
    t.set({ ...props, health: NO_HEALTH });
    await settle();
    expect(last()?.days).toEqual([]);
  });

  it('keeps the days when intervals.icu is disconnected before it is known', async () => {
    const t = open({ health: healthIs(undefined) });
    await settle();
    act(() => t.now().stop());
    expect(last()?.days.length).toBeGreaterThan(0);
    expect(last()).not.toHaveProperty('since');
  });

  it('says which runs the app has, again after each import', async () => {
    const run = (date: string, hour: string) =>
      ({
        date,
        start: `${date}T${hour}:00:00Z`,
        end: `${date}T${hour}:30:00Z`,
      }) as Props['stored'][number];
    const old = run('2026-11-01', '07');
    const t = open({ health: READING, stored: [old] });
    await settle();
    expect(last()?.held).toEqual([]);
    t.set({ health: READING, stored: [run(TODAY, '06'), old] });
    await settle();
    expect(sent()).toHaveLength(2);
    expect(last()?.held).toEqual([
      { start: `${TODAY}T06:00:00.000Z`, end: `${TODAY}T06:30:00.000Z` },
    ]);
  });

  it('explains it by itself once, and names only what is on', async () => {
    status('ask');
    const t = open({ ...NOT_CONNECTED, health: ASKS });
    await settle();
    expect(t.now()).toMatchObject({
      asking: true,
      looksAt: onlyHealth,
      asks: { notifications: true, background: true },
    });
  });

  it('does not explain again when Health Connect is connected later', async () => {
    status('on', true);
    const t = open();
    await settle();
    t.set({ health: ASKS });
    await comeBack();
    expect(t.now()).toMatchObject({ asking: false, notifications: 'on', looksAt: both });
  });

  it('stays open while one of the two is on, and closes with the last', async () => {
    status('ask');
    const t = open({ health: ASKS });
    await settle();
    act(() => t.now().shown());
    t.set({ ...NOT_CONNECTED, health: ASKS });
    expect(t.now()).toMatchObject({ asking: true, looksAt: onlyHealth });
    t.set({ ...NOT_CONNECTED, health: NO_HEALTH });
    expect(t.now()).toMatchObject({ asking: false, notifications: undefined });
  });

  const answers = (notifications: 'on' | 'off') =>
    plugin.requestNotifications.mockResolvedValue({
      notifications,
      offered: true,
      found: false,
      phoneAsks: false,
    });

  it('asks for reading in the background after the notifications', async () => {
    status('ask');
    answers('on');
    const allowBackground = vi.fn(async () => {
      expect(plugin.requestNotifications).toHaveBeenCalledOnce();
    });
    const t = open({ ...NOT_CONNECTED, health: healthIs(healthConnected(), allowBackground) });
    await settle();
    await act(() => t.now().allow());
    expect(allowBackground).toHaveBeenCalledOnce();
    expect(t.now().asking).toBe(false);
  });

  it.each<[string, 'on' | 'off', HealthConnectStatus]>([
    ['the notifications were refused', 'off', healthConnected()],
    ['it may already', 'on', healthConnected({ background: 'on' })],
    ['this phone has no such permission', 'on', healthConnected({ background: 'unavailable' })],
    ['it is not connected', 'on', healthStatus()],
  ])('does not ask for it when %s', async (_, answer, healthNow) => {
    status('ask');
    answers(answer);
    const allowBackground = vi.fn();
    const t = open({ health: healthIs(healthNow, allowBackground) });
    await settle();
    await act(() => t.now().allow());
    expect(plugin.requestNotifications).toHaveBeenCalledOnce();
    expect(allowBackground).not.toHaveBeenCalled();
  });

  it('does not ask for it when asking for notifications failed', async () => {
    status('ask');
    plugin.requestNotifications.mockRejectedValue(new TypeError('private'));
    const allowBackground = vi.fn();
    const t = open({ health: healthIs(healthConnected(), allowBackground) });
    await settle();
    await act(() => t.now().allow());
    expect(allowBackground).not.toHaveBeenCalled();
  });

  it('leaves its runs to the import, also when a notification told about one', async () => {
    status('on', true, true);
    const check = vi.fn();
    open({ ...NOT_CONNECTED, health: READING, check });
    await settle();
    expect(check).not.toHaveBeenCalled();
  });
});

describe('the question the phone asks', () => {
  it.each([true, false])('says whether the phone itself asks next: %s', async (phoneAsks) => {
    plugin.status.mockResolvedValue({
      notifications: 'ask',
      offered: false,
      found: false,
      phoneAsks,
    });
    const t = open();
    await settle();
    expect(t.now().asks).toEqual({ notifications: phoneAsks, background: false });
  });
});

describe('handing over the days', () => {
  it('hands over the days to check and the words on start', async () => {
    open();
    await settle();
    const days = checkDays(chain, TODAY, NONE).map(({ date, least }) => ({ date, ...least }));
    expect(days.length).toBeGreaterThan(0);
    expect(sent()).toEqual([{ since: '2026-12-01', days, held: [], words: WORDS }]);
  });

  it('hands over again on each return, and not for the same days alone', async () => {
    const t = open();
    await settle();
    t.set({ chain: { ...chain } });
    await settle();
    expect(sent()).toHaveLength(1);
    await comeBack();
    expect(sent()).toHaveLength(2);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await comeBack();
    expect(sent()).toHaveLength(2);
  });

  it('hands over when the days, the words or the connection change', async () => {
    const t = open();
    await settle();
    const first = checkDays(chain, TODAY, NONE)[0]?.date;
    const session = plan.weeks
      .flatMap((w) => w.sessions)
      .find((s) => s.kind === 'run' && checkDays(chain, TODAY, [s.id])[0]?.date !== first);
    if (session === undefined) throw new Error('no session to check');
    const waiting = [session.id];
    t.set({ waiting });
    await settle();
    expect(sent()).toHaveLength(2);
    expect(last()?.days.map((d) => d.date)).not.toContain(first);
    const connection = { ...allowed(), runsSince: '2026-12-05' };
    t.set({ waiting, connection });
    await settle();
    expect(last()?.since).toBe('2026-12-05');
    t.set({ waiting, connection: { ...connection } });
    await settle();
    expect(sent()).toHaveLength(4);
    language.code = 'de';
    t.set({ waiting, connection });
    await settle();
    expect(last()?.words).toEqual({
      channel: 'Beendete Läufe',
      title: 'Dein Lauf ist da',
      body: 'Wie hat es sich angefühlt?',
    });
  });

  it('leaves out the days that are over once it is a new day', async () => {
    open();
    await settle();
    vi.setSystemTime(new Date('2027-01-05T08:00:00'));
    await comeBack();
    expect(last()?.days.every((d) => d.date >= '2027-01-05')).toBe(true);
  });

  it.each<[string, Partial<Props>]>([
    ['not connected', { connection: undefined, runs: { kind: 'off' } }],
    ['finished runs not allowed', { connection: { name: 'Anna', settings: true } }],
    ['the welcome', { enabled: false }],
    ['unread training', { unread: true }],
    ['the access ended', { runs: { kind: 'ended' } }],
    ['no longer allowed', { runs: { kind: 'notAllowed' } }],
    ['closed by Garmin', { runs: { ...RUNS, closed: true } }],
    ['no plan', { chain: undefined }],
  ])('hands over no days and does not ask: %s', async (_, props) => {
    status('ask');
    const t = open(props);
    await settle();
    expect(sent()).toHaveLength(1);
    expect(last()).toMatchObject({ days: [], words: WORDS });
    expect(t.now().asking).toBe(false);
  });

  it('stops at once, also while an earlier hand-over runs', async () => {
    let answer: () => void = () => undefined;
    plugin.setDays.mockReturnValueOnce(new Promise<void>((resolve) => (answer = resolve)));
    const t = open();
    t.now().stop();
    expect(sent()).toHaveLength(2);
    expect(last()?.days).toEqual([]);
    answer();
    await settle();
    expect(last()?.days).toEqual([]);
  });

  it('hands over nothing while the storage is on hold', async () => {
    const hold = holdStorage();
    try {
      const t = open();
      await comeBack();
      t.now().stop();
      expect(plugin.setDays).not.toHaveBeenCalled();
    } finally {
      hold.release();
    }
    await comeBack();
    expect(sent()).toHaveLength(1);
  });

  it('tries again on the next return after a failure, and logs only its name', async () => {
    plugin.setDays.mockRejectedValueOnce(new TypeError('private details'));
    open();
    await settle();
    expect(warnings()).toEqual([['Could not hand over the days to check: TypeError']]);
    await comeBack();
    expect(sent()).toHaveLength(2);
    expect(warnings()).toHaveLength(1);
  });
});

describe('while a check for runs is under way', () => {
  const CHECKING: RunsState = { kind: 'checking' };
  const CLOSED: RunsState = { ...RUNS, closed: true };
  const connection = allowed();
  const daysSent = () => sent().map(({ days }) => days.length > 0);

  it.each<[string, RunsState]>([
    ['closed', CLOSED],
    ['ended', { kind: 'ended' }],
    ['notAllowed', { kind: 'notAllowed' }],
  ])('keeps to it that the connection is over: %s', async (_, over) => {
    status('ask');
    const t = open({ connection, runs: CHECKING });
    const looks: unknown[] = [];
    const look = async (runs: RunsState) => {
      t.set({ connection, runs });
      await settle();
      looks.push([t.now().asking, t.now().notifications]);
    };
    await look(CHECKING);
    expect(sent()).toEqual([]);
    for (const runs of [over, CHECKING, { kind: 'offline' } as const, CHECKING, over]) {
      await look(runs);
    }
    expect(looks).toEqual(Array(6).fill([false, undefined]));
    expect(daysSent()).toEqual([false]);
  });

  it('hands over and explains only once the check found the connection fine', async () => {
    status('ask');
    const t = open({ connection, runs: CHECKING });
    await comeBack();
    expect(sent()).toEqual([]);
    expect(t.now()).toMatchObject({ asking: false, notifications: undefined });
    t.set({ connection, runs: RUNS });
    await settle();
    expect(daysSent()).toEqual([true]);
    expect(t.now()).toMatchObject({ asking: true, notifications: 'ask' });
    act(() => t.now().shown());
    t.set({ connection, runs: CHECKING });
    await settle();
    expect(daysSent()).toEqual([true]);
    expect(t.now()).toMatchObject({ asking: true, notifications: 'ask' });
  });

  it.each(['offline', 'failed'] as const)(
    'takes a first check without an answer for fine: %s',
    async (kind) => {
      const t = open({ connection, runs: CHECKING });
      for (const runs of [{ kind }, CHECKING, { kind }]) {
        t.set({ connection, runs });
        await settle();
      }
      expect(daysSent()).toEqual([true]);
      t.set({ connection, runs: CLOSED });
      await settle();
      expect(daysSent()).toEqual([true, false]);
    },
  );

  it('closes the sheet for good when the connection turns out to be over', async () => {
    status('ask');
    const t = open({ connection });
    await settle();
    act(() => t.now().shown());
    expect(t.now().asking).toBe(true);
    for (const runs of [CLOSED, CHECKING, RUNS]) {
      t.set({ connection, runs });
      await settle();
    }
    expect(t.now()).toMatchObject({ asking: false, notifications: 'ask' });
  });

  it('closes the sheet when the connection goes away', async () => {
    status('ask');
    const t = open({ connection });
    await settle();
    act(() => t.now().shown());
    t.set({ connection: undefined, runs: { kind: 'off' } });
    t.set({ connection: allowed() });
    expect(t.now()).toMatchObject({ asking: false, notifications: 'ask' });
  });

  it('begins anew with a new connection, and still stops at once', async () => {
    const t = open({ connection, runs: CLOSED });
    await settle();
    const next = allowed();
    t.set({ connection: next, runs: CHECKING });
    await settle();
    expect(daysSent()).toEqual([false]);
    act(() => t.now().stop());
    expect(daysSent()).toEqual([false, false]);
    t.set({ connection: next, runs: RUNS });
    await settle();
    expect(daysSent()).toEqual([false, false, true]);
  });

  it('hands over no days once disconnected during the check', async () => {
    const t = open({ connection, runs: CHECKING });
    t.set({ connection: undefined, runs: { kind: 'off' } });
    await settle();
    expect(daysSent()).toEqual([false]);
  });
});

describe('the notification', () => {
  it('explains it once, and marks that when it shows', async () => {
    status('ask');
    const t = open();
    expect(t.now()).toMatchObject({ notifications: undefined, asking: false });
    await settle();
    expect(t.now()).toMatchObject({ notifications: 'ask', asking: true });
    expect(plugin.setOffered).not.toHaveBeenCalled();
    act(() => t.now().shown());
    expect(plugin.setOffered).toHaveBeenCalledOnce();
    // The phone says so from now on; the sheet that is open stays
    status('ask', true);
    await comeBack();
    expect(t.now().asking).toBe(true);
    act(() => t.now().notNow());
    expect(t.now().asking).toBe(false);
    expect(plugin.requestNotifications).not.toHaveBeenCalled();
    t.unmount();
    const again = open();
    await settle();
    expect(again.now()).toMatchObject({ notifications: 'ask', asking: false });
  });

  it('does not come back after Not now when that could not be marked', async () => {
    status('ask');
    plugin.setOffered.mockRejectedValue(new TypeError('private details'));
    const t = open();
    await settle();
    act(() => t.now().shown());
    act(() => t.now().notNow());
    await comeBack();
    expect(t.now().asking).toBe(false);
    expect(warnings()).toEqual([['Could not mark the notification as explained: TypeError']]);
  });

  it('waits until there is a day to check', async () => {
    status('ask');
    const t = open({ chain: undefined });
    await settle();
    expect(t.now().asking).toBe(false);
    t.set({ chain });
    expect(t.now().asking).toBe(true);
  });

  it.each(['on', 'off'] as const)('explains nothing when they are %s', async (notifications) => {
    status(notifications);
    const t = open();
    await settle();
    expect(t.now()).toMatchObject({ notifications, asking: false });
  });

  it.each([false, true])('explains it again from the page, unread: %s', async (unread) => {
    status('ask', true);
    const t = open({ unread });
    await settle();
    expect(t.now().asking).toBe(false);
    act(() => t.now().explain());
    expect(t.now().asking).toBe(true);
  });

  it.each(['on', 'off'] as const)('asks the phone, and hands over again: %s', async (answer) => {
    status('ask');
    plugin.requestNotifications.mockResolvedValue({
      notifications: answer,
      offered: true,
      found: false,
      phoneAsks: true,
    });
    const t = open();
    await settle();
    await act(() => t.now().allow());
    expect(plugin.requestNotifications).toHaveBeenCalledOnce();
    expect(t.now()).toMatchObject({ notifications: answer, asking: false });
    expect(sent()).toHaveLength(2);
  });

  it('keeps the answer when a status read before it comes later', async () => {
    status('ask');
    const t = open();
    await settle();
    let late: (s: RunCheckStatus) => void = () => undefined;
    plugin.status.mockReturnValueOnce(new Promise((resolve) => (late = resolve)));
    await comeBack();
    plugin.requestNotifications.mockResolvedValue({
      notifications: 'off',
      offered: true,
      found: false,
      phoneAsks: true,
    });
    await act(() => t.now().allow());
    late({ notifications: 'ask', offered: true, found: false, phoneAsks: true });
    await settle();
    expect(t.now().notifications).toBe('off');
  });

  it("reads it again when the runner comes back from Android's settings", async () => {
    status('off', true);
    const t = open();
    await settle();
    act(() => t.now().openSettings());
    expect(plugin.openNotificationSettings).toHaveBeenCalledOnce();
    status('on', true);
    await comeBack();
    expect(t.now().notifications).toBe('on');
  });

  it('goes on when no call works, and logs only names', async () => {
    for (const call of Object.values(plugin)) call.mockRejectedValue(new TypeError('private'));
    const t = open();
    await settle();
    await act(() => t.now().allow());
    act(() => t.now().openSettings());
    await settle();
    expect(t.now()).toMatchObject({ notifications: undefined, asking: false });
    expect(warnings().length).toBeGreaterThan(3);
    for (const args of warnings()) expect(args).toEqual([expect.stringMatching(/: TypeError$/)]);
  });
});

describe('a run the notification told about', () => {
  const found = () => status('on', true, true);

  it('is fetched on start and on each return, once for each', async () => {
    found();
    const check = vi.fn();
    const connection = allowed();
    const t = open({ connection, check });
    await settle();
    expect(check).toHaveBeenCalledOnce();
    t.set({ connection, check, runs: { kind: 'checking' } });
    t.set({ connection, check });
    await settle();
    expect(check).toHaveBeenCalledOnce();
    await comeBack();
    expect(check).toHaveBeenCalledTimes(2);
    status('on', true);
    await comeBack();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('is left to a check that the start or the return began, also once that is done', async () => {
    found();
    const check = vi.fn();
    let checking = true;
    const t = open({ check, isChecking: () => checking });
    checking = false;
    await settle();
    expect(check).not.toHaveBeenCalled();
    checking = true;
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    checking = false;
    await settle();
    expect(check).not.toHaveBeenCalled();
    t.unmount();
  });

  it('is left to a check that began before the phone answered', async () => {
    found();
    const check = vi.fn();
    let checking = false;
    open({ check, isChecking: () => checking });
    checking = true;
    await settle();
    expect(check).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Props>]>([
    ['not connected', { connection: undefined, runs: { kind: 'off' } }],
    ['the access ended', { runs: { kind: 'ended' } }],
    ['closed by Garmin', { runs: { ...RUNS, closed: true } }],
    ['not known yet', { runs: { kind: 'checking' } }],
  ])('is not fetched unless the connection is fine: %s', async (_, props) => {
    found();
    const check = vi.fn();
    open({ ...props, check });
    await settle();
    expect(check).not.toHaveBeenCalled();
  });
});

describe('a tap on the notification', () => {
  const tap = async (date: string) => {
    window.location.hash = '#/settings';
    open();
    await settle();
    const [event, listener] = plugin.addListener.mock.calls[0] as [
      string,
      (data: { date: string }) => void,
    ];
    expect(event).toBe('noticeTap');
    act(() => listener({ date }));
  };

  it('opens Today of that day', async () => {
    await tap('2026-12-09');
    expect(window.location.hash).toBe('#/today?date=2026-12-09');
  });

  it.each(['2026-02-30', '', 'x&y'])('ignores what is no date: %s', async (date) => {
    await tap(date);
    expect(window.location.hash).toBe('#/settings');
    expect(warnings()).toEqual([['Ignoring a notification without a valid date']]);
  });

  it('is not listened for once the app is gone', async () => {
    const remove = vi.fn(async () => undefined);
    plugin.addListener.mockResolvedValue({ remove });
    open().unmount();
    await settle();
    expect(remove).toHaveBeenCalledOnce();
  });
});

it.each(['ios', 'web'])('calls nothing on %s', async (name) => {
  platform.name = name;
  const check = vi.fn();
  const t = open({ check });
  await comeBack();
  act(() => t.now().explain());
  act(() => t.now().shown());
  act(() => t.now().stop());
  act(() => t.now().openSettings());
  await act(() => t.now().allow());
  expect(t.now()).toMatchObject({ notifications: undefined, asking: false });
  for (const call of [check, ...Object.values(plugin)]) expect(call).not.toHaveBeenCalled();
});

it('shares the pause with the background check', async () => {
  plugin.pausedUntil.mockResolvedValue({ until: 42 });
  expect(await checksPause.read()).toBe(42);
  await checksPause.write(43);
  expect(plugin.pause).toHaveBeenCalledExactlyOnceWith({ until: 43 });
});
