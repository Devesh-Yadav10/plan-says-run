import { Capacitor } from '@capacitor/core';
import type { HealthConnectStatus } from '@plansays/capacitor-watch';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PastState } from '../lib/intervals/usePastRuns';
import type { RunChecksState } from '../lib/intervals/useRunChecks';
import type { RunsState } from '../lib/intervals/useIntervalsRuns';
import type { GarminState, GarminSync } from '../lib/intervals/useIntervalsSync';
import { garminSync } from '../test/garminSync';
import { healthConnected, healthStatus } from '../test/healthConnectSync';
import { pastSync } from '../test/pastSync';
import { runChecks } from '../test/runChecks';
import { runsSync } from '../test/runsSync';
import { SettingsGarmin } from './SettingsGarmin';

const show = (
  overrides: Partial<GarminSync> = {},
  state: RunsState = { kind: 'off' },
  pastState: PastState = { kind: 'off' },
  notifications?: RunChecksState['notifications'],
  healthConnect?: HealthConnectStatus,
) => {
  const garmin = garminSync(overrides);
  const runs = runsSync({ state });
  const past = pastSync({ state: pastState });
  const checks = runChecks({ notifications });
  const { container } = render(
    <SettingsGarmin
      date="2026-12-15"
      garmin={garmin}
      runs={runs}
      past={past}
      checks={checks}
      healthConnect={healthConnect}
    />,
  );
  return { garmin, runs, past, checks, container };
};
const on = (over: Partial<Extract<GarminState, { kind: 'on' }>> = {}): GarminState => ({
  kind: 'on',
  sent: 6,
  refused: 0,
  unsent: 0,
  wrote: false,
  checking: false,
  watch: 'on',
  noThreshold: false,
  ...over,
});
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

afterEach(cleanup);

describe('SettingsGarmin before connecting', () => {
  it('is titled Garmin, COROS and Suunto and goes back to Settings', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Garmin, COROS and Suunto');
    expect(screen.getByRole('link', { name: 'Back to Settings' }).getAttribute('href')).toBe(
      '#/settings?date=2026-12-15',
    );
  });

  it('checks every part at once when it opens, and not at every change', () => {
    const { check } = garminSync();
    const { check: checkRuns } = runsSync();
    const { check: checkPast } = pastSync();
    const page = (name?: string) => (
      <SettingsGarmin
        date="2026-12-15"
        healthConnect={undefined}
        garmin={garminSync({ check, name })}
        runs={runsSync({ check: checkRuns })}
        past={pastSync({ check: checkPast })}
        checks={runChecks()}
      />
    );
    const { rerender } = render(page());
    rerender(page('Anna'));
    expect(checkPast).toHaveBeenCalledOnce();
    expect(check).toHaveBeenCalledOnce();
    expect(checkRuns).toHaveBeenCalledOnce();
  });

  it('has no part for finished runs yet', () => {
    show();
    expect(screen.queryByRole('region', { name: 'Finished runs' })).toBeNull();
  });

  it('says what is sent and connects', () => {
    const { garmin } = show();
    expect(screen.getByText(/^Your planned runs go to intervals\.icu, a free/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^2\. Connect intervals\.icu/ }));
    expect(garmin.connect).toHaveBeenCalledOnce();
  });

  it('first leads to where a watch is linked at intervals.icu', () => {
    show();
    const link = screen.getByRole('link', { name: /^1\. Link your watch at intervals\.icu/ });
    expect(link.getAttribute('href')).toBe('https://intervals.icu/settings/connections');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('waits while it connects', () => {
    show({ connecting: true });
    expect(button('Connecting…').disabled).toBe(true);
  });

  it.each<[Partial<GarminSync>, string]>([
    [{ problem: 'noSignIn' }, "The sign-in didn't finish. Try again."],
    [{ removal: 'pending' }, 'Removing your runs from intervals.icu…'],
    [
      { removal: 'left' },
      'Runs of the next 14 days may still be in intervals.icu. You can delete them there.',
    ],
    [
      { removal: 'offline' },
      "Couldn't remove your runs from intervals.icu. Plan Says Run will try again the next time you open it.",
    ],
  ])('says how the last connect or disconnect went: %o', (over, said) => {
    show(over);
    expect(screen.getByText(said)).toBeTruthy();
  });
});

describe('SettingsGarmin while connected', () => {
  it.each<[GarminState, string, string | undefined, string | undefined]>([
    [on(), 'Up to date', '6 runs sent', 'good'],
    [on({ sent: 0 }), 'Up to date', 'No runs in the next 14 days', 'good'],
    [{ kind: 'updating' }, 'Updating…', undefined, undefined],
    [on({ checking: true }), '6 runs sent', 'Checking whether they reach your watch…', undefined],
    [
      on({ unsent: 1 }),
      "1 run couldn't be sent",
      'The other runs are up to date. Plan Says Run will try again the next time you open it.',
      'warn',
    ],
    [
      { kind: 'failed' },
      "Couldn't update your runs",
      'Plan Says Run will try again the next time you open it.',
      'warn',
    ],
    [
      on({ watch: 'uploadOff' }),
      'Upload is turned off',
      'In intervals.icu, under "Settings", "Connections", tick "Upload planned workouts" for your watch.',
      'warn',
    ],
    [
      on({ watch: 'unknown' }),
      '6 runs sent',
      "Plan Says Run can't check whether they reach your watch.",
      'warn',
    ],
    [
      on({ watch: 'none', refused: 1, noThreshold: true }),
      'No watch connected',
      'In intervals.icu, under "Settings", "Connections", tick "Upload planned workouts" for Garmin, COROS or Suunto and allow it.',
      'warn',
    ],
    [
      on({ refused: 2 }),
      "2 runs didn't reach your watch",
      'Garmin, COROS or Suunto refused them. The other runs are up to date.',
      'warn',
    ],
    [
      { kind: 'offline' },
      "Can't reach intervals.icu",
      'Plan Says Run will try again the next time you open it.',
      'warn',
    ],
    [
      { kind: 'ended' },
      'Access ended',
      "Your runs aren't being updated. Connect again to go on.",
      'off',
    ],
  ])('says how it stands: %o', (state, title, sub, tone) => {
    const { container } = show({ name: 'Anna', state });
    expect(screen.getByText('Connected as Anna')).toBeTruthy();
    expect(screen.getByText(title)).toBeTruthy();
    if (sub !== undefined) expect(screen.getByText(sub)).toBeTruthy();
    expect(container.querySelector('.status-dot')?.getAttribute('data-tone') ?? undefined).toBe(
      tone,
    );
  });

  it.each([
    [{ watch: 'none' }, 'https://intervals.icu/settings/connections'],
    [{ watch: 'uploadOff' }, 'https://intervals.icu/settings/connections'],
    [{ noThreshold: true }, 'https://intervals.icu/settings'],
  ] as const)(
    'leads to the settings of intervals.icu for what is changed there: %o',
    (over, address) => {
      show({ name: 'Anna', state: on(over) });
      const link = screen.getByRole('link', { name: 'Open intervals.icu settings' });
      expect(link.getAttribute('href')).toBe(address);
      expect(link.getAttribute('target')).toBe('_blank');
    },
  );

  it('connects again after the access ended', () => {
    const { garmin } = show({ name: 'Anna', state: { kind: 'ended' } });
    fireEvent.click(button('Connect again'));
    expect(garmin.connect).toHaveBeenCalledOnce();
  });

  it('says what a disconnect removes before it does', () => {
    const { garmin } = show({ name: 'Anna', state: on() });
    fireEvent.click(button('Disconnect'));
    expect(garmin.disconnect).not.toHaveBeenCalled();
    const sheet = screen.getByRole('dialog', { name: 'Disconnect intervals.icu?' });
    expect(sheet.textContent).toContain('Workouts it did not add stay.');
    const confirm = [...sheet.querySelectorAll('button')].find(
      (b) => b.textContent === 'Disconnect',
    );
    if (!confirm) throw new Error('no button to confirm');
    fireEvent.click(confirm);
    expect(garmin.disconnect).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('offers to connect again first when the access ended, as the runs would stay', () => {
    const { garmin } = show({ name: 'Anna', state: { kind: 'ended' } });
    fireEvent.click(button('Disconnect'));
    expect(screen.getByRole('dialog').textContent).toContain('To have them removed');
    fireEvent.click(button('Disconnect anyway'));
    expect(garmin.disconnect).toHaveBeenCalledOnce();
    expect(garmin.connect).not.toHaveBeenCalled();
  });
});

describe('the finished runs on SettingsGarmin', () => {
  const ALLOWED =
    'New runs from your watch come in when you open Plan Says Run, and mark their planned session as done. This is experimental.';
  const NOT_ALLOWED = /can mark their planned session as done, with the paces of your reps\./;
  const AGAIN = 'Plan Says Run will try again the next time you open it.';
  const BY_HAND = 'Mark your runs as done by hand for now.';
  const CLOSED = 'Garmin no longer shares your runs this way';
  const part = () => within(screen.getByRole('region', { name: 'Finished runs' }));
  const dot = () =>
    screen
      .getByRole('region', { name: 'Finished runs' })
      .querySelector('.status-dot')
      ?.getAttribute('data-tone') ?? undefined;
  const checked = (at: Date, closed = false, unread = 0): RunsState => ({
    kind: 'on',
    at: at.toISOString(),
    closed,
    unread,
  });

  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T15:00:00') }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each<[RunsState, string, string | undefined, string | undefined]>([
    [{ kind: 'checking' }, 'Checking for new runs…', undefined, undefined],
    [checked(new Date('2026-12-15T14:05:00')), 'On', 'Last checked today at 14:05', 'good'],
    [checked(new Date('2026-12-14T09:30:00')), 'On', 'Last checked on 14 Dec at 09:30', 'good'],
    [
      checked(new Date('2026-12-15T14:05:00'), false, 1),
      'On',
      "1 run couldn't be read yet. Plan Says Run will try again. Last checked today at 14:05",
      'warn',
    ],
    [{ kind: 'offline' }, "Can't reach intervals.icu", AGAIN, 'warn'],
    [{ kind: 'failed' }, "Couldn't get your runs", AGAIN, 'warn'],
    [
      { kind: 'unreadable' },
      "Isn't being updated",
      "Some of your saved training couldn't be read. Close Plan Says Run and open it again, or start a new plan.",
      'warn',
    ],
  ])('says how it stands: %o', (state, title, sub, tone) => {
    show({ name: 'Anna', state: on() }, state);
    expect(part().getByText(title)).toBeTruthy();
    if (sub !== undefined) expect(part().getByText(sub)).toBeTruthy();
    expect(dot()).toBe(tone);
    expect(part().getByText(ALLOWED)).toBeTruthy();
    expect(part().queryByRole('button')).toBeNull();
  });

  it.each([
    [
      'ios',
      'Turn on saving to Apple Health in the Garmin Connect app, and Plan Says Run gets them from there.',
    ],
    ['android', BY_HAND],
  ])('says what to do once Garmin no longer shares them: %s', (platform, sub) => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform);
    show({ name: 'Anna', state: on() }, checked(new Date(), true));
    expect(part().getByText(CLOSED)).toBeTruthy();
    expect(part().getByText(sub)).toBeTruthy();
    expect(part().queryByText(/^Last checked/)).toBeNull();
    expect(part().queryByText(ALLOWED)).toBeNull();
    expect(dot()).toBe('warn');
  });

  const OFFER =
    'Connect Health Connect in Settings, and the runs may come in from there, if the Garmin Connect app shares them with it. Until then, mark them as done by hand.';
  it.each([
    ['is not connected', healthStatus(), OFFER],
    ['has to be installed', healthStatus({ phone: 'install' }), OFFER],
    [
      'is connected',
      healthConnected(),
      'Health Connect is connected, so the runs may come in from there, if the Garmin Connect app shares them with it. Until then, mark them as done by hand.',
    ],
    ['is not available', healthStatus({ phone: 'unavailable' }), BY_HAND],
  ])('says what to do then while Health Connect %s', (_, status, sub) => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    show(
      { name: 'Anna', state: on() },
      checked(new Date(), true),
      { kind: 'off' },
      undefined,
      status,
    );
    expect(part().getByText(sub)).toBeTruthy();
  });

  it('says that the access ended, and nothing of new runs coming in', () => {
    show({ name: 'Anna', state: on() }, { kind: 'ended' });
    expect(part().getByText('Access ended')).toBeTruthy();
    expect(part().getByText('Connect again to get your new runs.')).toBeTruthy();
    expect(dot()).toBe('off');
    expect(part().queryByText(ALLOWED)).toBeNull();
  });

  it('looks at the sending once more, and only once, when only the runs ended', () => {
    const { check } = garminSync();
    const page = (state: GarminState, runs: RunsState) => (
      <SettingsGarmin
        date="2026-12-15"
        healthConnect={undefined}
        garmin={garminSync({ name: 'Anna', state, check })}
        runs={runsSync({ state: runs })}
        past={pastSync()}
        checks={runChecks()}
      />
    );
    const { rerender } = render(page(on(), { kind: 'checking' }));
    expect(check).toHaveBeenCalledTimes(1);
    rerender(page(on(), { kind: 'ended' }));
    expect(check).toHaveBeenCalledTimes(2);
    rerender(page(on({ sent: 5 }), { kind: 'ended' }));
    rerender(page({ kind: 'offline' }, { kind: 'ended' }));
    rerender(page({ kind: 'ended' }, { kind: 'ended' }));
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('does not look at the sending again when its access ended first', () => {
    const { garmin } = show({ name: 'Anna', state: { kind: 'ended' } }, { kind: 'ended' });
    expect(garmin.check).toHaveBeenCalledOnce();
  });

  it('offers to get them, which signs in once more, while they are not allowed', () => {
    const { garmin } = show({ name: 'Anna', state: on() }, { kind: 'notAllowed' });
    expect(part().getByText(NOT_ALLOWED)).toBeTruthy();
    expect(part().queryByText(ALLOWED)).toBeNull();
    expect(dot()).toBeUndefined();
    fireEvent.click(part().getByRole('button', { name: /^Get your finished runs/ }));
    expect(garmin.connect).toHaveBeenCalledOnce();
  });

  it('waits while it signs in', () => {
    show({ name: 'Anna', state: on(), connecting: true }, { kind: 'notAllowed' });
    expect(part().getByRole<HTMLButtonElement>('button', { name: 'Connecting…' }).disabled).toBe(
      true,
    );
  });

  it('says beside the offer, and only there, how that sign-in failed', () => {
    show({ name: 'Anna', state: on(), problem: 'noSignIn' }, { kind: 'notAllowed' });
    expect(screen.getAllByText(/The sign-in didn't finish\./)).toHaveLength(1);
    expect(part().getByRole('status').textContent).toMatch(/^The sign-in didn't finish\./);
  });

  it('connects again only in the part that sends', () => {
    show({ name: 'Anna', state: { kind: 'ended' }, problem: 'noSignIn' }, { kind: 'ended' });
    expect(screen.getAllByRole('button', { name: 'Connect again' })).toHaveLength(1);
    expect(part().queryByText(/The sign-in didn't finish\./)).toBeNull();
    expect(screen.getByText(/The sign-in didn't finish\./)).toBeTruthy();
  });
});

describe('the notification after a run on SettingsGarmin', () => {
  const RUNS = { kind: 'on', at: '2026-12-15T14:05:00', closed: false, unread: 0 } as const;
  const LOOKS =
    "On days with a hard run, Plan Says Run also looks at intervals.icu while it's closed, at most twice a day.";
  const showWith = (
    notifications: RunChecksState['notifications'],
    state: RunsState = RUNS,
  ): RunChecksState => show({ name: 'Anna', state: on() }, state, undefined, notifications).checks;
  const ROW = /otification/;

  it('says that it is on, with nothing to tap', () => {
    showWith('on');
    expect(screen.getByText('Notification after a run')).toBeTruthy();
    expect(screen.getByText(LOOKS)).toBeTruthy();
    expect(screen.queryByRole('button', { name: ROW })).toBeNull();
  });

  it('explains it before Android asks', () => {
    const checks = showWith('ask');
    fireEvent.click(button(`Get a notification after a run ${LOOKS}`));
    expect(checks.explain).toHaveBeenCalledOnce();
    expect(checks.allow).not.toHaveBeenCalled();
  });

  it("opens Android's settings once notifications are off", () => {
    const checks = showWith('off');
    fireEvent.click(
      button(
        "Notifications are off Plan Says Run looks for new runs only when you open it. Tap to allow notifications in Android's settings.",
      ),
    );
    expect(checks.openSettings).toHaveBeenCalledOnce();
  });

  it.each<[string, RunChecksState['notifications'], RunsState]>([
    ['not on this device, or the connection is over', undefined, RUNS],
    ['not allowed', 'ask', { kind: 'notAllowed' }],
  ])('is left out: %s', (_, notifications, state) => {
    showWith(notifications, state);
    expect(screen.queryByText(ROW)).toBeNull();
  });

  it('is left out when only Health Connect is looked at', () => {
    render(
      <SettingsGarmin
        date="2026-12-15"
        healthConnect={undefined}
        garmin={garminSync({ name: 'Anna', state: on() })}
        runs={runsSync({ state: RUNS })}
        past={pastSync()}
        checks={runChecks({
          notifications: 'on',
          looksAt: { intervals: false, health: true },
        })}
      />,
    );
    expect(screen.queryByText(ROW)).toBeNull();
  });

  it('keeps the focus when it is allowed, and gives it back to nothing else', () => {
    const page = (notifications: RunChecksState['notifications']) => (
      <SettingsGarmin
        date="2026-12-15"
        healthConnect={undefined}
        garmin={garminSync({ name: 'Anna', state: on() })}
        runs={runsSync({ state: RUNS })}
        past={pastSync()}
        checks={runChecks({ notifications })}
      />
    );
    const { rerender } = render(page('ask'));
    screen.getByRole('button', { name: ROW }).focus();
    rerender(page('on'));
    expect(document.activeElement?.textContent).toMatch(/^Notification after a run/);
    const elsewhere = button('Disconnect');
    elsewhere.focus();
    rerender(page('off'));
    expect(document.activeElement).toBe(elsewhere);
  });
});

describe('the past runs on SettingsGarmin', () => {
  const LEFT_OUT = 'Some Garmin activities were left out, as Garmin no longer shares them.';
  const AGAIN = 'Tap to try again. Plan Says Run also goes on the next time you open it.';
  const RUNS: RunsState = { kind: 'on', at: '2026-12-15T14:05:00', closed: false, unread: 0 };
  type Kind = Exclude<PastState['kind'], 'off'>;
  const at = (kind: Kind, over: { added?: number; oldest?: string; leftOut?: boolean } = {}) =>
    ({ kind, added: 0, leftOut: false, before: '2026-12-01', ...over }) satisfies PastState;
  const connected = { name: 'Anna', state: on() };
  const part = () => within(screen.getByRole('region', { name: 'Finished runs' }));
  const row = () => part().getByRole('status');

  it.each<[PastState, string]>([
    [
      at('idle'),
      'Add your past runs Runs from before 1 Dec 2026, without their laps and heart rate curve. Those come when you open a run.',
    ],
    [
      at('stopped', { added: 500, oldest: '2025-03-04' }),
      'Go on adding your past runs 500 runs added so far, back to 4 Mar 2025.',
    ],
    [at('stopped'), 'Go on adding your past runs No runs added so far.'],
    [
      at('offline', { added: 500, oldest: '2025-03-04' }),
      `Can't reach intervals.icu 500 runs added so far, back to 4 Mar 2025. ${AGAIN}`,
    ],
    [at('offline'), `Can't reach intervals.icu ${AGAIN}`],
    [
      at('notStarted', { added: 1 }),
      "Couldn't add all your past runs 1 run added so far. Tap to try again.",
    ],
    [at('notStarted'), "Couldn't add all your past runs Tap to try again."],
    [at('failed', { added: 1 }), `Couldn't add all your past runs 1 run added so far. ${AGAIN}`],
    [at('done', { added: 700 }), '700 past runs added Tap to look again.'],
    [at('done', { added: 1 }), '1 past run added Tap to look again.'],
    [at('done'), 'No past runs found Tap to look again.'],
    [at('done', { leftOut: true }), `No past runs found ${LEFT_OUT} Tap to look again.`],
  ])('says how it stands, and a tap starts it: %o', (state, said) => {
    const { past } = show(connected, RUNS, state);
    expect(
      row()
        .textContent?.trim()
        .replace(/\u00a0/g, ' '),
    ).toBe(said);
    expect(past.start).not.toHaveBeenCalled();
    fireEvent.click(within(row()).getByRole('button'));
    expect(past.start).toHaveBeenCalledOnce();
  });

  it.each<[PastState, string]>([
    [at('reading'), 'Looking for runs…'],
    [at('reading', { added: 700 }), '700 runs added so far.'],
    [at('reading', { oldest: '2025-03-04' }), 'No runs added so far, back to 4 Mar 2025.'],
    [
      at('reading', { added: 500, oldest: '2025-03-04' }),
      '500 runs added so far, back to 4 Mar 2025.',
    ],
  ])('says how far it is, and can be stopped: %o', (state, sub) => {
    const { past } = show(connected, RUNS, state);
    expect(part().getByText('Adding your past runs…')).toBeTruthy();
    expect(
      row()
        .querySelector('.row-sub')
        ?.textContent?.replace(/\u00a0/g, ' '),
    ).toBe(sub);
    fireEvent.click(within(row()).getByRole('button', { name: 'Stop' }));
    expect(past.stop).toHaveBeenCalledOnce();
    expect(past.start).not.toHaveBeenCalled();
  });

  describe('with the focus', () => {
    const page = (state: PastState) => (
      <SettingsGarmin
        date="2026-12-15"
        healthConnect={undefined}
        garmin={garminSync(connected)}
        runs={runsSync({ state: RUNS })}
        past={pastSync({ state })}
        checks={runChecks()}
      />
    );
    const button = () => within(row()).getByRole('button');

    it('keeps it in the row when its control changes, without a ring after a tap', () => {
      const { rerender } = render(page(at('idle')));
      button().focus();
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      rerender(page(at('reading')));
      expect(document.activeElement).toBe(button());
      expect(button().textContent).toBe('Stop');
      expect(focus.mock.calls).toEqual([[{ preventScroll: true, focusVisible: false }]]);
      rerender(page(at('reading', { added: 500 })));
      expect(focus).toHaveBeenCalledOnce();
      focus.mockRestore();
      rerender(page(at('stopped')));
      expect(document.activeElement).toBe(button());
      rerender(page(at('reading')));
      rerender(page(at('ended')));
      expect(document.activeElement).toBe(row());
      rerender(page(at('reading')));
      expect(document.activeElement).toBe(button());
    });

    it('leaves it where it is outside the row', () => {
      const { rerender } = render(page(at('reading')));
      button().focus();
      const elsewhere = screen.getByRole('button', { name: 'Disconnect' });
      elsewhere.focus();
      rerender(page(at('done')));
      expect(document.activeElement).toBe(elsewhere);
      elsewhere.blur();
      rerender(page(at('reading')));
      expect(document.activeElement).toBe(document.body);
    });

    it('does not take it back after the row was gone with it', () => {
      const { rerender } = render(page(at('reading')));
      button().focus();
      rerender(page({ kind: 'off' }));
      const elsewhere = screen.getByRole('button', { name: 'Disconnect' });
      elsewhere.focus();
      rerender(page(at('idle')));
      expect(document.activeElement).toBe(elsewhere);
    });
  });

  it('has nothing to tap once the access ended', () => {
    show(connected, RUNS, at('ended'));
    expect(part().getByText('Connect again to go on adding your past runs.')).toBeTruthy();
    expect(part().queryByRole('button')).toBeNull();
  });

  it.each<[string, RunsState, PastState]>([
    ['the past runs are off', RUNS, { kind: 'off' }],
    ['finished runs are not allowed', { kind: 'notAllowed' }, at('ended')],
    ['their access ended', { kind: 'ended' }, at('ended')],
  ])('is left out when %s', (_, runs, state) => {
    show(connected, runs, state);
    expect(part().queryByText(/past runs/)).toBeNull();
  });

  it('checks both parts once more, and only once, when the access ended here', () => {
    const { check } = garminSync();
    const { check: checkRuns } = runsSync();
    const page = (state: GarminState, runs: RunsState, past: PastState) => (
      <SettingsGarmin
        date="2026-12-15"
        healthConnect={undefined}
        garmin={garminSync({ name: 'Anna', state, check })}
        runs={runsSync({ state: runs, check: checkRuns })}
        past={pastSync({ state: past })}
        checks={runChecks()}
      />
    );
    const { rerender } = render(page(on(), RUNS, at('reading')));
    rerender(page(on(), RUNS, at('ended')));
    expect(check).toHaveBeenCalledTimes(2);
    expect(checkRuns).toHaveBeenCalledTimes(2);
    rerender(page(on(), { kind: 'checking' }, at('ended')));
    rerender(page(on(), { kind: 'ended' }, at('ended')));
    rerender(page({ kind: 'ended' }, { kind: 'ended' }, at('ended')));
    expect(check).toHaveBeenCalledTimes(2);
    expect(checkRuns).toHaveBeenCalledTimes(2);
  });
});
