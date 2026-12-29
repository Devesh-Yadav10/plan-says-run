import { addDays, daysBetween, weekdayOf } from '../dates.js';
import type { DoneRun, RaceRequest, TakeoverInput } from '../takeover.js';
import type { IsoDate, RaceResult, TakenKind, TakenWorkout, Weekday } from '../types.js';
import { benchmarkRequest } from './requests.js';
import { workout } from './taken.js';

export const START = '2026-11-23';
// Tuesday of week 6
export const TODAY = '2026-12-29';
export type Ran = readonly [day: number, kind: TakenKind, km: number];
// Invented runs near the table of docs/BENCHMARK_PLAN.md; the day counts from the Monday of the week
export const RAN: readonly (readonly Ran[])[] = [
  [
    [0, 'long', 11],
    [1, 'easy', 6],
    [3, 'intervals', 7],
    [5, 'easy', 6.5],
  ],
  [
    [0, 'long', 12.2],
    [1, 'easy', 7],
    [3, 'tempo', 7.4],
    [5, 'easy', 7],
  ],
  [
    [0, 'long', 13],
    [1, 'easy', 7],
    [3, 'intervals', 8],
    [5, 'easy', 7.3],
  ],
  [
    [0, 'long', 9],
    [1, 'easy', 4.5],
    [3, 'timeTrial', 7.8],
    [5, 'easy', 4.5],
  ],
  [
    [0, 'long', 15],
    [1, 'easy', 8],
    [3, 'intervals', 8.5],
    [5, 'easy', 8],
  ],
  [[0, 'long', 17]],
];
export const TRIAL: RaceResult = {
  distanceM: 5000,
  timeS: 1470,
  date: '2026-12-17',
  source: 'timeTrial',
};
export const PACE: Record<TakenKind, number> = {
  easy: 355,
  long: 360,
  tempo: 330,
  intervals: 335,
  sharpener: 335,
  timeTrial: 325,
  race: 300,
  other: 355,
};

// Two runs at the easy floor are the least a week can hold, by level
export const LEAST_S = { 1: 40 * 60, 2: 50 * 60, 3: 60 * 60, 4: 60 * 60, 5: 70 * 60 };

export const request = (over: Partial<RaceRequest> = {}): RaceRequest => ({
  ...(benchmarkRequest() as RaceRequest),
  ...over,
});
export const workoutsOf = (
  weeks: readonly (readonly Ran[])[],
  start: IsoDate = START,
  factor = 1,
): TakenWorkout[] =>
  weeks.flatMap((week, w) =>
    week.map(([day, kind, km]) => {
      return workout(addDays(start, 7 * w + day), {
        kind,
        distanceM: Math.round(km * factor * 1000),
        movingS: Math.round(km * factor * PACE[kind]),
      });
    }),
  );
export const asDone = (workouts: readonly TakenWorkout[]): DoneRun[] =>
  workouts.map(({ date, distanceM, movingS }) => ({ date, distanceM, movingS }));
export function input(over: Partial<TakeoverInput> = {}): TakeoverInput {
  const workouts = over.workouts ?? workoutsOf(RAN);
  return {
    request: request({ fitness: { results: [TRIAL] } }),
    sourceId: 'plan-1',
    workouts,
    done: asDone(workouts),
    doneStrength: [],
    easeBack: false,
    ...over,
  };
}

export function seeded(from: number): () => number {
  let seed = from;
  return () => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    return seed / 0x80000000;
  };
}

// A runner with a plan made elsewhere, some way into it, who ran more or less of it
export function randomTakeover(random: () => number): {
  input: TakeoverInput;
  today: IsoDate;
  name: string;
} {
  const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)] as T;
  const days: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const distance = pick(['5k', '10k', 'half', 'marathon'] as const);
  const level = pick([1, 2, 3, 4, 5] as const);
  const runs = pick([3, 4, 5, 6]);
  // Its own shuffle: what a sort with a random comparator gives depends on the engine
  const shuffled = [...days];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const at = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[at]] = [shuffled[at] as Weekday, shuffled[i] as Weekday];
  }
  const available = shuffled
    .slice(0, Math.min(7, runs + pick([0, 1, 2])))
    .sort((a, b) => days.indexOf(a) - days.indexOf(b));
  const weeks = pick([4, 6, 8, 10, 13, 16, 20, 25]);
  const race = addDays(START, 7 * (weeks - 1) + pick([0, 2, 5, 6]));
  const today = addDays(START, Math.floor(random() * daysBetween(START, race)));
  const share = random() * 1.5;
  const base = { 1: 14, 2: 20, 3: 28, 4: 38, 5: 55 }[level];
  const workouts: TakenWorkout[] = [];
  for (let d = START; d <= today; d = addDays(d, 1)) {
    if (d === today && random() < 0.5) continue;
    if (!available.includes(weekdayOf(d)) || random() > share) continue;
    const kind = pick<TakenKind>(['easy', 'easy', 'long', 'intervals', 'tempo', 'other']);
    const length = (base / runs) * (kind === 'long' ? 1.5 : 0.8) * (0.7 + share / 2);
    workouts.push(...workoutsOf([[[0, kind, length]]], d));
  }
  // Runs outside the plan, some of them long, and strength that is done
  const outside: DoneRun[] = [];
  const doneStrength: IsoDate[] = [];
  for (let d = addDays(START, -14); d <= today; d = addDays(d, 1)) {
    if (random() < 0.08) {
      const metres = Math.round(((base * 1000) / runs) * (0.5 + random() * 1.5));
      outside.push({ date: d, distanceM: metres, movingS: Math.round(metres * 0.36) });
    }
    if (random() < 0.15) doneStrength.push(d);
  }
  const req = request({
    ...(random() < 0.2 && { unit: 'mi' as const }),
    race: { date: race, distance, elevation: 'flat' },
    fitness: {
      results: random() < 0.5 ? [{ ...TRIAL, date: '2026-11-20' }] : [],
      ...(random() < 0.6 && { weeklyVolumeKm: Math.round(base * (0.6 + random())) }),
    },
    runner: {
      level,
      runsPerWeek: runs,
      availableDays: available,
      longRunDay: pick(available),
      injuryHistory: random() < 0.2,
    },
    strength:
      random() < 0.4
        ? { ...request().strength, enabled: false, sessionsPerWeek: 0 as const }
        : { ...request().strength, availableDays: available },
  });
  const name = `${distance} level ${level}, ${weeks} weeks, today ${today}`;
  return {
    input: input({
      request: req,
      workouts,
      done: [...asDone(workouts), ...outside],
      doneStrength,
      easeBack: random() < 0.3,
    }),
    today,
    name,
  };
}
