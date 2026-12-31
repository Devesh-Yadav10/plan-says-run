import { WEEKDAYS, addDays, daysBetween, weekdayOf } from './dates.js';
import type { UnscopedReason } from './reasons.js';
import { isHardRole } from './skeleton.js';
import type { Role } from './skeleton.js';
import { sessionId } from './steps.js';
import {
  STRENGTH_CORE_MAX_MINUTES,
  STRENGTH_CORE_ONLY_PHASES,
  STRENGTH_DOWNGRADED_MINUTES,
  STRENGTH_INTENSITY_BY_PHASE,
  STRENGTH_INTENSITY_ORDER,
  STRENGTH_MIN_HARD_GAP_DAYS,
  STRENGTH_MIN_LEG_GAP_DAYS,
  STRENGTH_RACE_FREE_DAYS,
  STRENGTH_TYPES_BY_FOCUS,
} from './tables.js';
import type { StrengthIntensity, StrengthType } from './tables.js';
import type {
  IsoDate,
  PhaseName,
  Reason,
  StrengthPlacement,
  StrengthMinutes,
  StrengthPrefs,
  StrengthSession,
  Week,
  Weekday,
} from './types.js';

export interface StrengthInput {
  readonly roles: Record<Weekday, Role>;
  readonly nextWeekFirstHard: Weekday | undefined;
  readonly prevWeekLastRole: Role | undefined;
  readonly prevSundayStrength: StrengthType | undefined;
  readonly prefs: StrengthPrefs;
  readonly phase: PhaseName;
  readonly isCutback: boolean;
  readonly raceDate: IsoDate | undefined; // the goal race, in whichever week it is
  readonly weekStart: IsoDate;
}

interface Wanted {
  readonly type: StrengthType;
  readonly minutes: StrengthMinutes;
  readonly aim?: Weekday; // the day it goes on when that is free
  readonly insteadOf?: StrengthType; // the leg session whose place it takes
}
type Placed = ReadonlyMap<Weekday, Wanted>;

// The strength on the Sunday of a week, which the Monday after it goes by
export const strengthOnSunday = (w: Week | undefined): StrengthType | undefined =>
  w?.sessions.find(
    (s): s is StrengthSession => s.kind === 'strength' && weekdayOf(s.date) === 'sun',
  )?.type;

const index = (d: Weekday): number => WEEKDAYS.indexOf(d);
const isLower = (type: StrengthType): boolean => type === 'lower' || type === 'full';

function sessionIntensity(phase: PhaseName, isCutback: boolean): StrengthIntensity {
  const base = STRENGTH_INTENSITY_ORDER.indexOf(STRENGTH_INTENSITY_BY_PHASE[phase]);
  const step = isCutback ? Math.max(0, base - 1) : base;
  return STRENGTH_INTENSITY_ORDER[step] as StrengthIntensity;
}

function placementReason(type: StrengthType, role: Role): StrengthPlacement {
  if (role === 'quality') return isLower(type) ? 'withHardRun' : 'qualityDay';
  return role === 'rest' ? 'restDay' : 'easyDay';
}

export function strengthSession(
  date: IsoDate,
  type: StrengthType,
  intensity: StrengthIntensity,
  minutes: StrengthMinutes,
  slot: 'A' | 'B',
  why: Reason[],
): StrengthSession {
  return {
    kind: 'strength',
    id: sessionId(date, 'strength', 1),
    date,
    type,
    intensity,
    minutes,
    slot,
    why,
  };
}

// Every set of `count` days that are far enough apart for leg work, the first days first
function daySets(days: readonly Weekday[], count: number): Weekday[][] {
  if (count === 0) return [[]];
  return days.flatMap((day, i) =>
    daySets(days.slice(i + 1), count - 1)
      .filter((others) =>
        others.every((d) => Math.abs(index(d) - index(day)) >= STRENGTH_MIN_LEG_GAP_DAYS),
      )
      .map((others) => [day, ...others]),
  );
}

// How often the same type comes on two days in a row, also after the Sunday before
function repeats(placed: Placed, sunday: StrengthType | undefined): number {
  const types = [sunday, ...WEEKDAYS.map((d) => placed.get(d)?.type)];
  return types.filter((type, i) => type !== undefined && type === types[i + 1]).length;
}

// The sessions on the days left, the best days first, with as few repeats as possible. What finds no
// day is left out, the last first
function fillDays(
  days: readonly Weekday[],
  placed: Placed,
  sessions: readonly Wanted[],
  sunday: StrengthType | undefined,
): Placed {
  const [session, ...rest] = sessions;
  const free = days.filter((d) => !placed.has(d));
  if (!session || free.length === 0) return placed;
  const aimed = free.filter((d) => d === session.aim);
  let best: Placed | undefined;
  for (const day of aimed.length > 0 ? aimed : free) {
    const filled = fillDays(days, new Map([...placed, [day, session]]), rest, sunday);
    if (!best || repeats(filled, sunday) < repeats(best, sunday)) best = filled;
    if (repeats(best, sunday) === 0) break;
  }
  return best ?? placed;
}

export function placeStrength(input: StrengthInput): {
  sessions: StrengthSession[];
  reasons: UnscopedReason[];
} {
  const { prefs, roles, raceDate, prevSundayStrength: sunday } = input;
  if (!prefs.enabled || prefs.sessionsPerWeek === 0) return { sessions: [], reasons: [] };

  const dateOf = (day: Weekday): IsoDate => addDays(input.weekStart, index(day));
  const daysToRace = (day: Weekday): number =>
    raceDate === undefined ? Infinity : daysBetween(dateOf(day), raceDate);
  const isRaceWeek =
    raceDate !== undefined && daysToRace('mon') >= 0 && daysToRace('mon') < WEEKDAYS.length;
  // The day after a race is for rest, never strength
  const afterRace = (day: Weekday): boolean =>
    index(day) > 0 && roles[WEEKDAYS[index(day) - 1] as Weekday] === 'race';
  const strengthDays = WEEKDAYS.filter(
    (d) =>
      prefs.availableDays.includes(d) && !afterRace(d) && daysToRace(d) > STRENGTH_RACE_FREE_DAYS,
  );
  const byRole = (['rest', 'easy', 'quality'] as const).flatMap((role) =>
    strengthDays.filter((d) => roles[d] === role),
  );

  const coreOnly = isRaceWeek || STRENGTH_CORE_ONLY_PHASES.includes(input.phase);
  const base = sessionIntensity(input.phase, input.isCutback);
  const level = coreOnly ? 'light' : base;
  const types = STRENGTH_TYPES_BY_FOCUS[prefs.focus][prefs.sessionsPerWeek];
  const lowers = types.filter(isLower);

  const daysToNextHard = (day: Weekday): number => {
    const next = WEEKDAYS.findIndex((d, i) => i > index(day) && isHardRole(roles[d]));
    if (next >= 0) return next - index(day);
    if (input.nextWeekFirstHard) return 7 - index(day) + index(input.nextWeekFirstHard);
    return Infinity;
  };
  const afterLongRun = (day: Weekday): boolean =>
    (index(day) === 0 ? input.prevWeekLastRole : roles[WEEKDAYS[index(day) - 1] as Weekday]) ===
    'long';
  const afterLegs = (day: Weekday): boolean =>
    index(day) === 0 && sunday !== undefined && isLower(sunday);
  // Light lower is exempt from the hard-day gap but never follows the long run or other leg work
  const lowerLegal = (day: Weekday): boolean =>
    !afterLongRun(day) &&
    !afterLegs(day) &&
    (level === 'light' || daysToNextHard(day) >= STRENGTH_MIN_HARD_GAP_DAYS);

  // Leg work that finds no hard run to go with is on an easy or rest day, as if legs went on
  // separate days
  const lowerDays = [
    ...(prefs.legDay === 'withHardRuns'
      ? strengthDays.filter((d) => roles[d] === 'quality')
      : []
    ).sort((a, b) => daysToNextHard(b) - daysToNextHard(a) || index(a) - index(b)),
    ...strengthDays.filter((d) => roles[d] === 'easy' || roles[d] === 'rest'),
  ];
  const legalDays = coreOnly ? [] : lowerDays.filter(lowerLegal);

  const wanted = (type: StrengthType): Wanted => ({
    type,
    minutes:
      type === 'core' && prefs.minutes > STRENGTH_CORE_MAX_MINUTES
        ? STRENGTH_CORE_MAX_MINUTES
        : prefs.minutes,
  });
  const others = isRaceWeek
    ? []
    : [...types.filter((t) => t === 'upper'), ...types.filter((t) => t === 'core')].map(wanted);

  // The week with legs on `legDays`. The first leg session without a day becomes a short core one,
  // the second what the week has less of. Too few days cost that one first
  const weekWith = (legDays: readonly Weekday[]): { placed: Placed; left: Wanted[] } => {
    const legs = new Map(legDays.map((day, i) => [day, wanted(lowers[i] as StrengthType)]));
    const [aim] = coreOnly ? [] : lowerDays;
    const short: Wanted[] =
      legDays.length > 0
        ? []
        : [
            {
              type: 'core',
              minutes: STRENGTH_DOWNGRADED_MINUTES,
              insteadOf: lowers[0] as StrengthType,
              ...(aim && { aim }),
            },
          ];
    const sessions = [...short, ...others];
    if (!isRaceWeek && legDays.length + short.length < lowers.length) {
      const count = (type: StrengthType) => sessions.filter((s) => s.type === type).length;
      const type = count('upper') <= count('core') ? 'upper' : 'core';
      sessions.push({ ...wanted(type), insteadOf: lowers[1] as StrengthType });
    }
    const placed = fillDays(byRole, legs, sessions, sunday);
    const kept = [...placed.values()];
    return { placed, left: sessions.filter((s) => !kept.includes(s)) };
  };
  const legSets = lowers
    .map((_, i) => daySets(legalDays, lowers.length - i))
    .find((sets) => sets.length > 0) ?? [[]];
  const withHardRun = (days: readonly Weekday[]): number =>
    days.filter((d) => roles[d] === 'quality').length;
  const mostWithHardRuns = Math.max(...legSets.map(withHardRun));
  const [week] = legSets
    .filter((days) => withHardRun(days) === mostWithHardRuns)
    .map(weekWith)
    .sort((a, b) => repeats(a.placed, sunday) - repeats(b.placed, sunday));
  const { placed = new Map<Weekday, Wanted>(), left = [] } = week ?? {};

  const reasons: UnscopedReason[] = [
    ...[...placed.values()].flatMap(({ type, insteadOf }): UnscopedReason[] =>
      insteadOf
        ? [
            {
              code: 'STRENGTH_DOWNGRADED',
              params: {
                from: { type: insteadOf, intensity: base },
                to: { type, intensity: level },
              },
            },
          ]
        : [],
    ),
    ...left.map(({ type, insteadOf }): UnscopedReason => ({
      code: 'STRENGTH_DROPPED',
      params: { type: insteadOf ?? type },
    })),
  ];
  const seen = new Set<StrengthType>();
  const sessions = WEEKDAYS.flatMap((day) => {
    const session = placed.get(day);
    if (!session) return [];
    const { type, minutes } = session;
    const slot = seen.has(type) ? 'B' : 'A';
    seen.add(type);
    return [
      strengthSession(dateOf(day), type, level, minutes, slot, [
        { code: 'STRENGTH_PLACEMENT', params: { type, reason: placementReason(type, roles[day]) } },
      ]),
    ];
  });
  return { sessions, reasons };
}
