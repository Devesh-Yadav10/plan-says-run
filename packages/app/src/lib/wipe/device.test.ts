import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const plugins = vi.hoisted(() => ({
  status: vi.fn(),
  replaceAll: vi.fn(),
}));
const runImport = vi.hoisted(() => ({ reset: vi.fn() }));
const runChecks = vi.hoisted(() => ({ reset: vi.fn() }));
const settings = vi.hoisted(() => ({ setTheme: vi.fn() }));
const keys = vi.hoisted(() => ({ getKey: vi.fn() }));
const writeFile = vi.hoisted(() => vi.fn());
const calendar = vi.hoisted(() => ({ remove: vi.fn() }));
const platform = vi.hoisted(() => ({ name: 'ios' }));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.name !== 'web', getPlatform: () => platform.name },
  registerPlugin: () => keys,
}));
vi.mock('@plansays/capacitor-watch', () => ({
  RunImport: runImport,
  RunChecks: runChecks,
  AppSettings: settings,
  WatchScheduler: plugins,
  CalendarSync: calendar,
}));
vi.mock('@capacitor/filesystem', () => ({
  Directory: { Library: 'LIBRARY', Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
  Filesystem: { writeFile },
}));

import { capacitorWipeDevice } from './device';

const LIMIT = 10_000;
const authorized = { supported: true, authorization: 'authorized' };

describe('emptying the watch at launch', () => {
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  it('gives up when the status never answers', async () => {
    plugins.status.mockReturnValue(new Promise(() => undefined));
    const cleared = capacitorWipeDevice().clearWatch();
    await vi.advanceTimersByTimeAsync(LIMIT);
    expect(await cleared).toBe(false);
    expect(error.mock.calls).toEqual([['Could not empty the watch: timeout']]);
    expect(plugins.replaceAll).not.toHaveBeenCalled();
  });

  it('gives up when emptying never answers', async () => {
    plugins.status.mockResolvedValue(authorized);
    plugins.replaceAll.mockReturnValue(new Promise(() => undefined));
    const cleared = capacitorWipeDevice().clearWatch();
    await vi.advanceTimersByTimeAsync(LIMIT);
    expect(await cleared).toBe(false);
    expect(error.mock.calls).toEqual([['Could not empty the watch: timeout']]);
  });

  it('does not log or reject when a call fails after the limit', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    let fail: (e: Error) => void = () => undefined;
    plugins.status.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    const cleared = capacitorWipeDevice().clearWatch();
    await vi.advanceTimersByTimeAsync(LIMIT);
    expect(await cleared).toBe(false);
    fail(new Error('late'));
    await vi.advanceTimersByTimeAsync(0);
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('leaves the watch alone when the status answers after the limit', async () => {
    let answer: (status: typeof authorized) => void = () => undefined;
    plugins.status.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const cleared = capacitorWipeDevice().clearWatch();
    await vi.advanceTimersByTimeAsync(LIMIT);
    expect(await cleared).toBe(false);
    answer(authorized);
    await vi.advanceTimersByTimeAsync(0);
    // A new plan may be on the watch by now
    expect(plugins.replaceAll).not.toHaveBeenCalled();
  });

  it('stops the timer when the call answers in time', async () => {
    plugins.status.mockResolvedValue(authorized);
    plugins.replaceAll.mockResolvedValue({ scheduled: [], missing: [], offered: [] });
    expect(await capacitorWipeDevice().clearWatch()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });
});

describe('before Apple Workout was ever asked for', () => {
  const notDetermined = { supported: true, authorization: 'notDetermined' };
  afterEach(() => vi.resetAllMocks());

  it('empties our own app', async () => {
    plugins.status.mockResolvedValue({ ...notDetermined, watchApp: true });
    plugins.replaceAll.mockResolvedValue({ scheduled: [], missing: [], offered: [] });
    expect(await capacitorWipeDevice().clearWatch()).toBe(true);
    expect(plugins.replaceAll).toHaveBeenCalledExactlyOnceWith({ workouts: [], watchRuns: [] });
  });

  it('says so when our own app was not emptied', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    plugins.status.mockResolvedValue({ ...notDetermined, watchApp: true });
    plugins.replaceAll.mockRejectedValue(new Error('failed'));
    expect(await capacitorWipeDevice().clearWatch()).toBe(false);
    error.mockRestore();
  });

  it('tries when the phone did not say in time whether our own app is there', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    plugins.status.mockResolvedValue(notDetermined);
    plugins.replaceAll.mockRejectedValue(new Error('failed'));
    expect(await capacitorWipeDevice().clearWatch()).toBe(false);
    error.mockRestore();
  });

  it('has nothing to empty without our own app', async () => {
    plugins.status.mockResolvedValue({ ...notDetermined, watchApp: false });
    expect(await capacitorWipeDevice().clearWatch()).toBe(true);
    expect(plugins.replaceAll).not.toHaveBeenCalled();
  });
});

describe('our own app on the watch', () => {
  it('is emptied at launch also when Apple Workout is off limits', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    plugins.status.mockResolvedValue({ supported: true, authorization: 'denied', watchApp: true });
    plugins.replaceAll.mockRejectedValue(new Error('denied'));
    expect(await capacitorWipeDevice().clearWatch()).toBe(false);
    expect(plugins.replaceAll).toHaveBeenCalledExactlyOnceWith({ workouts: [], watchRuns: [] });
    error.mockRestore();
    vi.resetAllMocks();
  });
});

describe.each(['ios', 'android'])('removing the calendar at launch on %s', (name) => {
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    platform.name = name;
  });
  afterEach(() => {
    vi.useRealTimers();
    platform.name = 'ios';
    vi.resetAllMocks();
  });

  it('always asks for it, as the switch is deleted by then', async () => {
    calendar.remove.mockResolvedValue(undefined);
    expect(await capacitorWipeDevice().removeCalendar()).toBe(true);
    expect(calendar.remove).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(error).not.toHaveBeenCalled();
  });

  it('gives up when the removal never answers', async () => {
    calendar.remove.mockReturnValue(new Promise(() => undefined));
    const removed = capacitorWipeDevice().removeCalendar();
    await vi.advanceTimersByTimeAsync(LIMIT);
    expect(await removed).toBe(false);
    expect(error.mock.calls).toEqual([['Could not remove the calendar: timeout']]);
  });

  it('logs only the code of a failure', async () => {
    calendar.remove.mockRejectedValue(
      Object.assign(new Error('private details'), { code: 'notAuthorized' }),
    );
    expect(await capacitorWipeDevice().removeCalendar()).toBe(false);
    expect(error.mock.calls).toEqual([['Could not remove the calendar: notAuthorized']]);
  });

  it('leaves the mark that removes it later', async () => {
    await capacitorWipeDevice().removeCalendarLater();
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: expect.stringContaining('calendar.removePending'),
        data: '1',
      }),
    );
  });
});

describe('on Android', () => {
  beforeEach(() => {
    platform.name = 'android';
    runImport.reset.mockResolvedValue(undefined);
  });
  afterEach(() => {
    platform.name = 'ios';
    vi.resetAllMocks();
  });

  it('resets the background check, the connection with Health Connect and the theme', async () => {
    await capacitorWipeDevice().resetNative();
    expect(runChecks.reset).toHaveBeenCalledOnce();
    expect(settings.setTheme).toHaveBeenCalledExactlyOnceWith({ theme: 'system' });
    expect(runImport.reset).toHaveBeenCalledOnce();
  });

  it('goes on when Health Connect never answers', async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    runImport.reset.mockReturnValue(new Promise(() => undefined));
    const reset = capacitorWipeDevice().resetNative();
    await vi.advanceTimersByTimeAsync(LIMIT);
    await reset;
    expect(error.mock.calls).toEqual([['Could not disconnect Health Connect: timeout']]);
    expect(settings.setTheme).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  // What the import keeps would stay, so the next launch deletes again
  it('fails when Health Connect refuses', async () => {
    runImport.reset.mockRejectedValue(new TypeError('private details'));
    await expect(capacitorWipeDevice().resetNative()).rejects.toThrow(TypeError);
  });

  it('has no watch to empty', async () => {
    expect(await capacitorWipeDevice().clearWatch()).toBe(true);
    expect(plugins.status).not.toHaveBeenCalled();
    expect(plugins.replaceAll).not.toHaveBeenCalled();
  });

  it('leaves the mark that removes the runs from intervals.icu while connected', async () => {
    keys.getKey.mockResolvedValue({ key: 'k' });
    await capacitorWipeDevice().removeRunsLater();
    expect(keys.getKey).toHaveBeenCalledExactlyOnceWith({ of: 'intervals' });
    expect(writeFile).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: expect.stringContaining('intervals.removePending'),
        data: 'runs',
      }),
    );
  });
});

it('waits for the run import on the iPhone as long as it takes', async () => {
  vi.useFakeTimers();
  let answer: () => void = () => undefined;
  runImport.reset.mockReturnValueOnce(new Promise<void>((resolve) => (answer = resolve)));
  const reset = capacitorWipeDevice().resetNative();
  await vi.advanceTimersByTimeAsync(2 * LIMIT);
  expect(settings.setTheme).not.toHaveBeenCalled();
  answer();
  await reset;
  expect(settings.setTheme).toHaveBeenCalledOnce();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('also resets the run import on the iPhone, which has no background check', async () => {
  await capacitorWipeDevice().resetNative();
  expect(runChecks.reset).not.toHaveBeenCalled();
  expect(runImport.reset).toHaveBeenCalledOnce();
  expect(settings.setTheme).toHaveBeenCalledExactlyOnceWith({ theme: 'system' });
});
