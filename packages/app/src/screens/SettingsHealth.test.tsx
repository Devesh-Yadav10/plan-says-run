import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { HealthConnectSync } from '../lib/health/useHealthConnect';
import { healthConnected, healthConnectSync, healthStatus } from '../test/healthConnectSync';
import { SettingsHealth } from './SettingsHealth';

const show = (first: Partial<HealthConnectSync> = {}, unread = false) => {
  const health = healthConnectSync(first);
  const page = (over: Partial<HealthConnectSync> = {}) => (
    <SettingsHealth date="2026-12-28" health={{ ...health, ...over }} unread={unread} />
  );
  const { container, rerender } = render(page());
  return {
    health,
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
