import {
  MAX_TEXT_LENGTH,
  STRENGTH_MINUTES,
  daysBetween,
  distanceMetres,
  mondayOf,
  raceResult,
} from '@plansays/engine';
import type {
  Distance,
  IsoDate,
  Level,
  RaceResult,
  StandardDistance,
  StrengthMinutes,
  StrengthPrefs,
  Weekday,
} from '@plansays/engine';
import type { TakeoverPlan } from '../takeover.js';
import {
  checked,
  dayOf,
  isObject,
  lookUp,
  numberIn,
  numberOf,
  objectOf,
  positive,
  textOf,
} from './values.js';
import type { Json } from './values.js';

const LEVELS: Record<string, Level> = { BEGINNER: 2, INTERMEDIATE: 3, ADVANCED: 4, ELITE: 5 };
const DAYS: Record<string, Weekday> = {
  MONDAY: 'mon',
  TUESDAY: 'tue',
  WEDNESDAY: 'wed',
  THURSDAY: 'thu',
  FRIDAY: 'fri',
  SATURDAY: 'sat',
  SUNDAY: 'sun',
};
const TERRAIN = { FLAT: 'flat', ROLLING: 'rolling', HILLY: 'hilly' } as const;
const FOCUS = { RUNNING_FOCUS: 'running', ALL_ROUND_STRENGTH: 'overall' } as const;
const STANDARD: readonly StandardDistance[] = ['5k', '10k', 'half', 'marathon'];
const STANDARD_WITHIN_M = 200;
const MAX_WEEK_KM = 300;
const MAX_RUN_KM = 100;
// Longer races than the engine plans for still get its own answer
const MAX_RACE_KM = 1000;
const MAX_ID_LENGTH = 100;

// One of the runner's plans, with its parameters unpacked
export type Order = {
  readonly id: string;
  readonly start: IsoDate;
  readonly end?: IsoDate;
  readonly order: Json;
  readonly params: Json;
};

function paramsOf(v: unknown): Json {
  if (typeof v !== 'string') return objectOf(v);
  try {
    return objectOf(JSON.parse(v));
  } catch (e) {
    if (e instanceof SyntaxError) return {};
    throw e;
  }
}

export function ordersOf(raw: readonly unknown[]): Order[] {
  return raw.filter(isObject).flatMap((order) => {
    const params = paramsOf(order.parameters);
    const id = textOf(order.id);
    const start = dayOf(order.startDate) ?? dayOf(params.planStartDate);
    if (id === undefined || id.length > MAX_ID_LENGTH || start === undefined) return [];
    const end = dayOf(params.planEndDate) ?? raceDateOf(order, params);
    return [{ id, start, order, params, ...(end !== undefined && { end }) }];
  });
}

const raceDateOf = (order: Json, params: Json): IsoDate | undefined =>
  dayOf(params.goalRaceDate) ?? dayOf(order.raceDate);

const isOver = ({ end }: Order, today: IsoDate): boolean => end !== undefined && end < today;

// The active plan unless it is over; else the one of today, the next one, or the last one
export function currentOrder(
  orders: readonly Order[],
  activeId: string | undefined,
  today: IsoDate,
): Order | undefined {
  const active = orders.find((o) => o.id === activeId);
  if (active && !isOver(active, today)) return active;
  const byStart = [...orders].sort((a, b) => a.start.localeCompare(b.start));
  return (
    byStart.filter((o) => o.start <= today && o.end !== undefined && o.end >= today).at(-1) ??
    byStart.find((o) => o.start > today) ??
    active ??
    byStart.at(-1)
  );
}

export function raceDistance(km: unknown): Distance | undefined {
  const customM = Math.round((numberIn(km, 0, MAX_RACE_KM) ?? 0) * 1000);
  if (customM === 0) return undefined;
  return (
    STANDARD.find((d) => Math.abs(distanceMetres(d) - customM) <= STANDARD_WITHIN_M) ?? { customM }
  );
}

function raceOf({ order, params }: Order): TakeoverPlan['race'] {
  const date = raceDateOf(order, params);
  const distance = raceDistance(params.goalRaceDistance);
  const isRecovery = textOf(order.planType)?.includes('RECOVERY') === true;
  if (isRecovery || date === undefined || distance === undefined) return undefined;
  const name = textOf(textOf(order.raceName)?.replace(/[\p{Cc}\p{Cf}]/gu, ''))?.slice(
    0,
    MAX_TEXT_LENGTH,
  );
  const elevation = lookUp(TERRAIN, params.terrain);
  return {
    date,
    distance,
    ...(name !== undefined && { name }),
    ...(elevation !== undefined && { elevation }),
  };
}

// undefined when one of the days isn't known
function weekdaysOf(v: unknown): Weekday[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const days = [...new Set(v.map((d) => lookUp(DAYS, d)))];
  return days.every((d) => d !== undefined) ? days : undefined;
}

function runDaysOf(
  params: Json,
): Pick<TakeoverPlan, 'runsPerWeek' | 'availableDays' | 'longRunDay'> {
  const availableDays = weekdaysOf(params.daysAvailable);
  const runs = numberIn(params.runsPerWeek, 1, availableDays?.length ?? 7);
  const longRunDay = lookUp(DAYS, params.longRunDay);
  return {
    ...(availableDays && { availableDays }),
    ...(runs !== undefined && Number.isInteger(runs) && { runsPerWeek: runs }),
    ...(longRunDay && availableDays?.includes(longRunDay) !== false && { longRunDay }),
  };
}

function strengthOf(order: Json): Partial<StrengthPrefs> {
  const availableDays = weekdaysOf(order.strengthDaysAvailable);
  const sessions = Math.floor(positive(order.sessionsPerWeek) ?? 0);
  if (availableDays === undefined || sessions < 1) return { enabled: false };
  const minutes = positive(order.strengthTimeAvailable);
  const focus = lookUp(FOCUS, order.strengthGoal);
  const equipment: readonly unknown[] = Array.isArray(order.equipmentAvailable)
    ? order.equipmentAvailable
    : [];
  return {
    enabled: true,
    sessionsPerWeek: Math.min(
      4,
      sessions,
      availableDays.length,
    ) as StrengthPrefs['sessionsPerWeek'],
    availableDays,
    ...(focus !== undefined && { focus }),
    ...(minutes !== undefined && { minutes: nearestMinutes(minutes) }),
    equipment: equipment.includes('BARBELL')
      ? 'gym'
      : equipment.includes('DB') || equipment.includes('KB')
        ? 'dumbbells'
        : 'none',
  };
}

// The longer of two as near
const nearestMinutes = (minutes: number): StrengthMinutes =>
  STRENGTH_MINUTES.reduce((best, m) =>
    Math.abs(m - minutes) <= Math.abs(best - minutes) ? m : best,
  );

// What the runner said they can run, dated on the day the plan was made. That day is in UTC, as the
// file has no zone for it, so it can be a day ahead
export function benchmarkOf(
  { order, params, start }: Order,
  today: IsoDate,
): RaceResult | undefined {
  const distance = raceDistance(params.benchmarkRaceDistance);
  const timeS = numberOf(params.benchmarkRaceTime);
  const made = numberIn(order.createdOn, 1, 4e12);
  const day =
    made === undefined
      ? (dayOf(order.createdOn) ?? start)
      : new Date(made).toISOString().slice(0, 10);
  const date = day < today ? day : today;
  if (distance === undefined || timeS === undefined) return undefined;
  return checked(() =>
    raceResult({ distanceM: distanceMetres(distance), timeS: Math.round(timeS), date }, 'result'),
  );
}

export function answersOf(
  found: Order,
  today: IsoDate,
): Omit<TakeoverPlan, 'results' | 'workouts'> {
  const { id, start, order, params } = found;
  const race = raceOf(found);
  const isAhead = daysBetween(today, start) > 0;
  const level = lookUp(LEVELS, order.runningAbility);
  const weeklyVolumeKm = numberIn(params.currentWeeklyMileage, 0, MAX_WEEK_KM);
  const longestRunKm = numberIn(params.currentLongestRun, 0, MAX_RUN_KM);
  return {
    sourceId: id,
    start: isAhead ? start : mondayOf(start),
    status:
      race === undefined ? 'noRace' : race.date < today ? 'over' : isAhead ? 'ahead' : 'running',
    ...(race && { race }),
    ...(level !== undefined && { level }),
    ...runDaysOf(params),
    ...(weeklyVolumeKm !== undefined && { weeklyVolumeKm }),
    ...(longestRunKm !== undefined && { longestRunKm }),
    strength: strengthOf(order),
  };
}
