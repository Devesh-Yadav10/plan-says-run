import { act, renderHook, waitFor } from '@testing-library/react';
import type { HealthConnectStatus } from '@plansays/capacitor-watch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANSWER_LIMIT_MS } from './answerInTime';
import { useHealthConnect } from './useHealthConnect';

const plugin = vi.hoisted(() => ({
  status: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  addPastRuns: vi.fn(),
  allowBackground: vi.fn(),
  openStore: vi.fn(),
  openSettings: vi.fn(),
}));
vi.mock('@plansays/capacitor-watch', () => ({ HealthConnect: plugin }));
const platform = vi.hoisted(() => ({ name: 'android' }));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => platform.name } }));

const off: HealthConnectStatus = {
  phone: 'ready',
  connected: false,
  granted: [],
  waiting: 0,
  past: false,
  offersHistory: true,
  background: 'ask',
};
const on: HealthConnectStatus = {
  phone: 'ready',
  connected: true,
  granted: ['runs', 'distance'],
  since: '2026-12-28',
  waiting: 1,
  past: false,
  offersHistory: true,
  background: 'ask',
};
const failure = () => Object.assign(new Error('private details'), { code: 'failed' });
const comeBack = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  plugin.status.mockResolvedValue(off);
});
afterEach(() => {
  platform.name = 'android';
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function opened() {
  const { result } = renderHook(() => useHealthConnect());
  await waitFor(() => expect(result.current.status).toBeDefined());
  return result;
}

describe('useHealthConnect', () => {
  it.each(['ios', 'web'])('calls nothing on %s', async (name) => {
    platform.name = name;
    const { result } = renderHook(() => useHealthConnect());
    await comeBack();
    await act(async () => {
      await result.current.connect();
      await result.current.disconnect();
      await result.current.addPastRuns();
      await result.current.allowBackground();
      result.current.openStore();
      result.current.openSettings();
    });
    expect(result.current).toMatchObject({ status: undefined, busy: false });
    for (const call of Object.values(plugin)) expect(call).not.toHaveBeenCalled();
  });

  it('reads the status at the start and on each return, and asks for nothing', async () => {
    const result = await opened();
    expect(result.current.status).toEqual(off);
    plugin.status.mockResolvedValue(on);
    await comeBack();
    expect(result.current.status).toEqual(on);
    expect(plugin.status).toHaveBeenCalledTimes(2);
    expect(plugin.connect).not.toHaveBeenCalled();
  });

  it('connects', async () => {
    const result = await opened();
    let answer: (status: HealthConnectStatus) => void = () => undefined;
    plugin.connect.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    let connecting: Promise<void> | undefined;
    act(() => void (connecting = result.current.connect()));
    expect(result.current.busy).toBe(true);
    // Android's question is on the screen: no second one, and no read behind it
    await act(() => result.current.connect());
    await comeBack();
    expect(plugin.connect).toHaveBeenCalledOnce();
    expect(plugin.status).toHaveBeenCalledOnce();
    await act(async () => {
      answer(on);
      await connecting;
    });
    expect(result.current).toMatchObject({ status: on, busy: false });
    expect(result.current.problem).toBeUndefined();
  });

  it('keeps saying that runs were refused after a return, until they are allowed', async () => {
    const result = await opened();
    plugin.connect.mockResolvedValue({ ...off, granted: ['distance'] });
    await act(() => result.current.connect());
    expect(result.current.problem).toBe('refused');
    await comeBack();
    expect(result.current.problem).toBe('refused');
    plugin.status.mockResolvedValue(on);
    await comeBack();
    expect(result.current.problem).toBeUndefined();
  });

  it('calls it no refusal when Health Connect is not there', async () => {
    const result = await opened();
    plugin.connect.mockResolvedValue({ ...off, phone: 'install' });
    await act(() => result.current.connect());
    expect(result.current.problem).toBeUndefined();
    expect(result.current.status?.phone).toBe('install');
  });

  it('says that connecting failed, and names no detail in the log', async () => {
    const result = await opened();
    plugin.connect.mockRejectedValue(failure());
    await act(() => result.current.connect());
    expect(result.current).toMatchObject({ status: off, problem: 'failed', busy: false });
    expect(warn.mock.calls).toEqual([['Could not connect Health Connect: Error']]);
  });

  it('goes by connected after a disconnect, not by the permissions still listed', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    plugin.disconnect.mockResolvedValue({ ...off, granted: on.granted });
    await act(() => result.current.disconnect());
    expect(result.current.status).toEqual({ ...off, granted: on.granted });
    expect(result.current.problem).toBeUndefined();
  });

  it('is off also when giving the permissions back failed', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    plugin.disconnect.mockRejectedValue(failure());
    await act(() => result.current.disconnect());
    expect(result.current.status).toEqual({ ...off, granted: on.granted });
    expect(result.current.problem).toBe('failed');
  });

  it('asks for past runs, whatever is allowed', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    plugin.addPastRuns.mockResolvedValue({ ...on, past: true });
    await act(async () => expect(await result.current.addPastRuns()).toBe(true));
    expect(result.current).toMatchObject({ status: { past: true }, busy: false });
    expect(result.current.problem).toBeUndefined();
  });

  it('says that asking for past runs failed, and names no detail in the log', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    plugin.addPastRuns.mockRejectedValue(failure());
    await act(async () => expect(await result.current.addPastRuns()).toBe(false));
    expect(result.current).toMatchObject({ status: on, problem: 'failed', busy: false });
    expect(warn.mock.calls).toEqual([['Could not ask Health Connect for past runs: Error']]);
  });

  it('asks to look while the app is closed, and knows when that was refused', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    expect(result.current.backgroundRefused).toBe(false);
    plugin.allowBackground.mockResolvedValue(on);
    await act(() => result.current.allowBackground());
    expect(result.current).toMatchObject({ status: on, backgroundRefused: true, busy: false });
    await comeBack();
    expect(result.current.backgroundRefused).toBe(true);
    plugin.allowBackground.mockResolvedValue({ ...on, background: 'on' });
    await act(() => result.current.allowBackground());
    expect(result.current).toMatchObject({
      status: { background: 'on' },
      backgroundRefused: false,
    });
  });

  it('forgets that refusal with a disconnect', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    plugin.allowBackground.mockResolvedValue(on);
    await act(() => result.current.allowBackground());
    plugin.disconnect.mockResolvedValue(off);
    await act(() => result.current.disconnect());
    expect(result.current.backgroundRefused).toBe(false);
  });

  it('says that asking for it failed, which is no refusal', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    plugin.allowBackground.mockRejectedValue(failure());
    await act(() => result.current.allowBackground());
    expect(result.current).toMatchObject({ problem: 'failed', backgroundRefused: false });
    expect(warn.mock.calls).toEqual([
      ['Could not ask Health Connect to look while the app is closed: Error'],
    ]);
  });

  it('keeps what it knew when a later read fails, and gets over it', async () => {
    plugin.status.mockResolvedValue(on);
    const result = await opened();
    plugin.status.mockRejectedValueOnce(failure());
    await comeBack();
    expect(result.current).toMatchObject({ status: on, problem: 'failed' });
    await comeBack();
    expect(result.current.problem).toBeUndefined();
  });

  it('ignores a read that began before connecting', async () => {
    let answer: (status: HealthConnectStatus) => void = () => undefined;
    plugin.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useHealthConnect());
    plugin.connect.mockResolvedValue(on);
    await act(() => result.current.connect());
    await act(async () => answer(off));
    expect(result.current.status).toEqual(on);
  });

  it('has failed when the status never comes, and takes one that comes later', async () => {
    vi.useFakeTimers();
    let answer: (status: HealthConnectStatus) => void = () => undefined;
    plugin.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useHealthConnect());
    await act(() => vi.advanceTimersByTimeAsync(ANSWER_LIMIT_MS - 1));
    expect(result.current.problem).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(result.current).toMatchObject({ status: undefined, problem: 'failed' });
    await act(async () => answer(on));
    expect(result.current.status).toEqual(on);
    expect(result.current.problem).toBeUndefined();
  });

  it('opens the store and the settings, and survives that nothing can', async () => {
    const result = await opened();
    plugin.openStore.mockResolvedValue(undefined);
    plugin.openSettings.mockRejectedValue(failure());
    await act(async () => {
      result.current.openStore();
      result.current.openSettings();
    });
    expect(plugin.openStore).toHaveBeenCalledOnce();
    expect(warn.mock.calls).toEqual([['Could not open the settings of Health Connect: Error']]);
  });
});
