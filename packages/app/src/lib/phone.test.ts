import { expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ name: 'web' }));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => platform.name } }));

import { device, phone } from './phone';
import type { Phone } from './phone';

const NOTHING: Phone = {
  native: false,
  appleWatch: false,
  health: undefined,
  calendar: false,
  watchServices: false,
  openGym: false,
  runChecks: false,
  swipeBack: false,
  welcome: false,
};

it('can do everything on the iPhone', () => {
  platform.name = 'ios';
  expect(phone()).toEqual({
    native: true,
    appleWatch: true,
    health: 'apple',
    calendar: true,
    watchServices: true,
    openGym: true,
    runChecks: false,
    swipeBack: true,
    welcome: true,
  });
});

it('has the native functions, intervals.icu, openGym, Health Connect, its background check, the calendar and the welcome on Android, and no Apple Watch', () => {
  platform.name = 'android';
  expect(phone()).toEqual({
    ...NOTHING,
    native: true,
    health: 'connect',
    calendar: true,
    watchServices: true,
    openGym: true,
    runChecks: true,
    welcome: true,
  });
});

it('can do none of it in a browser', () => {
  platform.name = 'web';
  expect(phone()).toEqual(NOTHING);
});

it.each([
  ['ios', 'iPhone'],
  ['android', 'android'],
  ['web', 'browser'],
])('names a device on %s: %s', (name, said) => {
  platform.name = name;
  expect(device()).toBe(said);
});
