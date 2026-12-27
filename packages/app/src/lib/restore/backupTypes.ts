import { Capacitor } from '@capacitor/core';

// What the file picker offers. Android 9 doesn't know the ending .json, so its files have no type of
// their own there
export const backupTypes = (): string =>
  Capacitor.getPlatform() === 'android'
    ? 'application/json,application/octet-stream'
    : 'application/json,.json';
