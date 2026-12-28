import { Capacitor } from '@capacitor/core';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RunsState } from '../lib/intervals/useIntervalsRuns';
import type { GarminState, GarminSync } from '../lib/intervals/useIntervalsSync';
import { garminSync } from '../test/garminSync';
import { runsSync } from '../test/runsSync';
import { SettingsGarmin } from './SettingsGarmin';

const show = (overrides: Partial<GarminSync> = {}, state: RunsState = { kind: 'off' }) => {
  const garmin = garminSync(overrides);
  const runs = runsSync({ state });
  const { container } = render(<SettingsGarmin date="2026-12-15" garmin={garmin} runs={runs} />);
  return { garmin, runs, container };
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

  it('checks both parts at once when it opens, and not at every change', () => {
    const { check } = garminSync();
    const { check: checkRuns } = runsSync();
    const page = (name?: string) => (
      <SettingsGarmin
        date="2026-12-15"
        garmin={garminSync({ check, name })}
        runs={runsSync({ check: checkRuns })}
      />
    );
    const { rerender } = render(page());
    rerender(page('Anna'));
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
    ['android', 'Mark your runs as done by hand for now.'],
  ])('says what to do once Garmin no longer shares them: %s', (platform, sub) => {
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue(platform);
    show({ name: 'Anna', state: on() }, checked(new Date(), true));
    expect(part().getByText(CLOSED)).toBeTruthy();
    expect(part().getByText(sub)).toBeTruthy();
    expect(part().queryByText(/^Last checked/)).toBeNull();
    expect(part().queryByText(ALLOWED)).toBeNull();
    expect(dot()).toBe('warn');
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
        garmin={garminSync({ name: 'Anna', state, check })}
        runs={runsSync({ state: runs })}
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
