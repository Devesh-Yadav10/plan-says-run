import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPause } from './pause';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function setUp() {
  const clock = { now: 1_000 };
  const pause = createPause(() => clock.now);
  return { pause, after: (ms: number) => void (clock.now += ms) };
}

describe('the pause after too many requests', () => {
  it('is off until it starts, and then on for 15 minutes', async () => {
    const { pause, after } = setUp();
    await expect(pause.isOn()).resolves.toBe(false);
    pause.start();
    after(15 * MINUTE - 1);
    await expect(pause.isOn()).resolves.toBe(true);
    after(1);
    await expect(pause.isOn()).resolves.toBe(false);
  });

  it.each([
    ['as long as intervals.icu asks for', 40 * MINUTE, 40 * MINUTE],
    ['a day at most', 90 * DAY, DAY],
  ])('lasts %s', async (_, asked, lasts) => {
    const { pause, after } = setUp();
    pause.start(asked);
    after(lasts - 1);
    await expect(pause.isOn()).resolves.toBe(true);
    after(1);
    await expect(pause.isOn()).resolves.toBe(false);
  });

  it('is over when the clock went back by more than a day, and can start again', async () => {
    const { pause, after } = setUp();
    pause.start();
    after(-2 * DAY);
    await expect(pause.isOn()).resolves.toBe(false);
    pause.start();
    await expect(pause.isOn()).resolves.toBe(true);
    after(15 * MINUTE);
    await expect(pause.isOn()).resolves.toBe(false);
  });

  it('is not cut short by a second one', async () => {
    const { pause, after } = setUp();
    pause.start(60 * MINUTE);
    pause.start(MINUTE);
    after(59 * MINUTE);
    await expect(pause.isOn()).resolves.toBe(true);
  });
});

describe('the pause shared with the background', () => {
  afterEach(() => vi.restoreAllMocks());

  function setUpShared(sharedUntil = 0) {
    const clock = { now: 1_000 };
    const held = { until: sharedUntil };
    const pause = createPause(() => clock.now, {
      read: async () => held.until,
      async write(until) {
        held.until = until;
      },
    });
    return { pause, held, after: (ms: number) => void (clock.now += ms) };
  }

  it('is on when only the background paused', async () => {
    const { pause, after } = setUpShared(1_000 + MINUTE);
    await expect(pause.isOn()).resolves.toBe(true);
    after(MINUTE);
    await expect(pause.isOn()).resolves.toBe(false);
  });

  it.each([
    ['the shared one', MINUTE, 40 * MINUTE],
    ['its own', 40 * MINUTE, MINUTE],
  ])('lasts as long as the later one, here %s', async (_, own, shared) => {
    const { pause, held, after } = setUpShared();
    pause.start(own);
    held.until = 1_000 + shared;
    after(40 * MINUTE - 1);
    await expect(pause.isOn()).resolves.toBe(true);
    after(1);
    await expect(pause.isOn()).resolves.toBe(false);
  });

  it('gives the background its own pause', () => {
    const { pause, held } = setUpShared();
    pause.start(MINUTE);
    expect(held.until).toBe(1_000 + MINUTE);
  });

  it('ignores a shared pause more than a day ahead', async () => {
    const { pause } = setUpShared(1_000 + DAY + 60 * MINUTE);
    await expect(pause.isOn()).resolves.toBe(false);
  });

  it('goes by its own time when the shared one cannot be read or written', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = () => Promise.reject(new TypeError('secret'));
    const clock = { now: 1_000 };
    const pause = createPause(() => clock.now, { read: broken, write: broken });
    await expect(pause.isOn()).resolves.toBe(false);
    pause.start();
    await expect(pause.isOn()).resolves.toBe(true);
    expect(warn.mock.calls.flat().join('\n')).toContain('TypeError');
    expect(warn.mock.calls.flat().join('\n')).not.toContain('secret');
  });
});
