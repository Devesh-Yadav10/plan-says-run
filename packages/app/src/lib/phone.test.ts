import { expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ name: 'web' }));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => platform.name } }));

import { phone } from './phone';
import type { Phone } from './phone';

const NOTHING: Phone = {
  native: false,
  appleWatch: false,
  health: false,
  calendar: false,
  watchServices: false,
  swipeBack: false,
  welcome: false,
};

it('can do everything on the iPhone', () => {
  platform.name = 'ios';
  expect(phone()).toEqual({
    native: true,
    appleWatch: true,
    health: true,
    calendar: true,
    watchServices: true,
    swipeBack: true,
    welcome: true,
  });
});

it('has the native functions and intervals.icu on Android, and nothing of the iPhone', () => {
  platform.name = 'android';
  expect(phone()).toEqual({ ...NOTHING, native: true, watchServices: true });
});

it('can do none of it in a browser', () => {
  platform.name = 'web';
  expect(phone()).toEqual(NOTHING);
});
