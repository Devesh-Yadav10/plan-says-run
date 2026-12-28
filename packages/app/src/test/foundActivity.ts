import type { FoundActivity } from '../lib/intervals/client';

// Entries of the list of intervals.icu
export const foundActivity = (
  id: string,
  date: string,
  over: Partial<FoundActivity> = {},
): FoundActivity => ({
  id,
  date,
  source: 'COROS',
  type: 'Run',
  start: `${date}T07:00:00.000Z`,
  elapsedS: 1800,
  movingS: 1800,
  distanceM: 6000,
  indoor: false,
  analyzed: true,
  ...over,
});

export const garminStub = (id: string, date: string): FoundActivity => ({
  id,
  date,
  source: 'GARMIN_CONNECT',
  indoor: false,
  analyzed: false,
});
