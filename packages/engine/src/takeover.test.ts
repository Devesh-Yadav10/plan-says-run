import { checkPlan, isLoaded } from './checks.js';
import { addDays, daysBetween, mondayOf } from './dates.js';
import { EngineError, InvalidRequestError } from './errors.js';
import {
  LEAST_S,
  RAN,
  START,
  TODAY,
  TRIAL,
  asDone,
  input,
  randomTakeover,
  request,
  seeded,
  workoutsOf,
} from './fixtures/takeovers.js';
import { benchmarkRequest } from './fixtures/requests.js';
import type { Ran } from './fixtures/takeovers.js';
import { generatePlan } from './generate.js';
import { getTemplate } from './library.js';
import { logFor } from './log.js';
import { recalibrate } from './operations.js';
import { isTakenOver } from './takenover.js';
import { takeOver } from './takeover.js';
import type { DoneRun, TakeoverInput } from './takeover.js';
import type { IsoDate, Plan, RunSession, Session, TakenWorkout, Week, Weekday } from './types.js';

const weekOf = (p: Plan, index: number): Week => p.weeks.find((w) => w.index === index) as Week;
const own = (w: Week): RunSession[] =>
  w.sessions.filter((s): s is RunSession => s.kind === 'run' && !isTakenOver(s));
const km = (runs: readonly RunSession[]): number =>
  runs.reduce((sum, s) => sum + (s.estimatedDistanceM ?? 0), 0) / 1000;
const role = (s: Session): string =>
  s.kind === 'run' ? getTemplate(s.templateId).role : s.kind === 'race' ? 'race' : 'none';
const hard = (s: Session): boolean => ['long', 'quality', 'race'].includes(role(s));
const longest = (w: Week): number =>
  Math.max(
    0,
    ...own(w)
      .filter((s) => role(s) === 'long')
      .map((s) => km([s])),
  );
const all = (p: Plan): Session[] => p.weeks.flatMap((w) => w.sessions);
const problem = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof EngineError) return e.problem?.code ?? `general: ${e.message}`;
    throw e;
  }
  return 'none';
};
function apart(p: Plan): boolean {
  const days = all(p).filter(hard);
  return days.every(
    (a) =>
      isTakenOver(a) ||
      // The race can't move away from a hard workout that is done
      !days.some(
        (b) =>
          !(a.kind === 'race' && isTakenOver(b)) && Math.abs(daysBetween(a.date, b.date)) === 1,
      ),
  );
}

describe('the benchmark runner, taken over on Tuesday of week 6', () => {
  const { plan, warnings, startsFromKm, daysOff } = takeOver(input(), TODAY);

  it('is a valid plan of the same 9 weeks with the race on its day', () => {
    checkPlan(plan);
    expect(plan.weeks).toHaveLength(9);
    expect(plan.weeks[0]?.startDate).toBe(START);
    expect(all(plan).find((s) => s.kind === 'race')?.date).toBe('2027-01-24');
    expect(plan.takeover).toMatchObject({ source: 'plan-1', until: '2026-12-28' });
    expect(warnings).toEqual([]);
    expect(daysOff).toBe(0);
  });

  it('holds the finished workouts, each done with its run, and nothing else before today', () => {
    const past = all(plan).filter((s) => s.date < TODAY);
    expect(past).toHaveLength(21);
    expect(past.every(isTakenOver)).toBe(true);
    for (const s of past) {
      expect(logFor(plan, s.id)).toEqual({
        sessionId: s.id,
        date: s.date,
        status: 'done',
        where: 'outdoors',
        runId: `run-${s.date}`,
      });
    }
    expect(all(plan).some((s) => s.date >= TODAY && isTakenOver(s))).toBe(false);
  });

  it('has no second long run in this week, and no more than is left of it', () => {
    const week = weekOf(plan, 6);
    expect(own(week).every((s) => role(s) !== 'long')).toBe(true);
    expect(own(week).length).toBeGreaterThan(0);
    expect(own(week).length).toBeLessThanOrEqual(3);
    expect(17 + km(own(week))).toBeLessThanOrEqual(39.5 * 1.1 + 1);
  });

  it('goes on from what was run: no jump above it and no fall below it', () => {
    expect(startsFromKm).toBeGreaterThan(36);
    expect(startsFromKm).toBeLessThanOrEqual(39.5);
    const seven = weekOf(plan, 7);
    expect(km(own(seven))).toBeGreaterThan(36);
    expect(km(own(seven))).toBeLessThanOrEqual(39.5 * 1.1 ** 2 + 1);
    expect(longest(seven)).toBeLessThanOrEqual(17 * 1.1 + 1);
  });

  it('keeps hard days apart', () => {
    expect(apart(plan)).toBe(true);
  });

  it('has the paces of the time trial and no other one ahead', () => {
    expect(plan.request.fitness.results).toEqual([TRIAL]);
    const trial = (s: Session) => s.kind === 'run' && s.templateId === 'time-trial-5k';
    expect(
      all(plan)
        .filter((s) => s.date >= TODAY)
        .some(trial),
    ).toBe(false);
  });

  it('gives a recovery plan sized from the weeks ahead', () => {
    const next = plan.nextPlan?.fitness.weeklyVolumeKm ?? 0;
    expect(next).toBeGreaterThan(36);
    expect(next).toBeLessThan(48);
    checkPlan(generatePlan(plan.nextPlan));
  });

  it('comes out the same when its weeks are made again', () => {
    const again = recalibrate(plan, TRIAL, TODAY).proposed;
    expect(again.weeks).toEqual(plan.weeks);
    expect(again.takeover).toEqual(plan.takeover);
    expect(again.log).toEqual(plan.log);
  });
});

describe('the volume the weeks ahead go on from', () => {
  const at = (factor: number) => {
    return takeOver(input({ workouts: workoutsOf(RAN, START, factor) }), TODAY);
  };

  it.each([0.5, 1.5, 2])('follows a runner who did %s of it', (factor) => {
    const { plan, startsFromKm } = at(factor);
    const best = 39.5 * factor;
    expect(startsFromKm).toBeGreaterThan(best * 0.9);
    expect(startsFromKm).toBeLessThanOrEqual(best);
    for (const w of plan.weeks.filter((x) => x.index > 6 && x.phase !== 'taper')) {
      expect(km(own(w))).toBeLessThanOrEqual(best * 1.1 ** (w.index - 5) + 1.5);
      expect(longest(w)).toBeLessThanOrEqual(17 * factor * 1.1 ** (w.index - 5) + 1);
    }
  });

  it('counts runs outside the plan too', () => {
    const extra = [2, 9, 16, 23, 30].map((d) => ({
      date: addDays(START, d),
      distanceM: 6000,
      movingS: 2130,
    }));
    const more = takeOver(input({ done: [...asDone(workoutsOf(RAN)), ...extra] }), TODAY);
    expect(more.startsFromKm).toBeGreaterThan(takeOver(input(), TODAY).startsFromKm + 4);
  });

  it('follows the last weeks of a runner who built up, not an average of all weeks', () => {
    const building = [10, 18, 26, 34, 42].map((sum): Ran[] => [
      [0, 'long', sum * 0.35],
      [2, 'easy', sum * 0.3],
      [4, 'easy', sum * 0.35],
    ]);
    const { startsFromKm } = takeOver(input({ workouts: workoutsOf(building) }), TODAY);
    expect(startsFromKm).toBeGreaterThan(32);
    expect(startsFromKm).toBeLessThanOrEqual(42);
  });

  it('takes the answers of a runner whose last weeks are empty', () => {
    const workouts = workoutsOf(RAN.slice(0, 1));
    const fitness = { results: [TRIAL], weeklyVolumeKm: 24, longestRunKm: 9 };
    const result = takeOver(input({ workouts, request: request({ fitness }) }), TODAY);
    expect(result.startsFromKm).toBe(24);
    expect(result.warnings.map((r) => r.code)).toContain('TAKEOVER_FEW_RUNS');
    expect(km(own(weekOf(result.plan, 7)))).toBeLessThanOrEqual(24 * 1.1 ** 2 + 1);
    expect(longest(weekOf(result.plan, 7))).toBeLessThanOrEqual(9 * 1.1 ** 2 + 0.5);
  });

  it('goes on from another number when the runner changes it', () => {
    const result = takeOver(input({ fromKm: 28 }), TODAY);
    expect(result.startsFromKm).toBe(28);
    expect(km(own(weekOf(result.plan, 7)))).toBeLessThanOrEqual(28 * 1.1 ** 2 + 1);
  });

  it('refuses a number no runner runs', () => {
    expect(problem(() => takeOver(input({ fromKm: 0 }), TODAY))).toBe('weekly-volume-max');
    expect(problem(() => takeOver(input({ fromKm: 1000 }), TODAY))).toBe('weekly-volume-max');
  });

  it('keeps a runner who is past the peak of the level where they are', () => {
    const six: Ran[] = [
      [0, 'long', 17],
      [1, 'easy', 11],
      [2, 'easy', 11],
      [3, 'easy', 11],
      [4, 'easy', 11],
      [5, 'easy', 11],
    ];
    const workouts = workoutsOf([six, six, six, six.slice(0, 4), six]);
    const runner = {
      ...request().runner,
      runsPerWeek: 6,
      availableDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as Weekday[],
    };
    const { plan, startsFromKm } = takeOver(
      input({ workouts, request: request({ runner, fitness: { results: [TRIAL] } }) }),
      '2026-12-28',
    );
    expect(startsFromKm).toBeGreaterThan(65);
    expect(km(own(weekOf(plan, 6)))).toBeGreaterThan(startsFromKm * 0.95);
  });

  it('says so when the runs a week cannot hold it', () => {
    const workouts = workoutsOf(RAN, START, 2);
    const { warnings } = takeOver(input({ workouts }), TODAY);
    expect(warnings).toContainEqual({ code: 'VOLUME_LIMITED_BY_RUNS', params: { runsPerWeek: 4 } });
  });

  it('counts a run without a time by its distance in a plan by time', () => {
    const runner = { ...request().runner, level: 2 as const };
    const workouts = workoutsOf(RAN, START, 0.6);
    const extra = [3, 10, 17, 24, 31].map((d) => ({
      date: addDays(START, d),
      distanceM: 5000,
      movingS: 0,
    }));
    const by = (done: DoneRun[]) =>
      takeOver(
        input({ workouts, done, request: request({ runner, fitness: { results: [] } }) }),
        TODAY,
      );
    expect(by([]).plan.profile.planBy).toBe('time');
    expect(by([...asDone(workouts), ...extra]).startsFromKm).toBeGreaterThan(
      by(asDone(workouts)).startsFromKm + 2,
    );
  });

  it('refuses a runner who has to start with run/walk weeks', () => {
    const runner = { ...request().runner, level: 1 as const, canRunContinuouslyMinutes: 5 };
    expect(() => takeOver(input({ request: request({ runner }) }), TODAY)).toThrow('run/walk');
  });

  it('is the same with ten years of runs before the plan', () => {
    const old = Array.from({ length: 2600 }, (_, i) => ({
      date: addDays(START, -43 - Math.floor(i * 1.4)),
      distanceM: 7000,
      movingS: 2485,
    }));
    const recent = asDone(workoutsOf([RAN[0], RAN[0], RAN[0]] as Ran[][], addDays(START, -21)));
    const done = [...recent, ...asDone(workoutsOf(RAN))];
    const { plan, startsFromKm } = takeOver(input({ done: [...old, ...done] }), TODAY);
    expect(startsFromKm).toBe(takeOver(input({ done }), TODAY).startsFromKm);
    checkPlan(plan);
  });

  it('knows a cutback of ours in the last weeks, and leaves out weeks before the first run', () => {
    const even = (km: number): Ran[] => [
      [0, 'long', km * 0.4],
      [2, 'easy', km * 0.3],
      [4, 'easy', km * 0.3],
    ];
    const from = (weeks: Ran[][], today: IsoDate) =>
      takeOver(input({ workouts: workoutsOf(weeks) }), today).startsFromKm;
    // Two weeks on record of a plan in its third
    expect(from([even(30), even(32)], '2026-12-07')).toBeGreaterThan(30);
    // Week 4 is a cutback of ours: light there, it doesn't pull the volume down
    const cut = from([even(34), even(36), even(38), even(27)], '2026-12-21');
    expect(cut).toBeGreaterThan(36);
    expect(cut).toBeLessThanOrEqual(38);
  });

  it('goes on from the longest run, the one of this week less its growth, or the one stated', () => {
    const longS = (over: Partial<TakeoverInput>) =>
      takeOver(input(over), TODAY).plan.takeover?.resume.longRunS ?? 0;
    const perKm = longS({}) / (17 / 1.1);
    expect(perKm).toBeGreaterThan(300);
    const fitness = { results: [TRIAL], weeklyVolumeKm: 30, longestRunKm: 12 };
    const one = workoutsOf(RAN.slice(0, 1));
    expect(longS({ workouts: one, request: request({ fitness }) }) / perKm).toBeCloseTo(12, 0);
  });

  it('is at most what a runner can state, also with a broken recording', () => {
    const done = [
      ...asDone(workoutsOf(RAN)),
      { date: '2026-12-23', distanceM: 1e300, movingS: 60 },
    ];
    const { plan, startsFromKm } = takeOver(input({ done }), TODAY);
    expect(startsFromKm).toBeLessThanOrEqual(300);
    checkPlan(plan);
  });

  it('is at least the smallest week a plan can have, and says so', () => {
    const workouts = workoutsOf([[[0, 'easy', 2]], [[0, 'easy', 2]], [[0, 'easy', 2]]]);
    const { plan, warnings } = takeOver(input({ workouts }), '2026-12-15');
    checkPlan(plan);
    expect(warnings.map((r) => r.code)).toContain('START_VOLUME_RAISED');
  });

  it('starts from the level when nothing is known', () => {
    const result = takeOver(
      input({ workouts: [], request: request({ fitness: { results: [] } }) }),
      TODAY,
    );
    checkPlan(result.plan);
    expect(result.startsFromKm).toBeGreaterThan(0);
  });
});

describe('a week made lighter after too many loaded ones', () => {
  const even = (weeks: number, sum: (w: number) => number = () => 36) =>
    workoutsOf(
      Array.from({ length: weeks }, (_, w): Ran[] => [
        [0, 'long', sum(w) * 0.36],
        [2, 'easy', sum(w) * 0.3],
        [4, 'easy', sum(w) * 0.34],
      ]),
    );

  it('is the 5th loaded week in a row, across the seam', () => {
    // On its Monday, so the whole week is ours
    const { plan, warnings } = takeOver(input({ workouts: even(5) }), '2026-12-28');
    expect(plan.takeover?.resume.lighterWeek).toBe(6);
    expect(warnings).toContainEqual({ code: 'TAKEOVER_LIGHTER_WEEK', params: { week: 6 } });
    const volumeS = plan.takeover?.resume.volumeS ?? 0;
    expect(weekOf(plan, 6).isCutback).toBe(true);
    expect(weekOf(plan, 6).plannedDurationS / volumeS).toBeCloseTo(0.75, 1);
    expect(weekOf(plan, 7).plannedDurationS).toBeGreaterThan(volumeS);
  });

  it('never comes right before a cutback of ours or the taper', () => {
    const race = { ...request().race, date: '2027-03-07' };
    for (const weeks of [6, 7, 8, 9, 10, 11, 12]) {
      const today = addDays(START, 7 * weeks + 1);
      const { plan } = takeOver(
        input({ workouts: even(weeks), request: request({ race, fitness: { results: [TRIAL] } }) }),
        today,
      );
      const lighter = plan.takeover?.resume.lighterWeek;
      if (lighter === undefined) continue;
      expect(isLoaded(weekOf(plan, lighter + 1)), `week ${lighter}`).toBe(true);
    }
  });

  it('is not needed after a normal cutback of a runner who builds up', () => {
    const { plan } = takeOver(
      input({ workouts: even(4, (w) => [27, 33, 40, 28][w] as number) }),
      '2026-12-22',
    );
    expect(plan.takeover?.resume).not.toHaveProperty('lighterWeek');
  });

  it('is not needed after a week under 80 % of the ones before', () => {
    const { plan } = takeOver(input({ workouts: even(5, (w) => (w === 3 ? 26 : 36)) }), TODAY);
    expect(plan.takeover?.resume).not.toHaveProperty('lighterWeek');
  });

  it('never moves the taper', () => {
    const { plan } = takeOver(input({ workouts: even(8) }), '2027-01-19');
    expect(plan.takeover?.resume).not.toHaveProperty('lighterWeek');
    expect(weekOf(plan, 9).phase).toBe('taper');
  });
});

describe('the rest of this week', () => {
  const week6 = (runs: readonly Ran[]) => workoutsOf([...RAN.slice(0, 5), runs]);
  const taken = (runs: readonly Ran[], today: IsoDate, over: Partial<TakeoverInput> = {}) =>
    takeOver(input({ workouts: week6(runs), ...over }), today).plan;

  it('keeps the long run while only shorter runs are done', () => {
    const sunday = request({
      fitness: { results: [TRIAL] },
      runner: {
        ...request().runner,
        longRunDay: 'sun',
        availableDays: ['tue', 'thu', 'sat', 'sun'] as Weekday[],
      },
    });
    const plan = takeOver(
      input({ request: sunday, workouts: week6([[1, 'easy', 8]]) }),
      '2026-12-30',
    ).plan;
    expect(own(weekOf(plan, 6)).some((s) => role(s) === 'long')).toBe(true);
    const longDone = takeOver(
      input({ request: sunday, workouts: week6([[1, 'long', 15]]) }),
      '2026-12-30',
    ).plan;
    expect(own(weekOf(longDone, 6)).some((s) => role(s) === 'long')).toBe(false);
  });

  it('has a run done today in the place of ours', () => {
    const plan = taken(
      [
        [0, 'long', 17],
        [1, 'easy', 8],
      ],
      TODAY,
    );
    expect(
      all(plan)
        .filter((s) => s.date === TODAY && s.kind === 'run')
        .every(isTakenOver),
    ).toBe(true);
    expect(plan.takeover?.until).toBe(TODAY);
  });

  it('holds nothing of ours today after a run outside the plan', () => {
    const workouts = week6([[0, 'long', 17]]);
    const done = [...asDone(workouts), { date: TODAY, distanceM: 5000, movingS: 1800 }];
    const { plan } = takeOver(input({ workouts, done }), TODAY);
    expect(own(weekOf(plan, 6)).some((s) => s.date === TODAY)).toBe(false);
  });

  // What is left of ours, in a week of: Monday long 15.5, Tuesday easy 8, Thursday quality 8.8 with
  // legs, Saturday easy 8 (km), upper body strength on Wednesday
  const EVERY_DAY: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const long = (date: IsoDate): DoneRun => ({ date, distanceM: 16_000, movingS: 5760 });
  it.each<{
    name: string;
    runs: Ran[];
    today: IsoDate;
    days?: Weekday[];
    extra?: DoneRun[];
    doneStrength?: IsoDate[];
    left: string[];
  }>([
    {
      name: 'a clashing hard run moves to a free day, and legs get lighter',
      runs: [[2, 'long', 16]],
      today: '2026-12-31',
      days: ['mon', 'tue', 'thu', 'fri', 'sat'],
      left: ['12-31 core', '01-01 easy 8', '01-02 quality 8.8'],
    },
    {
      name: 'a long run outside the plan counts as a hard day',
      runs: [[0, 'easy', 7]],
      today: '2026-12-31',
      days: EVERY_DAY,
      extra: [long('2026-12-30')],
      left: ['12-31 core', '01-01 quality 8.8'],
    },
    {
      name: 'easy runs get shorter before a hard one does',
      runs: [
        [0, 'long', 17],
        [1, 'easy', 11],
      ],
      today: '2026-12-30',
      left: ['12-30 upper', '12-31 quality 8.8', '12-31 lower', '01-02 easy 4.5'],
    },
    {
      name: 'as many runs as are left, the easy ones go first',
      runs: [
        [0, 'long', 13],
        [1, 'easy', 4],
        [2, 'easy', 4],
      ],
      today: '2026-12-31',
      left: ['12-31 quality 8.8', '12-31 lower'],
    },
    {
      name: 'easy runs never grow to fill the week',
      runs: [[0, 'long', 12]],
      today: TODAY,
      left: ['12-29 easy 8', '12-30 upper', '12-31 quality 8.8', '12-31 lower', '01-02 easy 8'],
    },
    {
      name: 'strength of earlier weeks does not count',
      runs: [[0, 'long', 17]],
      today: TODAY,
      doneStrength: ['2026-12-21', '2026-12-23'],
      left: ['12-29 easy 7.5', '12-30 upper', '12-31 quality 8.8', '12-31 lower', '01-02 easy 7.5'],
    },
  ])('$name', ({ runs, today, days, extra = [], doneStrength = [], left }) => {
    const workouts = week6(runs);
    const runner = { ...request().runner, ...(days && { availableDays: days }) };
    const { plan } = takeOver(
      input({
        workouts,
        request: request({ runner, fitness: { results: [TRIAL] } }),
        done: [...asDone(workouts), ...extra],
        doneStrength,
      }),
      today,
    );
    const ours = weekOf(plan, 6).sessions.filter((s) => !isTakenOver(s));
    expect(
      ours.map((s) => {
        const day = s.date.slice(5);
        if (s.kind === 'strength') return `${day} ${s.type}`;
        return `${day} ${role(s)} ${Math.round(((s as RunSession).estimatedDistanceM ?? 0) / 100) / 10}`;
      }),
    ).toEqual(left);
    expect(ours.every((s) => s.id.startsWith(s.date))).toBe(true);
  });

  it('has no hard session once the hard ones of the week are done', () => {
    const plan = taken(
      [
        [0, 'long', 17],
        [1, 'intervals', 8],
      ],
      '2026-12-30',
    );
    expect(own(weekOf(plan, 6)).some((s) => s.quality)).toBe(false);
  });

  it('is empty once the volume of the week is done', () => {
    const plan = taken(
      [
        [0, 'long', 25],
        [1, 'easy', 25],
      ],
      '2026-12-30',
    );
    expect(own(weekOf(plan, 6))).toEqual([]);
    checkPlan(plan);
  });

  it('makes a hard run of ours give way to a hard one done the day before', () => {
    const plan = taken(
      [
        [0, 'easy', 7],
        [2, 'tempo', 9],
      ],
      '2026-12-31',
    );
    expect(
      own(weekOf(plan, 6))
        .filter((s) => s.date === '2026-12-31')
        .some(hard),
    ).toBe(false);
    expect(apart(plan)).toBe(true);
  });

  it('holds two workouts of one day', () => {
    const [long, easy] = [workoutsOf([[[0, 'long', 17]]]), workoutsOf([[[0, 'easy', 3]]])].map(
      ([w], i) => ({ ...(w as TakenWorkout), date: '2026-12-28', runId: `double-${i}` }),
    );
    const workouts = [...week6([]), long as TakenWorkout, easy as TakenWorkout];
    const { plan } = takeOver(input({ workouts }), TODAY);
    expect(
      weekOf(plan, 6)
        .sessions.filter(isTakenOver)
        .map((s) => s.id),
    ).toEqual(['2026-12-28-run-1', '2026-12-28-run-2']);
  });

  it('counts strength that is done', () => {
    const strength = (p: Plan) => weekOf(p, 6).sessions.filter((s) => s.kind === 'strength').length;
    expect(strength(taken([[0, 'long', 17]], TODAY))).toBe(2);
    expect(strength(taken([[0, 'long', 17]], TODAY, { doneStrength: ['2026-12-28'] }))).toBe(1);
    expect(
      strength(taken([[0, 'long', 17]], TODAY, { doneStrength: ['2026-12-28', '2026-12-29'] })),
    ).toBe(0);
  });

  it('is a whole week of ours on a Monday without a run', () => {
    const plan = takeOver(input({ workouts: workoutsOf(RAN.slice(0, 5)) }), '2026-12-28').plan;
    expect(weekOf(plan, 6)).not.toHaveProperty('adjustment');
    expect(own(weekOf(plan, 6))).toHaveLength(4);
    expect(plan.takeover?.until).toBe('2026-12-27');
  });

  it.each<[string, IsoDate]>([
    ['the next day', '2026-12-28'],
    ['the same day', '2026-12-27'],
  ])(
    'keeps our long Monday run apart from a long Sunday run outside the plan, on %s',
    (_, today) => {
      const workouts = workoutsOf(RAN.slice(0, 5));
      const done = [...asDone(workouts), { date: '2026-12-27', distanceM: 18_000, movingS: 6480 }];
      const { plan } = takeOver(input({ workouts, done }), today);
      const monday = (p: Plan) => all(p).filter((s) => s.date === '2026-12-28');
      expect(monday(plan).some(hard)).toBe(false);
      expect(plan.weeks[5]?.sessions.some((s) => role(s) === 'long')).toBe(true);
      if (today < '2026-12-28')
        expect(monday(recalibrate(plan, TRIAL, today).proposed).some(hard)).toBe(false);
    },
  );

  it('makes Sunday leg strength light when its hard run is run easy, as Monday is hard then', () => {
    const days = ['mon', 'thu', 'sat', 'sun'] as Weekday[];
    const base = request();
    const req = request({
      race: { ...base.race, date: '2027-03-07' },
      fitness: { results: [TRIAL] },
      runner: { ...base.runner, level: 3, runsPerWeek: 4, availableDays: days, longRunDay: 'thu' },
      strength: { ...base.strength, enabled: true, sessionsPerWeek: 2, availableDays: days },
    });
    const usual: Ran[] = [
      [3, 'long', 14],
      [0, 'easy', 8],
      [5, 'intervals', 8],
      [6, 'easy', 8],
    ];
    const last: Ran[] = [
      [0, 'easy', 8],
      [5, 'easy', 8],
      [6, 'long', 14],
    ];
    const now: Ran[] = [[0, 'intervals', 8]];
    const weeks = [usual, usual, usual, usual, usual, last, now];
    for (const today of ['2027-01-04', '2027-01-05', '2027-01-06'])
      checkPlan(takeOver(input({ request: req, workouts: workoutsOf(weeks) }), today).plan);
  });

  it('makes Sunday leg strength light in a new week that starts easy after a long Sunday run', () => {
    const days = ['mon', 'fri', 'sat', 'sun'] as Weekday[];
    const base = request();
    const req = request({
      race: { date: '2027-03-14', distance: '5k', elevation: 'flat' },
      fitness: { results: [{ ...TRIAL, date: '2026-11-20' }], weeklyVolumeKm: 19 },
      style: { volume: 'progressive', difficulty: 'challenging' },
      runner: { ...base.runner, level: 1, runsPerWeek: 3, availableDays: days, longRunDay: 'mon' },
      strength: {
        ...base.strength,
        enabled: true,
        sessionsPerWeek: 2,
        availableDays: days,
        legDay: 'withHardRuns',
        focus: 'overall',
        minutes: 75,
        equipment: 'gym',
      },
    });
    const last: Ran[] = [
      [4, 'easy', 3.4],
      [6, 'long', 6.3],
    ];
    const workouts = workoutsOf([last], '2027-01-18');
    const { plan } = takeOver(input({ request: req, workouts }), '2027-01-25');
    checkPlan(plan);
    expect(plan.weeks[9]?.sessions.some((s) => s.kind === 'strength')).toBe(true);
  });

  it('keeps a long Sunday run and our Monday apart', () => {
    const plan = taken(
      [
        [1, 'easy', 7],
        [6, 'long', 16],
      ],
      '2027-01-03',
    );
    expect(
      all(plan)
        .filter((s) => s.date === '2027-01-04')
        .some(hard),
    ).toBe(false);
    checkPlan(plan);
  });
});

describe('the place in the plan', () => {
  it.each<[string, IsoDate]>([
    ['3 weeks', '2027-01-05'],
    ['10 days', '2027-01-14'],
    ['a week, on the Monday of race week', '2027-01-18'],
    ['a day', '2027-01-23'],
  ])('works %s before the race', (_, today) => {
    const runs = RAN.slice(0, 5);
    const workouts = workoutsOf([...runs, ...runs]).filter((w) => w.date < today);
    const { plan } = takeOver(input({ workouts }), today);
    checkPlan(plan);
    expect(all(plan).filter((s) => s.kind === 'race')).toHaveLength(1);
    expect(plan.weeks.filter((w) => w.phase === 'taper').length).toBeGreaterThan(0);
    const best = 39.5;
    for (const w of plan.weeks.filter((x) => x.startDate > today)) {
      expect(km(own(w))).toBeLessThanOrEqual(best * 1.1 ** 3);
    }
  });

  it('works after a hard workout on the day before the race', () => {
    const workouts = [
      ...workoutsOf(RAN.slice(0, 5)),
      ...workoutsOf([[[0, 'tempo', 6]]], '2027-01-23'),
    ];
    const { plan } = takeOver(input({ workouts }), '2027-01-23');
    checkPlan(plan);
    expect(
      all(plan)
        .filter((s) => s.date > '2027-01-23')
        .map((s) => s.kind),
    ).toEqual(['race']);
  });

  it('works for a 10K plan longer than ours can be, with base weeks before', () => {
    const start = addDays('2027-01-18', -7 * 19);
    const workouts = workoutsOf(
      Array.from({ length: 14 }, () => RAN[1] as Ran[]),
      start,
    );
    const today = addDays(start, 7 * 14 + 1);
    const { plan } = takeOver(
      input({ request: request({ startDate: start, fitness: { results: [TRIAL] } }), workouts }),
      today,
    );
    checkPlan(plan);
    expect(plan.weeks).toHaveLength(20);
    expect(plan.phases[0]).toMatchObject({ name: 'base', startWeek: 1 });
    expect(weekOf(plan, 1).sessions.every(isTakenOver)).toBe(true);
    const again = recalibrate(plan, { ...TRIAL, date: today }, today).proposed;
    expect(again.weeks).toHaveLength(20);
  });

  it('works on the first day', () => {
    const { plan } = takeOver(input({ workouts: [] }), START);
    checkPlan(plan);
    expect(weekOf(plan, 1)).not.toHaveProperty('adjustment');
  });

  it('refuses a race that is over, a plan that has not begun and one that does not start on a Monday', () => {
    expect(problem(() => takeOver(input(), '2027-01-24'))).toBe('date-past');
    expect(problem(() => takeOver(input(), '2027-02-24'))).toBe('date-past');
    expect(problem(() => takeOver(input({ workouts: [] }), '2026-11-22'))).toBe('plan-not-begun');
    const tuesday = request({ startDate: '2026-11-24' });
    expect(problem(() => takeOver(input({ request: tuesday }), TODAY))).toBe('not-monday');
  });

  it('refuses more weeks ahead than a plan can have, and fewer in all', () => {
    const far = { ...request().race, date: '2027-06-20' };
    expect(problem(() => takeOver(input({ request: request({ race: far }) }), TODAY))).toBe(
      'plan-too-long',
    );
    const near = { ...request().race, date: '2026-12-06' };
    expect(
      problem(() => takeOver(input({ request: request({ race: near }), workouts: [] }), START)),
    ).toBe('plan-too-short');
  });

  it('refuses more than 60 weeks in all, and a plan without a race', () => {
    const start = addDays('2027-01-18', -7 * 60);
    expect(problem(() => takeOver(input({ request: request({ startDate: start }) }), TODAY))).toBe(
      'plan-too-long',
    );
    const recovery = generatePlan(benchmarkRequest()).nextPlan as never;
    expect(() => takeOver(input({ request: recovery }), TODAY)).toThrow('race plan');
  });

  const first = workoutsOf(RAN)[0] as TakenWorkout;
  const step = { kind: 'run', goal: { type: 'time', seconds: 60 }, target: { effort: 2 } };
  const withSteps = (steps: unknown) => ({ ...first, steps });
  it.each<[string, unknown]>([
    ['an unknown kind', { ...first, kind: 'swim' }],
    ['a kind every object has', { ...first, kind: 'constructor' }],
    ['no run id', { ...first, runId: '' }],
    ['a long run id', { ...first, runId: 'x'.repeat(101) }],
    ['no time', { ...first, movingS: 0 }],
    ['a time that is no number', { ...first, movingS: NaN }],
    ['a distance below 0', { ...first, distanceM: -1 }],
    ['a distance no one runs', { ...first, distanceM: 1e300 }],
    ['no blocks', withSteps({})],
    ['an empty step', withSteps({ blocks: [{ repeat: 1, steps: [null] }] })],
    [
      'a goal below 0',
      withSteps({
        blocks: [{ repeat: 1, steps: [{ ...step, goal: { type: 'time', seconds: -5 } }] }],
      }),
    ],
    [
      'an unknown goal',
      withSteps({ blocks: [{ repeat: 1, steps: [{ ...step, goal: { type: '<b>' } }] }] }),
    ],
    ['too many blocks', withSteps({ blocks: Array(200_000).fill({ repeat: 1, steps: [step] }) })],
  ])('refuses a workout with %s', (_, workout) => {
    expect(() => takeOver(input({ workouts: [workout as TakenWorkout], done: [] }), TODAY)).toThrow(
      InvalidRequestError,
    );
  });

  it('refuses the same run twice, a run without numbers and a source that is no id', () => {
    expect(() => takeOver(input({ workouts: [first, first] }), TODAY)).toThrow(InvalidRequestError);
    const done = [{ date: START, distanceM: NaN, movingS: 60 }];
    expect(() => takeOver(input({ done }), TODAY)).toThrow(InvalidRequestError);
    expect(() => takeOver(input({ sourceId: '' }), TODAY)).toThrow(InvalidRequestError);
  });

  it.each([
    ['no pace range', { pace: { fast: 300, slow: 300 } }],
    ['a pace range the wrong way round', { pace: { fast: 300, slow: 290 } }],
    ['a pace of no time', { pace: { fast: 0, slow: 300 } }],
    ['a slowest pace of no time', { paceCeiling: 0 }],
  ])('refuses steps with %s', (_, pace) => {
    const step = {
      kind: 'run',
      goal: { type: 'distance', metres: 1000 },
      target: { effort: 4, ...pace },
    } as const;
    const [first, ...rest] = workoutsOf(RAN);
    const workouts = [{ ...first, steps: { blocks: [{ repeat: 1, steps: [step] }] } }, ...rest];
    expect(() => takeOver(input({ workouts: workouts as TakenWorkout[] }), TODAY)).toThrow(
      'has steps of the wrong shape',
    );
  });

  it.each([
    ['too many repeats', { repeat: 101 }, {}],
    ['a step longer than a day', { repeat: 1 }, { type: 'time', seconds: 86_401 }],
    ['a step no one can run', { repeat: 1 }, { type: 'distance', metres: 200_001 }],
  ] as const)('refuses steps with %s', (_, { repeat }, goal) => {
    const step = (effort: 1 | 5) => ({
      kind: 'run',
      goal: { type: 'time', seconds: 30, ...goal },
      target: { effort },
    });
    const [first, ...rest] = workoutsOf(RAN);
    const steps = { blocks: [{ repeat, steps: [step(5), step(1)] }] };
    const workouts = [{ ...first, steps }, ...rest] as TakenWorkout[];
    expect(() => takeOver(input({ workouts }), TODAY)).toThrow('has steps of the wrong shape');
  });

  it('takes a run whose distance cannot be right by its time', () => {
    const [first, ...rest] = workoutsOf(RAN) as [TakenWorkout, ...TakenWorkout[]];
    const workouts = [{ ...first, distanceM: 900_000 }, ...rest];
    const { plan } = takeOver(input({ workouts }), TODAY);
    const run = plan.weeks.flatMap((w) => w.sessions).find((s) => s.date === first.date);
    expect(run).toMatchObject({
      blocks: [{ steps: [{ goal: { type: 'time', seconds: first.movingS } }] }],
    });
  });

  it('refuses a workout after today', () => {
    expect(() => takeOver(input(), '2026-12-20')).toThrow('must be today or earlier');
  });
});

describe('a time trial of ours', () => {
  const trials = (date: IsoDate): IsoDate[] => {
    const early = workoutsOf(RAN.slice(0, 1));
    const fitness = { results: [{ ...TRIAL, date }], weeklyVolumeKm: 34 };
    const long = request({ startDate: START, fitness });
    const race = { ...long.race, date: '2027-03-14' };
    const { plan } = takeOver(input({ request: { ...long, race }, workouts: early }), '2026-12-01');
    return all(plan)
      .filter((s) => s.kind === 'run' && s.templateId === 'time-trial-5k')
      .map((s) => s.date);
  };

  it.each(['2026-12-15', '2026-12-17', '2026-12-18', '2026-12-20', '2026-12-21'])(
    'is still ahead on %s, also when its week is this one',
    (today) => {
      const race = { ...request().race, date: '2027-02-14' };
      const req = request({ race, fitness: { results: [] } });
      const workouts = workoutsOf(RAN).filter((w) => w.date < today);
      const { plan } = takeOver(input({ request: req, workouts }), today);
      const dates = (p: Plan) =>
        all(p)
          .filter((s) => s.kind === 'run' && !isTakenOver(s) && s.templateId === 'time-trial-5k')
          .map((s) => s.date);
      expect(dates(plan)).toHaveLength(1);
      expect(dates(plan).every((d) => d >= today)).toBe(true);
      checkPlan(plan);
    },
  );

  it('stays ahead only when the newest result is older than 3 weeks', () => {
    expect(trials('2026-11-09')).toHaveLength(1);
    expect(trials('2026-11-10')).toHaveLength(0);
  });
});

describe('coming back after a pause', () => {
  const today = '2027-01-02';
  const workouts = workoutsOf(RAN.slice(0, 2));

  it('says how long it was and eases back only when asked', () => {
    const fitness = { results: [TRIAL], weeklyVolumeKm: 34 };
    const base = { workouts, request: request({ fitness }) };
    const plain = takeOver(input(base), today);
    const eased = takeOver(input({ ...base, easeBack: true }), today);
    expect(plain.daysOff).toBe(27);
    expect(plain.warnings).toContainEqual({ code: 'TAKEOVER_PAUSE', params: { daysOff: 27 } });
    expect(plain.plan.adjustments).toBeUndefined();
    expect(eased.plan.adjustments).toEqual([{ kind: 'realign', from: today, daysOff: 27 }]);
    expect(eased.warnings.map((r) => r.code)).toContain('REALIGN_LATE');
    expect(weekOf(eased.plan, 7).plannedDurationS).toBeLessThan(
      weekOf(plain.plan, 7).plannedDurationS,
    );
    checkPlan(eased.plan);
  });

  it('eases back from what was run before the pause, not from the empty weeks', () => {
    const before = workoutsOf(RAN.slice(0, 4));
    const eased = takeOver(input({ workouts: before, easeBack: true }), today);
    expect(eased.daysOff).toBe(13);
    expect(eased.startsFromKm).toBeGreaterThan(30);
  });

  it('goes on from what was run before a pause of three weeks, not from the answer', () => {
    const fitness = { results: [TRIAL], weeklyVolumeKm: 10 };
    const taken = { workouts: workoutsOf(RAN.slice(0, 4)), request: request({ fitness }) };
    const eased = takeOver(input({ ...taken, easeBack: true }), '2027-01-12');
    expect(eased.startsFromKm).toBeGreaterThan(30);
    expect(eased.warnings.map((r) => r.code)).not.toContain('TAKEOVER_FEW_RUNS');
  });

  it('has nothing to ease after a few days', () => {
    const eased = takeOver(input({ easeBack: true }), TODAY);
    expect(eased.plan.adjustments).toBeUndefined();
  });
});

describe('over many runners', () => {
  const KNOWN = ['plan-too-short', 'plan-too-long', 'no-layout'];
  const cases = 500;

  it('is always a valid plan without a jump, or a known refusal', () => {
    const random = seeded(20_261_229);
    let refused = 0;
    for (let i = 0; i < cases; i++) {
      const { input: taken, today, name: runner } = randomTakeover(random);
      const name = `case ${i}: ${runner}`;
      const { level } = taken.request.runner;
      let result;
      try {
        result = takeOver(taken, today);
      } catch (e) {
        if (!(e instanceof EngineError) || !KNOWN.includes(e.problem?.code ?? ''))
          throw new Error(name, { cause: e });
        refused++;
        continue;
      }
      const { plan } = result;
      checkPlan(plan);
      expect(apart(plan), name).toBe(true);
      expect(result.startsFromKm, name).toBeGreaterThan(0);
      const monday = mondayOf(today);
      const week = daysBetween(START, monday) / 7 + 1;
      const { resume } = plan.takeover as NonNullable<Plan['takeover']>;
      for (const w of plan.weeks.filter((x) => x.index > week)) {
        const race = w.sessions.some((s) => s.kind === 'race');
        if (race) continue;
        const loaded = plan.weeks.filter(
          (x) => x.index >= week && x.index <= w.index && (x.index === week || isLoaded(x)),
        ).length;
        const ceiling = Math.max(resume.volumeS * 1.1 ** loaded, LEAST_S[level]);
        expect(w.plannedDurationS, `${name}, week ${w.index}`).toBeLessThanOrEqual(
          ceiling + own(w).length * 300 + 600,
        );
      }
    }
    expect(refused).toBeLessThan(cases * 0.3);
  }, 30_000);
});
