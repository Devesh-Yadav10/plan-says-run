import { addDays, daysBetween, WEEKDAYS, weekdayOf } from './dates.js';
import { benchmarkRequest } from './fixtures/requests.js';
import { RUNNERS } from './fixtures/runners.js';
import { generatePlan, recoveryRestRoles } from './generate.js';
import { getTemplate } from './library.js';
import { strengthWorkoutId } from './openGymWorkouts.js';
import { isHardRole } from './skeleton.js';
import type { Role } from './skeleton.js';
import type {
  IsoDate,
  Plan,
  PlanRequest,
  Session,
  StrengthPrefs,
  StrengthSession,
  Week,
  Weekday,
} from './types.js';

// Every plan with every choice about strength that decides what falls on which day. Equipment,
// experience and injury don't: the exercises have their own test

const isStrength = (s: Session): s is StrengthSession => s.kind === 'strength';
const isLeg = (s: StrengthSession): boolean => s.type === 'lower' || s.type === 'full';
const strengthOf = (w: Week | undefined): StrengthSession[] => w?.sessions.filter(isStrength) ?? [];

const race = benchmarkRequest() as Extract<PlanRequest, { kind: 'race' }>;
// The examples race on a Sunday
const RACE_DATES = ['2027-01-18', '2027-01-19', '2027-01-20', '2027-01-21', '2027-01-23'];
const PLANS: Record<string, PlanRequest> = {
  ...RUNNERS,
  // Sunday and the Monday after it are both clear of the hard runs
  'benchmark, long run on fri': {
    ...race,
    runner: {
      ...race.runner,
      runsPerWeek: 3,
      availableDays: ['wed', 'fri', 'sat'],
      longRunDay: 'fri',
    },
  },
  ...Object.fromEntries(
    RACE_DATES.map((date) => [
      `benchmark, race on ${weekdayOf(date)}`,
      { ...race, race: { ...race.race, date } },
    ]),
  ),
};

const DAY_SETS: readonly (readonly Weekday[])[] = [
  WEEKDAYS,
  ['mon', 'wed', 'thu', 'sat'],
  ['tue', 'wed', 'fri', 'sun'],
  ['mon', 'tue', 'wed', 'thu', 'fri'],
  ['tue', 'thu', 'sat'],
  ['mon', 'wed'],
  ['mon', 'tue', 'sun'],
  ['fri', 'sat'],
  ['wed', 'thu', 'fri', 'sat'],
  ['thu'],
];

const SETUPS: readonly StrengthPrefs[] = (['overall', 'running'] as const).flatMap((focus) =>
  ([1, 2, 3, 4] as const).flatMap((sessionsPerWeek) =>
    (['withHardRuns', 'separate'] as const).flatMap((legDay) =>
      DAY_SETS.filter((days) => days.length >= sessionsPerWeek).map((availableDays, i) => ({
        enabled: true,
        focus,
        sessionsPerWeek,
        legDay,
        availableDays,
        minutes: ([60, 20, 45, 75, 30] as const)[i % 5] ?? 60,
        equipment: 'gym' as const,
      })),
    ),
  ),
);

interface Case {
  readonly plan: Plan;
  readonly prefs: StrengthPrefs;
}

const raceDateOf = (plan: Plan): IsoDate | undefined =>
  plan.request.kind === 'race' ? plan.request.race.date : undefined;
const isRaceWeek = (plan: Plan, w: Week): boolean => {
  const date = raceDateOf(plan);
  return date !== undefined && w.startDate <= date && date <= addDays(w.startDate, 6);
};
const dateIn = (w: Week, day: Weekday): IsoDate => addDays(w.startDate, WEEKDAYS.indexOf(day));

const roleOn = (plan: Plan, date: IsoDate): Role => {
  const on = plan.weeks.flatMap((w) => w.sessions).filter((s) => s.date === date);
  if (on.some((s) => s.kind === 'race')) return 'race';
  const run = on.find((s) => s.kind === 'run');
  if (run?.kind !== 'run' || run.nameId === 'easy-walk') return 'rest';
  // The longest run/walk session stands for the long run of its week
  if (run.nameId === 'run-walk') {
    const week = plan.weeks.find((w) => w.sessions.includes(run));
    const lengths = week?.sessions.map((s) =>
      s.kind === 'run' && s.nameId === 'run-walk' ? s.estimatedDurationS : 0,
    );
    return run.estimatedDurationS === Math.max(...(lengths ?? [])) ? 'long' : 'easy';
  }
  return getTemplate(run.templateId).role;
};

// The days a leg session could be on, by the runs alone
function legDays({ plan, prefs }: Case, w: Week, light: boolean): IsoDate[] {
  const withHardRuns =
    prefs.legDay === 'withHardRuns' &&
    WEEKDAYS.some((d) => roleOn(plan, dateIn(w, d)) === 'quality');
  const raceDate = raceDateOf(plan);
  return prefs.availableDays
    .map((d) => dateIn(w, d))
    .filter((date) => {
      const role = roleOn(plan, date);
      if (role === 'long' || role === 'race') return false;
      if (role === 'quality' && !withHardRuns) return false;
      if (roleOn(plan, addDays(date, -1)) === 'long') return false;
      if (raceDate !== undefined && daysBetween(date, raceDate) <= 2) return false;
      return light || !isHardRole(roleOn(plan, addDays(date, 1)));
    })
    .sort();
}

// The days left for strength: not the one of the long run, a race, or the rest days after one
function openDays({ plan, prefs }: Case, w: Week): IsoDate[] {
  const raceDate = raceDateOf(plan);
  const { request } = plan;
  const rest = request.kind === 'recovery' ? recoveryRestRoles(request, w.startDate) : {};
  return prefs.availableDays
    .filter((d) => rest[d] === undefined)
    .map((d) => dateIn(w, d))
    .filter((date) => roleOn(plan, date) !== 'long')
    .filter((date) => raceDate === undefined || daysBetween(date, raceDate) > 2);
}

const isCoreOnly = (w: Week): boolean => w.phase === 'runWalk' || w.phase === 'recovery';
const fullWeeks = (plan: Plan): Week[] =>
  plan.weeks.filter((w) => w.index >= 1 && !isRaceWeek(plan, w));
const lineOf = (w: Week): string =>
  strengthOf(w)
    .map((s) => `${weekdayOf(s.date)} ${s.type} ${s.minutes}`)
    .join(', ');

// The setups and weeks for which `broken` says what is wrong
function problems(cases: readonly Case[], broken: (c: Case) => readonly string[]): string[] {
  return cases.flatMap((c) => {
    const { focus, sessionsPerWeek, legDay, availableDays } = c.prefs;
    const setup = `${focus} ${sessionsPerWeek} ${legDay} ${availableDays.join('-')}`;
    return broken(c).map((what) => `${setup}: ${what}`);
  });
}

describe.each(Object.entries(PLANS))('a strength week at any setting: %s', (_, request) => {
  const cases = SETUPS.map((prefs) => ({
    prefs,
    plan: generatePlan({ ...request, strength: prefs }),
  }));

  it('changes no run', () => {
    const runs = (plan: Plan) =>
      plan.weeks.map((w) => ({ ...w, sessions: w.sessions.filter((s) => !isStrength(s)) }));
    const without = runs(
      generatePlan({ ...request, strength: { ...request.strength, enabled: false } }),
    );
    for (const { plan } of cases) expect(runs(plan)).toEqual(without);
  });

  it('has a day between leg days, also from one week to the next', () => {
    const inARow = ({ plan }: Case) => {
      const legs = plan.weeks.flatMap(strengthOf).filter(isLeg);
      return legs
        .filter((s, i) => i > 0 && daysBetween((legs[i - 1] as StrengthSession).date, s.date) < 2)
        .map((s) => `legs on ${s.date} and the day before`);
    };
    expect(problems(cases, inARow)).toEqual([]);
  });

  it('keeps leg days clear of the hard runs', () => {
    const tooClose = (c: Case) =>
      c.plan.weeks.flatMap((w) =>
        strengthOf(w)
          .filter((s) => isLeg(s) && !legDays(c, w, s.intensity === 'light').includes(s.date))
          .map((s) => `legs on ${s.date}`),
      );
    expect(problems(cases, tooClose)).toEqual([]);
  });

  it('has core of 30 minutes at most, and shorter when the runner asks for it', () => {
    const tooLong = ({ plan, prefs }: Case) =>
      plan.weeks
        .flatMap(strengthOf)
        .filter((s) => s.type === 'core' && s.minutes > Math.min(prefs.minutes, 30))
        .filter((s) => s.minutes !== 20)
        .map((s) => `${s.minutes} min on ${s.date}`);
    expect(problems(cases, tooLong)).toEqual([]);
  });

  it('has the length the runner asked for in upper body and leg sessions', () => {
    const other = ({ plan, prefs }: Case) =>
      plan.weeks
        .flatMap(strengthOf)
        .filter((s) => s.type !== 'core' && s.minutes !== prefs.minutes)
        .map((s) => `${s.minutes} min on ${s.date}`);
    expect(problems(cases, other)).toEqual([]);
  });

  it('has nothing in the last two days before the race, and nothing after it', () => {
    const tooLate = ({ plan }: Case) => {
      const date = raceDateOf(plan);
      if (date === undefined) return [];
      return plan.weeks
        .flatMap(strengthOf)
        .filter((s) => daysBetween(s.date, date) <= 2)
        .map((s) => `${s.type} on ${s.date}`);
    };
    expect(problems(cases, tooLate)).toEqual([]);
  });

  it('has only the race week workout in race week, where a day is left for it', () => {
    const others = ({ plan, prefs }: Case) =>
      plan.weeks
        .filter((w) => isRaceWeek(plan, w))
        .filter((w) => {
          const days = prefs.availableDays.filter(
            (d) => daysBetween(dateIn(w, d), raceDateOf(plan) as IsoDate) >= 3,
          );
          const workouts = strengthOf(w).map((s) => strengthWorkoutId(plan, s.id));
          return workouts.join() !== (days.length > 0 ? 'raceWeek' : '');
        })
        .map((w) => `week ${w.index} has ${lineOf(w)}`);
    expect(problems(cases, others)).toEqual([]);
  });

  it('loses no session outside race week where a day is left for it', () => {
    const fewer = (c: Case) =>
      fullWeeks(c.plan)
        .filter(
          (w) => strengthOf(w).length !== Math.min(c.prefs.sessionsPerWeek, openDays(c, w).length),
        )
        .map((w) => `week ${w.index} has ${lineOf(w) || 'nothing'}`);
    expect(problems(cases, fewer)).toEqual([]);
  });

  it('has legs as often as the focus asks for where the days allow it', () => {
    const wrong = (c: Case) =>
      fullWeeks(c.plan)
        .filter((w) => !isCoreOnly(w))
        .filter((w) => {
          const { focus, sessionsPerWeek } = c.prefs;
          const wanted = sessionsPerWeek === 4 || (focus === 'running' && sessionsPerWeek === 3);
          const light = strengthOf(w).every((s) => s.intensity === 'light');
          const sunday = addDays(w.startDate, -1);
          const before = c.plan.weeks
            .flatMap(strengthOf)
            .some((s) => isLeg(s) && s.date === sunday);
          const days = legDays(c, w, light).filter((d) => !before || d !== w.startDate);
          const pair = days.some((a) => days.some((b) => daysBetween(a, b) >= 2));
          const possible = wanted && pair ? 2 : Math.min(days.length, 1);
          return strengthOf(w).filter(isLeg).length !== possible;
        })
        .map((w) => `week ${w.index} (${w.phase}) has ${lineOf(w)}`);
    expect(problems(cases, wrong)).toEqual([]);
  });

  it('fills up with upper body and core as the focus asks for', () => {
    const TYPES = {
      overall: { 1: 'full', 2: 'lower upper', 3: 'core lower upper', 4: 'lower lower upper upper' },
      running: { 1: 'lower', 2: 'core lower', 3: 'core lower lower', 4: 'core lower lower upper' },
    } as const;
    // What takes the place of legs without a day
    const OTHERS = {
      overall: {
        1: ['core'],
        2: ['core upper'],
        3: ['core core upper'],
        4: ['core lower upper upper', 'core core upper upper'],
      },
      running: {
        1: ['core'],
        2: ['core core'],
        3: ['core lower upper', 'core core upper'],
        4: ['core lower upper upper', 'core core upper upper'],
      },
    } as const;
    const wrong = ({ plan, prefs }: Case) =>
      fullWeeks(plan)
        .filter((w) => strengthOf(w).length === prefs.sessionsPerWeek)
        .filter((w) => {
          const { focus, sessionsPerWeek } = prefs;
          const types = strengthOf(w)
            .map((s) => s.type)
            .sort()
            .join(' ');
          const n = sessionsPerWeek as 1 | 2 | 3 | 4;
          return ![TYPES[focus][n], ...OTHERS[focus][n]].some((allowed) => allowed === types);
        })
        .map((w) => `week ${w.index} (${w.phase}) has ${lineOf(w)}`);
    expect(problems(cases, wrong)).toEqual([]);
  });

  it('never has the same workout twice in a week, but for light legs and core of 20 minutes', () => {
    const twice = ({ plan, prefs }: Case) =>
      plan.weeks
        .filter((w) => {
          const ids = strengthOf(w).map((s) => strengthWorkoutId(plan, s.id));
          const checked = ids.filter(
            (id) => id !== 'legsLight' && (id !== 'core' || prefs.minutes !== 20),
          );
          return new Set(checked).size !== checked.length;
        })
        .map((w) => `week ${w.index} has ${lineOf(w)}`);
    expect(problems(cases, twice)).toEqual([]);
  });

  it('has the same type on consecutive days only where no other order is possible', () => {
    // Whether types on days have neighbours of the same type
    const clashes = (types: ReadonlyMap<IsoDate, string>): number =>
      [...types].filter(([date, type]) => types.get(addDays(date, 1)) === type).length;
    const fewestClashes = (
      days: readonly IsoDate[],
      types: readonly string[],
      placed: ReadonlyMap<IsoDate, string>,
    ): number => {
      const [type, ...rest] = types;
      if (type === undefined) return clashes(placed);
      return Math.min(
        ...days
          .filter((d) => !placed.has(d))
          .map((d) => fewestClashes(days, rest, new Map([...placed, [d, type]]))),
      );
    };
    const wrong = (c: Case) =>
      fullWeeks(c.plan)
        .filter((w) => {
          const sessions = strengthOf(w);
          const sunday = addDays(w.startDate, -1);
          const before = c.plan.weeks
            .flatMap(strengthOf)
            .filter((s) => s.date === sunday && !isLeg(s))
            .map((s): [IsoDate, string] => [s.date, s.type]);
          const legs = sessions.filter(isLeg).map((s): [IsoDate, string] => [s.date, s.type]);
          const others = sessions.filter((s) => !isLeg(s));
          const now = clashes(
            new Map([
              ...before,
              ...legs,
              ...others.map((s): [IsoDate, string] => [s.date, s.type]),
            ]),
          );
          if (now === 0) return false;
          const days = openDays(c, w);
          return (
            now >
            fewestClashes(
              days,
              others.map((s) => s.type),
              new Map([...before, ...legs]),
            )
          );
        })
        .map((w) => `week ${w.index} has ${lineOf(w)}`);
    expect(problems(cases, wrong)).toEqual([]);
  });

  it('says when a leg session became another one', () => {
    const silent = ({ plan, prefs }: Case) =>
      fullWeeks(plan)
        .filter((w) => {
          const { focus, sessionsPerWeek } = prefs;
          const wanted = sessionsPerWeek === 4 || (focus === 'running' && sessionsPerWeek === 3);
          const missing = (wanted ? 2 : 1) - strengthOf(w).filter(isLeg).length;
          const said = plan.warnings.filter(
            (r) =>
              (r.code === 'STRENGTH_DOWNGRADED' ||
                (r.code === 'STRENGTH_DROPPED' &&
                  (r.params.type === 'lower' || r.params.type === 'full'))) &&
              r.params.week === w.index,
          );
          return said.length !== missing;
        })
        .map((w) => `week ${w.index} has ${lineOf(w)}`);
    expect(problems(cases, silent)).toEqual([]);
  });
});
