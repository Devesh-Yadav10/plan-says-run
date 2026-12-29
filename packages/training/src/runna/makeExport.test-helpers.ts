import { makeZip } from './makeZip.test-helpers.js';
import type { ZipFile } from './makeZip.test-helpers.js';

// An invented runner: nothing here comes from a real export
export const HOUR_MS = 3_600_000;
export const TODAY = '2025-04-08';
export const PLAN = 'order-spring';

type Json = Record<string, unknown>;

export const parameters = (over: Json = {}): Json => ({
  runsPerWeek: 4,
  daysAvailable: ['TUESDAY', 'WEDNESDAY', 'FRIDAY', 'SUNDAY'],
  longRunDay: 'SUNDAY',
  goalRaceDistance: 10,
  goalRaceDate: '2025-05-04',
  planStartDate: '2025-03-05',
  planEndDate: '2025-05-04',
  benchmarkRaceDistance: 5,
  benchmarkRaceTime: 1530,
  terrain: 'ROLLING',
  currentWeeklyMileage: 22,
  currentLongestRun: 9,
  ...over,
});

export const order = (over: Json = {}, params: Json = {}): Json => ({
  id: PLAN,
  planType: 'TEN_K_V2',
  startDate: '2025-03-05',
  raceDate: '2025-05-04',
  raceName: 'Harbour Loop',
  runningAbility: 'INTERMEDIATE',
  strengthDaysAvailable: ['MONDAY', 'THURSDAY'],
  strengthTimeAvailable: '40',
  sessionsPerWeek: 2,
  equipmentAvailable: ['DB', 'BENCH'],
  strengthGoal: 'RUNNING_FOCUS',
  createdOn: Date.parse('2025-03-01T09:00:00Z'),
  parameters: JSON.stringify(parameters(params)),
  status: 'COMPLETE',
  ...over,
});

export type Workout = {
  id: string;
  start: string; // an instant
  km?: number;
  movingS?: number;
  totalS?: number;
  tzOffset?: number;
  week?: number;
  kind?: string;
  plan?: string;
  over?: Json;
  summary?: Json;
};

export const activity = ({
  id,
  start,
  km = 6,
  movingS = km * 360,
  totalS = movingS + 30,
  tzOffset = HOUR_MS,
  week = 1,
  kind = 'EASY_RUN',
  plan = PLAN,
  over = {},
  summary = {},
}: Workout): Json => ({
  id,
  type: 'RUN',
  recordType: 'APPLE_WATCH',
  createdOn: Date.parse(start),
  tzOffset,
  summary: {
    distance: km * 1000,
    movingTime: movingS * 1000,
    totalTime: totalS * 1000,
    averageHeartRate: 141,
    elevationGain: 35,
    ...summary,
  },
  fastestTimes: [],
  orderId: plan,
  workoutId: `${plan}_plan_week_${week}_${kind}_0`,
  ...over,
});

export const strava = (of: Json): Json => ({
  ...of,
  id: `strava-${String(of.id)}`,
  recordType: 'STRAVA',
});

export type ExportFiles = {
  user?: unknown;
  orders?: unknown;
  activities?: unknown;
  recordings?: Record<string, Uint8Array>;
  more?: readonly ZipFile[];
};

export const USER = {
  activeOrder: PLAN,
  dateOfBirth: '1990-02-03',
  unitOfMeasurement: 'KILOMETERS',
  email: 'runner@example.com',
};

export function makeExport({
  user = USER,
  orders = [order()],
  activities = [],
  recordings = {},
  more = [],
}: ExportFiles = {}): Blob {
  return new Blob([
    makeZip([
      { name: 'user.json', data: JSON.stringify(user) },
      { name: 'orders.json', data: JSON.stringify(orders) },
      { name: 'activities.json', data: JSON.stringify(activities) },
      ...Object.entries(recordings).map(([id, data]) => ({ name: `fit-files/${id}.fit`, data })),
      ...more,
    ]),
  ]);
}
