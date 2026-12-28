import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HealthConnectSync } from '../lib/health/useHealthConnect';
import { healthConnected, healthConnectSync, healthStatus } from '../test/healthConnectSync';
import { runChecks } from '../test/runChecks';
import type { RunChecksState } from '../lib/intervals/useRunChecks';
import { SettingsHealth } from './SettingsHealth';
import type { HealthPast } from './SettingsHealth';

const show = (
  first: Partial<HealthConnectSync> = {},
  unread = false,
  notifications?: RunChecksState['notifications'],
) => {
  const health = healthConnectSync(first);
  const checks = runChecks({ notifications });
  const page = (over: Partial<HealthConnectSync> = {}) => (
    <SettingsHealth
      date="2026-12-28"
      health={{ ...health, ...over }}
      unread={unread}
      checks={checks}
    />
  );
  const { container, rerender } = render(page());
  return {
    health,
    checks,
    container,
    becomes: (over: Partial<HealthConnectSync>) => rerender(page(over)),
  };
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dot = (container: HTMLElement) =>
  container.querySelector('.status-dot')?.getAttribute('data-tone');
const sheet = () => within(screen.getByRole('dialog'));

const OFFER = /^Get your finished runs/;
const NOTE = /^New runs come in when you open Plan Says Run/;

afterEach(cleanup);

it('is titled Health Connect and goes back to Settings', () => {
  show();
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Health Connect');
  expect(screen.getByRole('link', { name: 'Back to Settings' }).getAttribute('href')).toBe(
    '#/settings?date=2026-12-28',
  );
});

describe('on a phone that is not ready', () => {
  it('shows nothing until it is known', () => {
    const { container } = show({ status: undefined });
    expect(container.querySelector('.group')).toBeNull();
  });

  it('says that Health Connect gave no answer', () => {
    const { container } = show({ status: undefined, problem: 'failed' });
    screen.getByText("Health Connect didn't answer");
    expect(dot(container)).toBe('warn');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says that it is not available, and offers nothing', () => {
    show({ status: healthStatus({ phone: 'unavailable' }) });
    screen.getByText('Not available on this phone');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it.each([
    ['install', /^Install Health Connect/],
    ['update', /^Update Health Connect/],
  ] as const)('opens the store to %s it', (phone, name) => {
    const { health } = show({ status: healthStatus({ phone }) });
    fireEvent.click(button(name));
    expect(health.openStore).toHaveBeenCalledOnce();
    expect(health.connect).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    screen.getByText(NOTE);
  });
});

describe('before connecting', () => {
  it('says what is read before Android asks, and connects on Continue', () => {
    const { health } = show();
    screen.getByText(NOTE);
    fireEvent.click(button(OFFER));
    expect(health.connect).not.toHaveBeenCalled();
    const text = screen.getByRole('dialog').textContent;
    for (const said of [
      'your runs and other workouts there, with their distance, pace, heart rate and climb',
      'never reads the route of a run, and writes nothing',
      'stays on this phone and in its encrypted backup',
      'Android asks next',
      '"Distance" to mark planned sessions as done',
    ])
      expect(text).toContain(said);
    fireEvent.click(sheet().getByRole('button', { name: 'Continue' }));
    expect(health.connect).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Not now closes the sheet and asks nothing', () => {
    const { health } = show();
    fireEvent.click(button(OFFER));
    fireEvent.click(sheet().getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(health.connect).not.toHaveBeenCalled();
  });

  it('opens no second sheet while it connects', () => {
    show({ busy: true });
    fireEvent.click(button('Connecting…'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says after a refusal that runs were not allowed, and opens Health Connect', () => {
    const { health } = show({ problem: 'refused' });
    screen.getByText(/^Your runs weren't allowed\. Try again\..*allow "Exercise"/);
    button(OFFER);
    fireEvent.click(button('Open Health Connect'));
    expect(health.openSettings).toHaveBeenCalledOnce();
  });

  it('says that connecting failed, and what helps', () => {
    show({ problem: 'failed' });
    screen.getByText(
      /^Something went wrong with Health Connect\. Try again in a moment\. If it keeps failing, close Plan Says Run and open it again\./,
    );
    button(OFFER);
    expect(screen.queryByRole('button', { name: 'Open Health Connect' })).toBeNull();
  });
});

describe('while connected', () => {
  it('says since when, with a green dot', () => {
    const { container } = show({ status: healthConnected() });
    screen.getByText('On');
    screen.getByText('Runs since 28 Dec 2026');
    expect(dot(container)).toBe('good');
    screen.getByText(NOTE);
    expect(screen.queryByRole('button', { name: OFFER })).toBeNull();
  });

  it('names what is not allowed, and a tap opens Health Connect', () => {
    const { health, container } = show({
      status: healthConnected({ granted: ['runs', 'speed', 'elevation'], waiting: 1 }),
    });
    expect(dot(container)).toBe('warn');
    expect(screen.queryByText(/waiting/)).toBeNull();
    fireEvent.click(button(/Not allowed: distance, heart rate\./));
    expect(health.openSettings).toHaveBeenCalledOnce();
  });

  it('says that a run waits for its distance', () => {
    const { container } = show({ status: healthConnected({ waiting: 1 }) });
    screen.getByText('1 run is waiting for its distance');
    expect(dot(container)).toBe('good');
  });

  it('says first that Health Connect gave no answer', () => {
    const { container } = show({
      status: healthConnected({ granted: ['runs'] }),
      problem: 'failed',
    });
    screen.getByText("Health Connect didn't answer");
    expect(dot(container)).toBe('warn');
    expect(screen.queryByText(/Not allowed/)).toBeNull();
  });

  it('says first that no runs come in while stored training is unreadable, and promises none', () => {
    const { container } = show(
      { status: healthConnected({ granted: ['runs'] }), problem: 'failed' },
      true,
    );
    screen.getByText("Isn't being updated");
    screen.getByText(/^Some of your saved training couldn't be read\./);
    expect(dot(container)).toBe('warn');
    expect(screen.queryByText('On')).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
    button('Disconnect');
  });

  it('disconnects only after the sheet', () => {
    const { health } = show({ status: healthConnected() });
    fireEvent.click(button('Disconnect'));
    expect(health.disconnect).not.toHaveBeenCalled();
    sheet().getByText(/Runs already here stay\./);
    fireEvent.click(sheet().getByRole('button', { name: 'Cancel' }));
    expect(health.disconnect).not.toHaveBeenCalled();
    fireEvent.click(button('Disconnect'));
    fireEvent.click(sheet().getByRole('button', { name: 'Disconnect' }));
    expect(health.disconnect).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('goes by connected, not by the permissions Android still lists', () => {
    show({ status: healthConnected({ connected: false }) });
    button(OFFER);
    expect(screen.queryByText('On')).toBeNull();
  });
});

describe('past runs', () => {
  const page = (past: Partial<HealthPast>, over: Parameters<typeof healthConnected>[0] = {}) => {
    const onTap = vi.fn();
    const at = (next: Partial<HealthPast>) => (
      <SettingsHealth
        unread={false}
        date="2026-12-28"
        health={healthConnectSync({ status: healthConnected(over) })}
        checks={runChecks()}
        past={{ kind: 'ask', onTap, ...next }}
      />
    );
    const { rerender } = render(at(past));
    return { onTap, becomes: (next: Partial<HealthPast>) => rerender(at(next)) };
  };
  const ALL = { granted: [...healthConnected().granted, 'history' as const] };

  it('offers those from before the first day, and a tap asks for them', () => {
    const { onTap } = page({});
    fireEvent.click(button(/^Add your past runs Runs from before 28 Dec 2026\./));
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('says how far it came, without a tap', () => {
    const { becomes } = page({ kind: 'reading' });
    screen.getByText('Looking for runs…');
    becomes({ kind: 'reading', read: 20, total: 240, at: '2025-03-03T12:00:00Z' });
    screen.getByText('20 of 240 read, back to 3 Mar 2025.');
    expect(screen.queryByRole('button', { name: /past runs/ })).toBeNull();
  });

  it('a tap tries again after a failure', () => {
    const { onTap } = page({ kind: 'failed', read: 20, total: 240 });
    fireEvent.click(button(/^Couldn't add all your past runs 20 of 240 read\. Tap to try again\./));
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('says how many were read, and a tap looks again', () => {
    const { onTap, becomes } = page({ kind: 'done', read: 1, total: 1 }, ALL);
    fireEvent.click(button('1 past run read Tap to look again.'));
    expect(onTap).toHaveBeenCalledOnce();
    becomes({ kind: 'done', read: 0, total: 0 });
    button('No new past runs found Tap to look again.');
  });

  it('says that older runs are not allowed, and a tap asks again', () => {
    const { onTap } = page({ kind: 'done', read: 12, total: 12 });
    fireEvent.click(button(/^12 past runs read Runs from more than 30 days .*"Access past data"/));
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('says that this phone only gives the last 30 days, where there is nothing to allow', () => {
    const { onTap } = page({ kind: 'done', read: 12, total: 12 }, { offersHistory: false });
    expect(screen.queryByText(/Access past data/)).toBeNull();
    fireEvent.click(button(/^12 past runs read .* on this phone only gives .* 30 days/));
    expect(onTap).toHaveBeenCalledOnce();
  });

  it('keep the focus in the panel when reading starts and ends', () => {
    const { becomes } = page({});
    button(/^Add your past runs/).focus();
    becomes({ kind: 'reading' });
    expect(document.activeElement).toBe(button('Disconnect'));
  });

  it('are left out while it is not connected', () => {
    page({}, { connected: false });
    expect(screen.queryByText('Add your past runs')).toBeNull();
  });
});

it('keeps the focus in the panel when connecting changes its rows', () => {
  const { becomes } = show();
  const offer = button(OFFER);
  offer.focus();
  fireEvent.click(offer);
  fireEvent.click(sheet().getByRole('button', { name: 'Continue' }));
  becomes({ busy: true });
  becomes({ status: healthConnected() });
  expect(document.activeElement).toBe(button('Disconnect'));
});

describe('the notification after a run', () => {
  const ROW = /otification/;
  const ONLY = /^Only looks when you open it/;
  const LOOKS = /also looks in Health Connect while it's closed, a few times a day/;
  const CONNECTED = { status: healthConnected() };
  const READING = { status: healthConnected({ background: 'on' }) };

  it('says that it is on, with nothing to tap', () => {
    show(READING, false, 'on');
    screen.getByText('Notification after a run');
    screen.getByText(LOOKS);
    expect(screen.queryByRole('button', { name: ROW })).toBeNull();
  });

  it('explains it before Android asks', () => {
    const { checks, health } = show(CONNECTED, false, 'ask');
    fireEvent.click(button(/^Get a notification after a run/));
    expect(checks.explain).toHaveBeenCalledOnce();
    expect(checks.allow).not.toHaveBeenCalled();
    expect(health.allowBackground).not.toHaveBeenCalled();
  });

  it("opens Android's settings once notifications are off", () => {
    const { checks } = show(CONNECTED, false, 'off');
    fireEvent.click(button(/^Notifications are off/));
    expect(checks.openSettings).toHaveBeenCalledOnce();
  });

  it('asks to look while it is closed when only the notifications are allowed', () => {
    const { health, checks } = show(CONNECTED, false, 'on');
    fireEvent.click(button(ONLY));
    expect(health.allowBackground).toHaveBeenCalledOnce();
    expect(health.openSettings).not.toHaveBeenCalled();
    expect(checks.explain).not.toHaveBeenCalled();
  });

  it('opens Health Connect once Android was asked and it was refused', () => {
    const { health } = show({ ...CONNECTED, backgroundRefused: true }, false, 'on');
    expect(button(ONLY).textContent).toContain('"Access data in the background"');
    fireEvent.click(button(ONLY));
    expect(health.openSettings).toHaveBeenCalledOnce();
    expect(health.allowBackground).not.toHaveBeenCalled();
  });

  it.each(['on', 'ask', 'off', undefined] as const)(
    'says that this phone does not let it look, whatever the notifications: %s',
    (notifications) => {
      show({ status: healthConnected({ background: 'unavailable' }) }, false, notifications);
      screen.getByText(/on this phone doesn't let Plan Says Run look while it's closed/);
      expect(screen.queryByRole('button', { name: ONLY })).toBeNull();
      expect(screen.queryByText(ROW)).toBeNull();
    },
  );

  it.each<[string, Partial<HealthConnectSync>, boolean, RunChecksState['notifications']]>([
    ['not connected', {}, false, 'on'],
    ['not known yet', CONNECTED, false, undefined],
    ['training that cannot be read', CONNECTED, true, 'on'],
  ])('is left out: %s', (_, health, unread, notifications) => {
    show(health, unread, notifications);
    expect(screen.queryByText(ROW)).toBeNull();
    expect(screen.queryByText(ONLY)).toBeNull();
  });

  it('keeps the focus on the row when it is allowed', () => {
    const { becomes } = show(CONNECTED, false, 'on');
    button(ONLY).focus();
    becomes(READING);
    expect(document.activeElement?.textContent).toMatch(/^Notification after a run/);
  });
});
