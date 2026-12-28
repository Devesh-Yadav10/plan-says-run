import { Capacitor } from '@capacitor/core';
import type { Device } from '@plansays/text';

// What this device can do. All false in a browser
export type Phone = {
  native: boolean; // files, server key, theme, haptics, save dialog
  appleWatch: boolean; // WatchScheduler
  health: boolean; // RunImport
  calendar: boolean; // CalendarSync
  watchServices: boolean; // intervals.icu
  runChecks: boolean; // RunChecks
  swipeBack: boolean; // the iOS edge swipe
  welcome: boolean;
};

export function phone(): Phone {
  const platform = Capacitor.getPlatform();
  const iPhone = platform === 'ios';
  const android = platform === 'android';
  const native = iPhone || android;
  return {
    native,
    appleWatch: iPhone,
    health: iPhone,
    calendar: iPhone,
    watchServices: native,
    runChecks: android,
    swipeBack: iPhone,
    welcome: native,
  };
}

// What the texts call this device
export function device(): Device {
  switch (Capacitor.getPlatform()) {
    case 'ios':
      return 'iPhone';
    case 'android':
      return 'android';
    default:
      return 'browser';
  }
}
