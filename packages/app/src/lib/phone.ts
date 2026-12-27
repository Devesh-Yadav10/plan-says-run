import { Capacitor } from '@capacitor/core';

// What this device can do. All false in a browser
export type Phone = {
  native: boolean; // files, server key, theme, haptics, save dialog
  appleWatch: boolean; // WatchScheduler
  health: boolean; // RunImport
  calendar: boolean; // CalendarSync
  watchServices: boolean; // intervals.icu
  swipeBack: boolean; // the iOS edge swipe
  welcome: boolean;
};

export function phone(): Phone {
  const platform = Capacitor.getPlatform();
  const iPhone = platform === 'ios';
  const native = iPhone || platform === 'android';
  return {
    native,
    appleWatch: iPhone,
    health: iPhone,
    calendar: iPhone,
    watchServices: native,
    swipeBack: iPhone,
    welcome: iPhone,
  };
}
