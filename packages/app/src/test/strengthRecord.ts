import type { ActivityRecord, IsoDate } from '@plansays/engine';

// A strength workout of 62 minutes from Health, at 18:00
export const strengthRecord = (
  date: IsoDate,
  more: Partial<ActivityRecord> = {},
): ActivityRecord => ({
  id: `strength-${date}`,
  source: { bundleId: 'com.apple.health.test' },
  start: `${date}T18:00:00.000Z`,
  end: `${date}T19:02:00.000Z`,
  date,
  type: 'strength',
  durationS: 3720,
  avgHr: 112.4,
  ...more,
});

// A second one, later that day
export const eveningRecord = (date: IsoDate): ActivityRecord =>
  strengthRecord(date, {
    id: `evening-${date}`,
    start: `${date}T20:00:00.000Z`,
    end: `${date}T20:20:00.000Z`,
    durationS: 1200,
  });
