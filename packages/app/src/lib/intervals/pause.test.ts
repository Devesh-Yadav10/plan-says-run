import { describe, expect, it } from 'vitest';
import { createPause } from './pause';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function setUp() {
  const clock = { now: 1_000 };
  const pause = createPause(() => clock.now);
  return { pause, after: (ms: number) => void (clock.now += ms) };
}

describe('the pause after too many requests', () => {
  it('is off until it starts, and then on for 15 minutes', () => {
    const { pause, after } = setUp();
    expect(pause.isOn()).toBe(false);
    pause.start();
    after(15 * MINUTE - 1);
    expect(pause.isOn()).toBe(true);
    after(1);
    expect(pause.isOn()).toBe(false);
  });

  it.each([
    ['as long as intervals.icu asks for', 40 * MINUTE, 40 * MINUTE],
    ['a day at most', 90 * DAY, DAY],
  ])('lasts %s', (_, asked, lasts) => {
    const { pause, after } = setUp();
    pause.start(asked);
    after(lasts - 1);
    expect(pause.isOn()).toBe(true);
    after(1);
    expect(pause.isOn()).toBe(false);
  });

  it('is over when the clock went back by more than a day, and can start again', () => {
    const { pause, after } = setUp();
    pause.start();
    after(-2 * DAY);
    expect(pause.isOn()).toBe(false);
    pause.start();
    expect(pause.isOn()).toBe(true);
    after(15 * MINUTE);
    expect(pause.isOn()).toBe(false);
  });

  it('is not cut short by a second one', () => {
    const { pause, after } = setUp();
    pause.start(60 * MINUTE);
    pause.start(MINUTE);
    after(59 * MINUTE);
    expect(pause.isOn()).toBe(true);
  });
});
