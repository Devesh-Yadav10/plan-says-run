import type { LiveMessage, LiveRunEnd, LiveRunPlugin } from '@plansays/capacitor-watch';
import { vi } from 'vitest';
import { RECORDED, liveMessage } from '../../test/liveRun';
import { createLiveRun } from './liveRun';
import type { LiveRunSource } from './liveRun';

const START = 1_797_000_000_000;

beforeEach(() => {
  vi.useFakeTimers({ now: START });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const flush = () => vi.advanceTimersByTimeAsync(0);

function phone(current: Awaited<ReturnType<LiveRunPlugin['current']>> = {}) {
  let listener: ((m: LiveMessage | LiveRunEnd) => void) | undefined;
  const remove = vi.fn(async () => {});
  const plugin = {
    current: vi.fn(async () => current),
    send: vi.fn<LiveRunPlugin['send']>(),
    setPage: vi.fn(async () => {}),
    setWords: vi.fn(async () => {}),
    addListener: vi.fn(async (_: 'liveRun', heard: (m: LiveMessage | LiveRunEnd) => void) => {
      listener = heard;
      return { remove };
    }),
  };
  return { plugin, remove, say: (m: LiveMessage | LiveRunEnd) => listener?.(m) };
}

// Message n of a run, sent n seconds after its start
const message = (n: number, changes: Parameters<typeof liveMessage>[0] = {}) =>
  liveMessage({ number: n * 1000, sentAt: START + n * 1000, ...changes });

function shown(live: LiveRunSource) {
  const state = live.state();
  if (!state.message) throw new Error('No run is shown');
  return state;
}

async function started(current?: Awaited<ReturnType<LiveRunPlugin['current']>>) {
  const on = phone(current);
  const live = createLiveRun(on.plugin);
  const stop = live.start();
  await flush();
  return { ...on, live, stop };
}

it('does not know whether there is a run until the phone has said so', async () => {
  const { plugin } = phone();
  const live = createLiveRun(plugin);
  expect(live.state().run).toBeUndefined();
  live.start();
  await flush();
  expect(live.state().run).toBe('none');
});

it('takes over a run that was already going, as old as the phone says', async () => {
  const { live } = await started({ message: RECORDED, ageMs: 1200 });
  expect(live.state()).toMatchObject({ run: RECORDED.runId, message: RECORDED, at: START - 1200 });
});

it('goes on without a run when the phone does not answer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { plugin } = phone();
  plugin.current.mockReturnValue(new Promise(() => undefined));
  const live = createLiveRun(plugin);
  live.start();
  await vi.advanceTimersByTimeAsync(3000);
  expect(live.state().run).toBe('none');
});

it('goes on when the phone refuses to tell of a run', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { plugin, say } = phone();
  plugin.current.mockRejectedValue(new Error('no'));
  const live = createLiveRun(plugin);
  live.start();
  await flush();
  expect(live.state().run).toBe('none');
  expect(logged).toHaveBeenCalledOnce();
  say(message(1));
  expect(shown(live).run).toBe(RECORDED.runId);
  document.dispatchEvent(new Event('visibilitychange'));
  await flush();
  expect(shown(live).run).toBe(RECORDED.runId);
});

it('can be stopped when it could not listen', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { plugin } = phone();
  plugin.addListener.mockRejectedValue(new Error('no'));
  const stop = createLiveRun(plugin).start();
  await flush();
  stop();
  await flush();
  expect(logged).toHaveBeenCalledOnce();
});

// iOS may end the page while it is shown, and then load it anew
it('lets the screen sleep again when the page starts anew', async () => {
  const { plugin } = await started();
  expect(plugin.setPage).toHaveBeenCalledExactlyOnceWith({ shown: false });
});

it('drops a message that comes after a newer one', async () => {
  const { live, say } = await started();
  say(message(5));
  say(message(4));
  expect(live.state().message?.number).toBe(5000);
});

it('takes a new run in place of the old one, and nothing late of the old one', async () => {
  const { live, say } = await started();
  say(message(900));
  say(message(1000, { runId: 'B', number: 0 }));
  expect(live.state().run).toBe('B');
  say(message(901));
  expect(live.state().run).toBe('B');
});

it('keeps the run when the phone still tells of an older one', async () => {
  const { live, say } = await started();
  say(message(900));
  say(message(100, { runId: 'older', ended: 'saved' }));
  say(message(200, { runId: 'oldest' }));
  expect(shown(live).run).toBe(RECORDED.runId);
  say(message(901));
  expect(shown(live).message.number).toBe(901_000);
});

it('keeps a run that began while the phone was asked', async () => {
  const { plugin, say } = phone();
  let answer: (run: object) => void = () => undefined;
  plugin.current.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const live = createLiveRun(plugin);
  live.start();
  say(message(0));
  answer({});
  await flush();
  expect(live.state().run).toBe(RECORDED.runId);
});

it('ends with the run, and a late message does not bring it back', async () => {
  const { live, say } = await started();
  say(message(5));
  say(message(6, { ended: 'saved' }));
  expect(live.state()).toEqual({ run: 'none' });
  say(message(5));
  expect(live.state().run).toBe('none');
});

// All that the watch leaves for a phone that was out of reach
it('ends with the end alone, and a late message does not bring the run back', async () => {
  const { live, say } = await started();
  say(message(5));
  say({ version: 1, runId: RECORDED.runId, ended: 'discarded' });
  expect(live.state()).toEqual({ run: 'none' });
  say(message(6));
  expect(live.state().run).toBe('none');
});

it('keeps the run when the end of another one comes alone', async () => {
  const { live, say } = await started();
  say(message(5));
  say({ version: 1, runId: 'older', ended: 'saved' });
  expect(shown(live).run).toBe(RECORDED.runId);
});

it('forgets a run it has not heard of for an hour', async () => {
  const { live, say } = await started();
  say(message(0));
  await vi.advanceTimersByTimeAsync(59 * 60_000);
  expect(live.state().run).toBe(RECORDED.runId);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(live.state().run).toBe('none');
  expect((await started({ message: RECORDED, ageMs: 3_600_000 })).live.state().run).toBe('none');
});

it('counts from when a message was sent, so that a slow one does not turn the clock back', async () => {
  const { live, say } = await started();
  await vi.advanceTimersByTimeAsync(100);
  say(message(0));
  expect(shown(live).at).toBe(START + 100);
  // Sent a second later, but 300 ms more on the way
  await vi.advanceTimersByTimeAsync(1300);
  say(message(1));
  expect(shown(live).at).toBe(START + 1100);
  // The clock of the watch was set back
  await vi.advanceTimersByTimeAsync(600);
  say(message(2, { sentAt: START - 60_000 }));
  expect(shown(live).at).toBe(START + 2000);
});

it('asks the phone again when the app comes back', async () => {
  const { live, plugin, say } = await started();
  say(message(0));
  await vi.advanceTimersByTimeAsync(20_000);
  plugin.current.mockResolvedValue({ message: message(19), ageMs: 1000 });
  document.dispatchEvent(new Event('visibilitychange'));
  await flush();
  expect(live.state().message?.number).toBe(19_000);
  // The run ended meanwhile
  plugin.current.mockResolvedValue({});
  document.dispatchEvent(new Event('visibilitychange'));
  await flush();
  expect(live.state().run).toBe('none');
});

it('sends two quick presses as two steps with two ids', async () => {
  const { live, plugin, say } = await started();
  plugin.send.mockResolvedValueOnce({ id: 'A' }).mockResolvedValueOnce({ id: 'B' });
  const seen = message(0);
  say(seen);
  live.press('faster', seen);
  live.press('faster', seen);
  expect(plugin.send.mock.calls).toEqual([
    [{ kind: 'faster', stepIndex: 5, number: 0 }],
    [{ kind: 'faster', stepIndex: 5, number: 0 }],
  ]);
  await flush();
  expect(shown(live).presses).toMatchObject([
    { kind: 'faster', id: 'A' },
    { kind: 'faster', id: 'B' },
  ]);
});

it('sends a press for the step the runner saw, not the one that came since', async () => {
  const { live, plugin, say } = await started();
  plugin.send.mockResolvedValue({ id: 'A' });
  const seen = message(0);
  say(seen);
  say(message(1, { state: { stepIndex: 6 } }));
  live.press('nextStep', seen);
  expect(plugin.send).toHaveBeenCalledExactlyOnceWith({
    kind: 'nextStep',
    stepIndex: 5,
    number: 0,
  });
});

it('takes the second tap of a double one for none, but not on the speed', async () => {
  const { live, plugin, say } = await started();
  plugin.send.mockResolvedValue({ id: 'A' });
  const seen = message(0);
  say(seen);
  live.press('nextStep', seen);
  await vi.advanceTimersByTimeAsync(400);
  live.press('nextStep', seen);
  live.press('faster', seen);
  expect(plugin.send.mock.calls.map(([{ kind }]) => kind)).toEqual(['nextStep', 'faster']);
  // Another button is no second tap
  live.press('pause', seen);
  live.press('resume', seen);
  expect(plugin.send.mock.calls.map(([{ kind }]) => kind)).toEqual(['nextStep', 'faster', 'pause']);
  await vi.advanceTimersByTimeAsync(700);
  say(message(1, { state: { stepIndex: 6 } }));
  live.press('nextStep', message(1, { state: { stepIndex: 6 } }));
  expect(plugin.send).toHaveBeenCalledTimes(4);
});

it('waits for an answer for 3 s at most, and one that comes later changes only the run', async () => {
  const { live, plugin, say } = await started();
  plugin.send.mockResolvedValue({ id: 'A' });
  say(message(0));
  live.press('faster', message(0));
  await vi.advanceTimersByTimeAsync(2999);
  expect(shown(live).presses).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(shown(live).presses).toEqual([]);
  say(message(4, { answered: ['A'], state: { kph: 11.9 } }));
  expect(live.state()).toMatchObject({ presses: [], message: { state: { kph: 11.9 } } });
});

it('stops waiting at once for a press that could not be sent', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { live, plugin, say } = await started();
  say(message(0));
  plugin.send.mockRejectedValueOnce(Object.assign(new Error('lost'), { code: 'lost' }));
  live.press('faster', message(0));
  await flush();
  expect(shown(live).presses).toEqual([]);
  expect(error).not.toHaveBeenCalled();
  plugin.send.mockRejectedValueOnce(new Error('broken'));
  live.press('faster', message(0));
  await flush();
  expect(shown(live).presses).toEqual([]);
  expect(error).toHaveBeenCalledOnce();
  // And it can be tried again at once
  plugin.send.mockRejectedValueOnce(Object.assign(new Error('lost'), { code: 'lost' }));
  live.press('pause', message(0));
  await flush();
  plugin.send.mockResolvedValue({ id: 'A' });
  live.press('pause', message(0));
  expect(shown(live).presses).toHaveLength(1);
});

it('sends nothing once the watch is lost', async () => {
  const { live, plugin, say } = await started();
  say(message(0));
  await vi.advanceTimersByTimeAsync(3000);
  live.press('pause', message(0));
  expect(plugin.send).not.toHaveBeenCalled();
});

it('leaves out a message it cannot show', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { live, say } = await started();
  say(message(0, { state: { stepIndex: 99 } }));
  say({ ...message(1), version: 2 as 1 });
  expect(live.state().run).toBe('none');
  expect(error).toHaveBeenCalledTimes(2);
});

it('stops listening', async () => {
  const { stop, remove, plugin } = await started();
  stop();
  await flush();
  expect(remove).toHaveBeenCalledOnce();
  document.dispatchEvent(new Event('visibilitychange'));
  expect(plugin.current).toHaveBeenCalledOnce();
});
