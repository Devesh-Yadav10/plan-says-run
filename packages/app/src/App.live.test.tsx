import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LiveMessage } from '@plansays/capacitor-watch';

const phone = vi.hoisted(() => ({ platform: 'ios' }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isNativePlatform: () => phone.platform !== 'web',
      getPlatform: () => phone.platform,
    },
  };
});
const live = vi.hoisted(() => ({
  current: vi.fn(),
  send: vi.fn(),
  setPage: vi.fn(async () => {}),
  setWords: vi.fn(async () => {}),
  addListener: vi.fn(),
}));
vi.mock('@plansays/capacitor-watch', () => {
  const silent = () => new Promise(() => undefined);
  const plugin = new Proxy({}, { get: () => silent });
  return {
    LiveRun: live,
    WatchScheduler: plugin,
    RunImport: plugin,
    HealthConnect: plugin,
    RunChecks: plugin,
    AppSettings: plugin,
    CalendarSync: plugin,
  };
});
vi.mock('./lib/sync/serverConnect', () => ({
  ServerConnect: new Proxy({}, { get: () => async () => ({}) }),
}));

import { App } from './App';
import { holdStorage } from './lib/storage';
import { WELCOME_KEY } from './lib/welcome';
import { RECORDED, liveMessage } from './test/liveRun';

let say: (message: LiveMessage) => void;
const visibility = vi.spyOn(document, 'visibilityState', 'get');

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage());
  localStorage.setItem(WELCOME_KEY, '1');
  window.location.hash = '#/settings';
  phone.platform = 'ios';
  visibility.mockReturnValue('visible');
  live.current.mockResolvedValue({});
  live.addListener.mockImplementation(async (_: string, heard: typeof say) => {
    say = (message) => act(() => heard(message));
    return { remove: async () => undefined };
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const message = (n: number, changes: Parameters<typeof liveMessage>[0] = {}) =>
  liveMessage({ number: n, sentAt: Date.now(), ...changes });
const at = (path: string) =>
  waitFor(() => expect(window.location.hash.split('?')[0]).toBe(`#${path}`));
const start = async () => {
  render(<App />);
  await waitFor(() => expect(live.current).toHaveBeenCalled());
};

it('opens the page once per run, and leaves a row on Today after it is closed', async () => {
  await start();
  say(message(1));
  await at('/live');
  expect(await screen.findByRole('heading', { name: /^Rep/ })).toBeTruthy();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(live.setPage).toHaveBeenLastCalledWith({ shown: true });

  window.location.hash = '#/today';
  const row = await screen.findByRole('link', { name: /^Treadmill run in progress/ });
  expect(live.setPage).toHaveBeenLastCalledWith({ shown: false });
  say(message(2));
  await at('/today');
  fireEvent.click(row);
  await at('/live');

  // Another run opens it again
  window.location.hash = '#/settings';
  say(message(1, { runId: 'B' }));
  await at('/live');
});

it('leads to Today when the run ends', async () => {
  await start();
  say(message(1));
  await at('/live');
  say(message(2, { ended: 'saved' }));
  await at('/today');
  expect(screen.queryByText('Treadmill run in progress')).toBeNull();
});

it('opens a run that began behind another app once this one is in front', async () => {
  visibility.mockReturnValue('hidden');
  await start();
  say(message(1));
  await at('/settings');
  visibility.mockReturnValue('visible');
  live.current.mockResolvedValue({ message: message(2), ageMs: 200 });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  await at('/live');
});

it.each(['#/today', '#/plan', '#/activity', '#/settings/data', '#/setup/kind'])(
  'opens over every other page: %s',
  async (hash) => {
    window.location.hash = hash;
    await start();
    say(message(1));
    await at('/live');
  },
);

it('stays on the page while the phone is asked for the run, and leaves it when there is none', async () => {
  let answer: (run: object) => void = () => undefined;
  live.current.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  window.location.hash = '#/live';
  await start();
  await at('/live');
  await act(async () => answer({}));
  await at('/today');
});

it.each(['web', 'android'])('leads to Today where there is no Apple Watch: %s', async (name) => {
  phone.platform = name;
  window.location.hash = '#/live';
  render(<App />);
  await at('/today');
  expect(live.current).not.toHaveBeenCalled();
});

it('waits for the welcome to be over', async () => {
  localStorage.removeItem(WELCOME_KEY);
  await start();
  say(message(1));
  await act(async () => {});
  expect(window.location.hash).toBe('#/settings');
});

it('waits while a restore or a delete holds the storage', async () => {
  await start();
  const hold = holdStorage();
  say(message(1));
  await act(async () => {});
  expect(window.location.hash).toBe('#/settings');
  hold.release();
  window.location.hash = '#/plan';
  await at('/live');
});

it('sends what is pressed with the step on the screen', async () => {
  live.send.mockResolvedValue({ id: 'A' });
  await start();
  say(message(7));
  fireEvent.click(await screen.findByRole('button', { name: 'Faster' }));
  expect(live.send).toHaveBeenCalledExactlyOnceWith({
    kind: 'faster',
    stepIndex: RECORDED.state.stepIndex,
    number: 7,
  });
});

it('hands over the words of the notification', async () => {
  await start();
  expect(live.setWords).toHaveBeenCalledWith({
    title: 'Your treadmill run has started',
    body: 'Tap to see your speed and what is left.',
  });
});
