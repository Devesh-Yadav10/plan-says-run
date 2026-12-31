import { easeOff, goAway } from './adjust.js';
import { plannedDate } from './acrossweeks.js';
import { cutPlanAt, followOn } from './chain.js';
import { hotDay } from './conditions.js';
import { strengthChecklist } from './checklist.js';
import { checkPlan, planWarnings } from './checks.js';
import { addDays, sameWeek, WEEKDAYS } from './dates.js';
import { changeDays } from './days.js';
import { InvalidRequestError } from './errors.js';
import { seeded } from './fixtures/takeovers.js';
import { RUNNERS } from './fixtures/runners.js';
import { benchmarkRequest } from './fixtures/requests.js';
import { generatePlan } from './generate.js';
import { logSession } from './log.js';
import { easeBackIn } from './missed.js';
import { strengthWorkoutId, strengthWorkoutOn, strengthWorkouts } from './openGymWorkouts.js';
import {
  extendPlan,
  moveDays,
  moveSession,
  plannedId,
  recalibrate,
  regenerateFrom,
  repeatWeek,
} from './operations.js';
import { addActivity } from './plannedactivity.js';
import { sameStrength, strengthOn } from './records.js';
import { changeStrength } from './restrength.js';
import { changeStyle } from './restyle.js';
import { changeUnit } from './reunit.js';
import { STRENGTH_MINUTES } from './tables.js';
import { addTuneUp } from './tuneup.js';
import type {
  IsoDate,
  Plan,
  PlanRequest,
  Proposal,
  Session,
  StrengthPrefs,
  StrengthSession,
  Week,
} from './types.js';
import { undoPlan } from './undo.js';

const today = '2026-12-11';
const bench = generatePlan(benchmarkRequest());
const mine = bench.request.strength;
const OFF: StrengthPrefs = { ...mine, enabled: false };

const mondayOfWeek = (plan: Plan, index: number): IsoDate =>
  plan.weeks.find((w) => w.index === index)?.startDate as IsoDate;
const from5 = mondayOfWeek(bench, 5);
const sessionsOf = (plan: Plan): Session[] => plan.weeks.flatMap((w) => w.sessions);
const isStrength = (s: Session): s is StrengthSession => s.kind === 'strength';
const strengthOf = (plan: Plan, from = '', to = '9999'): StrengthSession[] =>
  sessionsOf(plan)
    .filter(isStrength)
    .filter((s) => s.date >= from && s.date <= to);
// The plan without its strength sessions, and without what only says how strength is planned
const others = (plan: Plan) => ({
  ...plan,
  weeks: plan.weeks.map((w) => ({ ...w, sessions: w.sessions.filter((s) => !isStrength(s)) })),
  warnings: plan.warnings.filter((r) => !r.code.startsWith('STRENGTH_')),
  adjustments: (plan.adjustments ?? []).filter((r) => r.kind !== 'strength'),
  nextPlan: plan.nextPlan && { ...plan.nextPlan, strength: undefined },
});
const changed = (plan: Plan, from: IsoDate, over: Partial<StrengthPrefs>, on = today): Plan => {
  const strength = { ...strengthOn(plan, from), ...over };
  const { proposed } = changeStrength(plan, { from, strength }, on);
  expect(others(proposed)).toEqual(others(plan));
  expect(proposed.weeks.filter((w) => w.startDate < from)).toEqual(
    plan.weeks.filter((w) => w.startDate < from),
  );
  checkPlan(proposed);
  return proposed;
};
const failure = (fn: () => unknown): InvalidRequestError => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(InvalidRequestError);
    return e as InvalidRequestError;
  }
  throw new Error('did not throw');
};

const SETUPS: readonly StrengthPrefs[] = STRENGTH_MINUTES.flatMap((minutes, m) =>
  (['gym', 'dumbbells', 'none'] as const).flatMap((equipment, e) =>
    (['overall', 'running'] as const).flatMap((focus, f) =>
      ([0, 1, 2, 3, 4] as const).map((sessionsPerWeek, n): StrengthPrefs => ({
        enabled: true,
        minutes,
        equipment,
        focus,
        sessionsPerWeek,
        legDay: (m + e + f + n) % 2 === 0 ? 'withHardRuns' : 'separate',
        availableDays:
          (m + e + n) % 3 === 0
            ? WEEKDAYS
            : (m + e + n) % 3 === 1
              ? ['mon', 'wed', 'thu', 'sat']
              : ['tue', 'wed', 'fri', 'sun'],
      })),
    ),
  ),
);

const PLANS = Object.entries(RUNNERS);

describe('changeStrength on every plan and setup', () => {
  it.each(PLANS)(
    'plans strength as a new plan would, and changes nothing else: %s',
    (_, request) => {
      const before = generatePlan(request);
      const first = before.weeks.find((w) => w.index === 1) as Week;
      const middle = before.weeks[Math.floor(before.weeks.length / 2)] as Week;
      for (const strength of SETUPS) {
        const setup = JSON.stringify(strength);
        const wanted = generatePlan({ ...request, strength });
        for (const from of [first.startDate, middle.startDate]) {
          const { proposed } = changeStrength(
            {
              ...before,
              request: { ...before.request, strength: { ...strength, enabled: false } },
            },
            {
              from,
              strength: {
                ...strength,
                enabled: true,
                sessionsPerWeek: strength.sessionsPerWeek || 1,
              },
            },
            before.request.startDate,
          );
          expect(others(proposed).weeks, setup).toEqual(others(before).weeks);
          if (strength.sessionsPerWeek === 0) continue;
          // The new plan can have strength on the Sunday before, which the Monday after it goes by
          if (strengthOf(wanted, addDays(from, -1), addDays(from, -1)).length > 0) {
            expect(strengthOf(proposed, from).length, setup).toBe(strengthOf(wanted, from).length);
            continue;
          }
          expect(strengthOf(proposed, from), setup).toEqual(strengthOf(wanted, from));
          const said = (p: Plan) =>
            p.warnings.filter(
              (r) =>
                (r.code === 'STRENGTH_DOWNGRADED' || r.code === 'STRENGTH_DROPPED') &&
                (p.weeks.find((w) => w.index === r.params.week) as Week).startDate >= from,
            );
          expect(said(proposed), setup).toEqual(said(wanted));
        }
      }
    },
  );
});

describe('changeStrength', () => {
  it('makes sessions shorter from the Monday on, on the same days', () => {
    const shorter = changed(bench, from5, { minutes: 45 });
    expect(strengthOf(shorter).map((s) => s.id)).toEqual(strengthOf(bench).map((s) => s.id));
    const before = strengthOf(bench, from5).filter((s) => s.minutes === mine.minutes);
    expect(before.length).toBeGreaterThan(0);
    for (const s of before) {
      expect(strengthOf(shorter).find((x) => x.id === s.id)).toEqual({ ...s, minutes: 45 });
    }
  });

  it('keeps one record, and replaces later ones', () => {
    const from7 = mondayOfWeek(bench, 7);
    const later = changed(bench, from7, { minutes: 30 });
    const both = changeStrength(later, { from: from5, strength: { ...mine, minutes: 45 } }, today);
    expect(both.proposed.adjustments).toEqual([
      { kind: 'strength', from: from5, strength: { ...mine, minutes: 45 } },
    ]);
    const earlier = changed(bench, from5, { minutes: 30 });
    expect(changed(earlier, from7, { minutes: 45 }).adjustments).toHaveLength(2);
  });

  it('removes strength and adds it again', () => {
    const none = changed(bench, from5, { enabled: false });
    expect(strengthOf(none, from5)).toEqual([]);
    expect(none.warnings.filter((r) => r.code.startsWith('STRENGTH_'))).toEqual(
      bench.warnings.filter(
        (r) =>
          r.code.startsWith('STRENGTH_') &&
          'params' in r &&
          (r.params as { week: number }).week < 5,
      ),
    );
    const again = changed(none, from5, { enabled: true });
    expect(strengthOf(again)).toEqual(strengthOf(bench));
  });

  it('adds strength to a plan without it', () => {
    const plain = generatePlan({ ...benchmarkRequest(), strength: OFF });
    expect(strengthOf(plain)).toEqual([]);
    const { proposed, diff } = changeStrength(plain, { from: from5, strength: mine }, today);
    expect(strengthOf(proposed)).toEqual(strengthOf(bench, from5));
    expect(diff.days.map((d) => d.date)).toEqual(strengthOf(bench, from5).map((s) => s.date));
  });

  it('accepts other equipment, though no session changes', () => {
    const { proposed, diff } = changeStrength(
      bench,
      { from: from5, strength: { ...mine, equipment: 'none' } },
      today,
    );
    expect(diff.days).toEqual([]);
    expect(strengthOn(proposed, from5).equipment).toBe('none');
  });

  it('refuses the choices that are in effect already, whatever the order of the days', () => {
    const same = { ...mine, availableDays: [...mine.availableDays].reverse() };
    for (const strength of [mine, same]) {
      expect(
        failure(() => changeStrength(bench, { from: from5, strength }, today)).problem,
      ).toEqual({ code: 'changes-nothing' });
    }
    const none = changed(bench, from5, { enabled: false });
    const alsoOff = { ...mine, minutes: 20, sessionsPerWeek: 0 } as const;
    expect(
      failure(() => changeStrength(none, { from: from5, strength: alsoOff }, today)).problem,
    ).toEqual({ code: 'changes-nothing' });
  });

  it('takes the choices of the Monday where they change later', () => {
    const later = changed(bench, mondayOfWeek(bench, 7), { minutes: 45 });
    const { proposed } = changeStrength(later, { from: from5, strength: mine }, today);
    expect(strengthOf(proposed)).toEqual(strengthOf(bench));
  });

  it('refuses more sessions than days, and a start that is no Monday or has a logged run', () => {
    const tooMany = { ...mine, sessionsPerWeek: 3, availableDays: ['mon', 'tue'] } as const;
    expect(
      failure(() => changeStrength(bench, { from: from5, strength: tooMany }, today)),
    ).toMatchObject({
      field: 'change.strength.sessionsPerWeek',
      problem: { code: 'strength-exceeds-days' },
    });
    const strength = { ...mine, minutes: 45 } as const;
    expect(
      failure(() => changeStrength(bench, { from: addDays(from5, 1), strength }, today)).problem,
    ).toEqual({ code: 'not-monday' });
    const run = sessionsOf(bench).find((s) => s.kind === 'run' && s.date >= from5) as Session;
    const logged = logSession(
      bench,
      { sessionId: run.id, date: run.date, status: 'skipped', skipReason: 'noTime' },
      run.date,
    );
    expect(failure(() => changeStrength(logged, { from: from5, strength }, today)).problem).toEqual(
      { code: 'start-before-log' },
    );
  });

  it('gives the plan that follows the latest choices', () => {
    const shorter = changed(bench, from5, { minutes: 45 });
    expect(shorter.nextPlan?.strength.minutes).toBe(45);
    expect(followOn(shorter).strength.minutes).toBe(45);
    const styled = changeStyle(
      shorter,
      { from: from5, style: { volume: 'steady', difficulty: 'comfortable' } },
      today,
    ).proposed;
    expect(styled.nextPlan?.strength.minutes).toBe(45);
  });

  it('gives an open-ended base the choices of its last week when it grows and is followed', () => {
    const request = Object.values(RUNNERS).find(
      (r) => r.kind === 'base' && r.base.weeks === undefined,
    );
    const base = generatePlan(request);
    const from = mondayOfWeek(base, 3);
    const strength = { ...mine, minutes: 45, sessionsPerWeek: 2 } as const;
    const shorter = changeStrength(base, { from, strength }, base.request.startDate).proposed;
    const grown = extendPlan(shorter).proposed;
    const added = strengthOf(grown, addDays(shorter.weeks.at(-1)?.startDate as IsoDate, 7));
    expect(added.length).toBeGreaterThan(0);
    expect(new Set(added.map((s) => s.minutes))).toContain(45);
    expect(followOn(shorter).strength).toEqual(strength);
  });

  it('drops a record that starts after the plan is cut', () => {
    const plan = changed(bench, from5, { minutes: 45 });
    expect(cutPlanAt(plan, addDays(from5, -1))?.adjustments).toEqual([]);
  });
});

describe('legs from one week to the next', () => {
  // Legs on Sunday, and also possible on the Monday after it: both are clear of the hard runs
  const request = {
    ...benchmarkRequest(),
    runner: {
      ...benchmarkRequest().runner,
      availableDays: ['wed', 'fri', 'sat'],
      longRunDay: 'fri',
      runsPerWeek: 3,
    },
    strength: { ...mine, sessionsPerWeek: 1, availableDays: ['sun'], legDay: 'separate' },
  } as const;
  const plan = generatePlan(request);
  const mondays = plan.weeks.filter((w) => w.index > 1 && w.index < 8).map((w) => w.startDate);
  const legsInARow = (p: Plan) => {
    const legs = strengthOf(p)
      .filter((s) => s.type === 'lower' || s.type === 'full')
      .map((s) => s.date);
    return legs.filter((d) => legs.includes(addDays(d, 1)));
  };
  const anyDay = { sessionsPerWeek: 1, availableDays: ['mon', 'tue'] } as const;

  it('keep a day between them where the strength choices change', () => {
    let tried = 0;
    for (const from of mondays) {
      const after = changed(plan, from, anyDay, plan.request.startDate);
      expect(legsInARow(after)).toEqual([]);
      if (strengthOf(plan).some((s) => s.date === addDays(from, -1) && s.type === 'full')) tried++;
    }
    expect(tried).toBeGreaterThan(0);
  });

  it('keep a day between them where the weeks are made again', () => {
    const unit = 'mi';
    const on = plan.request.startDate;
    for (const from of mondays) {
      const later = addDays(from, 7);
      const both = changed(
        plan,
        from,
        { availableDays: WEEKDAYS, sessionsPerWeek: 4 },
        '2026-11-23',
      );
      if (later >= mondayOfWeek(plan, 9)) continue;
      const again = changeUnit(both, { from: later, unit }, on).proposed;
      expect(legsInARow(again)).toEqual([]);
    }
  });

  it('keep a day between them after legs that the runner moved to the Sunday', () => {
    const on = plan.request.startDate;
    const onMondays = generatePlan({
      ...request,
      strength: { ...request.strength, availableDays: ['mon'] },
    });
    const from = mondayOfWeek(plan, 3);
    const legs = strengthOf(onMondays, addDays(from, -7))[0] as StrengthSession;
    expect(legs.type).toBe('full');
    const moved = moveSession(onMondays, legs.id, addDays(from, -1)).proposed;
    expect(legsInARow(moved)).toEqual([addDays(from, -1)]);
    expect(legsInARow(changeUnit(moved, { from, unit: 'mi' }, on).proposed)).toEqual([]);
  });
});

it('changes a stored plan with core sessions of an hour, which stay so before the change', () => {
  const fresh = generatePlan({
    ...benchmarkRequest(),
    strength: { ...mine, focus: 'running', minutes: 60 },
  });
  const stored: Plan = {
    ...fresh,
    weeks: fresh.weeks.map((w) => ({
      ...w,
      sessions: w.sessions.map((s) =>
        isStrength(s) && s.minutes === 30 ? { ...s, minutes: 60 as const } : s,
      ),
    })),
  };
  const cores = (p: Plan, from?: IsoDate, to?: IsoDate) =>
    new Set(
      strengthOf(p, from, to)
        .filter((s) => s.type === 'core' && s.minutes !== 20)
        .map((s) => s.minutes),
    );
  const after = changed(stored, from5, { equipment: 'dumbbells' });
  expect(cores(after, '', addDays(from5, -1))).toEqual(new Set([60]));
  expect(cores(after, from5)).toEqual(new Set([30]));
});

describe('changeStrength on a plan the runner changed', () => {
  it('places strength around a moved run, which stays where it is', () => {
    let tried = 0;
    for (const week of bench.weeks.filter((w) => w.startDate >= from5)) {
      for (const run of week.sessions.filter((s) => s.kind === 'run')) {
        for (const day of moveDays(bench, run.id).filter((d) => d >= from5)) {
          const moved = moveSession(bench, run.id, day).proposed;
          for (const legDay of ['withHardRuns', 'separate'] as const) {
            const plan = changed(moved, from5, { minutes: 45, legDay, availableDays: WEEKDAYS });
            // Placed for the week as it is, so nothing new clashes with the run
            const clashes = planWarnings(plan).filter((r) => r.code.startsWith('MOVED_STRENGTH_'));
            expect(clashes, `${run.id} to ${day}`).toEqual([]);
            tried++;
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(100);
  });

  it('plans strength anew where the runner moved a session within the weeks', () => {
    const session = strengthOf(bench, from5)[0] as StrengthSession;
    const day = moveDays(bench, session.id).find(
      (d) => d >= from5 && sameWeek(d, session.date),
    ) as IsoDate;
    const moved = moveSession(bench, session.id, day).proposed;
    const plan = changed(moved, from5, { equipment: 'none' });
    expect(strengthOf(plan, from5).some((s) => s.movedFrom !== undefined)).toBe(false);
  });

  it('counts a session done early in the week before, and leaves it there', () => {
    let tried = 0;
    for (const week of bench.weeks.filter((w) => w.startDate >= from5)) {
      const from = week.startDate;
      for (const session of week.sessions.filter(isStrength)) {
        for (const day of moveDays(bench, session.id).filter((d) => d < from)) {
          const moved = moveSession(bench, session.id, day).proposed;
          const early = strengthOf(moved).find((s) => plannedId(s) === session.id);
          const end = addDays(from, 6);
          for (const over of [
            { minutes: 45 },
            { legDay: 'separate', availableDays: WEEKDAYS },
          ] as const) {
            const plan = changed(moved, from, over);
            expect(strengthOf(plan)).toContainEqual(early);
            expect(strengthOf(plan, from, end)).toHaveLength(
              week.sessions.filter(isStrength).length - 1,
            );
          }
          expect(strengthOf(changed(moved, from, { enabled: false }))).toContainEqual(early);
          tried++;
        }
      }
    }
    expect(tried).toBeGreaterThan(5);
  });

  it('plans anew a session of the week before that was moved into the changed weeks', () => {
    const last = strengthOf(bench, '', addDays(from5, -1)).at(-1) as StrengthSession;
    const day = moveDays(bench, last.id).find((d) => d >= from5) as IsoDate;
    const moved = moveSession(bench, last.id, day).proposed;
    const plan = changed(moved, from5, { minutes: 45 });
    expect(strengthOf(plan, from5).filter((s) => plannedDate(s) < from5)).toEqual([]);
    expect(strengthOf(plan, from5)).toEqual(
      strengthOf(changed(bench, from5, { minutes: 45 }), from5),
    );
  });

  const tuesday = addDays(from5, 1);
  it.each(['none', 'easy'] as const)('plans none during a trip with %s running', (running) => {
    const trip = { start: tuesday, end: addDays(tuesday, 2), running };
    const away = goAway(bench, trip, today).proposed;
    const plan = changed(away, from5, { minutes: 45, sessionsPerWeek: 3, availableDays: WEEKDAYS });
    expect(strengthOf(plan, trip.start, trip.end)).toEqual([]);
    expect(strengthOf(plan, addDays(trip.end, 1)).length).toBeGreaterThan(0);
  });

  it('does not say that a trip left no day for strength', () => {
    const trip = { start: from5, end: addDays(from5, 6), running: 'none' } as const;
    const away = goAway(bench, trip, today).proposed;
    const plan = changed(away, from5, { minutes: 45 });
    expect(plan.warnings).not.toContainEqual(
      expect.objectContaining({
        code: 'STRENGTH_DROPPED',
        params: expect.objectContaining({ week: 5 }),
      }),
    );
  });

  it('eases strength on the days of an easing', () => {
    const window = { start: from5, days: 7 };
    const eased = easeOff(bench, window, today).proposed;
    const plan = changed(eased, from5, {
      minutes: 45,
      sessionsPerWeek: 3,
      availableDays: WEEKDAYS,
    });
    const inside = strengthOf(plan, from5, addDays(from5, 6));
    expect(inside).toHaveLength(3);
    for (const s of inside) {
      expect(s.intensity).toBe('light');
      expect(['lower', 'full']).not.toContain(s.type);
      expect(s.why.map((r) => r.code)).toContain('EASING');
    }
    expect(strengthOf(plan, addDays(from5, 7)).some((s) => s.intensity !== 'light')).toBe(true);
  });

  it('eases strength with the runs on the way back from a trip', () => {
    const trip = { start: addDays(from5, -10), end: addDays(from5, -1), running: 'none' } as const;
    const away = goAway(bench, trip, today).proposed;
    const easedRuns = new Set(
      sessionsOf(away)
        .filter((s) => s.kind === 'run' && s.why.some((r) => r.code === 'RETURN'))
        .map((s) => s.date),
    );
    const plan = changed(away, from5, { minutes: 45, availableDays: WEEKDAYS, sessionsPerWeek: 4 });
    const both = strengthOf(plan, from5).filter((s) => easedRuns.has(s.date));
    expect(both.length).toBeGreaterThan(0);
    for (const s of both) expect(s.why.map((r) => r.code)).toContain('RETURN');
  });

  it('treats a return after missed runs in the same way', () => {
    const missed = mondayOfWeek(bench, 4);
    const back = easeBackIn(bench, addDays(missed, 7)).proposed;
    const plan = changed(
      back,
      from5,
      { minutes: 45, availableDays: WEEKDAYS, sessionsPerWeek: 4 },
      addDays(missed, 7),
    );
    expect(strengthOf(plan, from5).some((s) => s.why.some((r) => r.code === 'RETURN'))).toBe(true);
  });

  it('keeps strength away from a tune-up race', () => {
    for (let i = 0; i < 7; i++) {
      const date = addDays(from5, i);
      const raced = addTuneUp(bench, { date, distanceM: 5000 }, today).proposed;
      for (const legDay of ['withHardRuns', 'separate'] as const) {
        const plan = changed(raced, from5, { legDay, sessionsPerWeek: 4, availableDays: WEEKDAYS });
        expect(strengthOf(plan, addDays(date, -1), date), date).toEqual([]);
        const near = strengthOf(plan, addDays(date, -2), addDays(date, 1));
        expect(
          near.every((s) => s.type === 'upper' || s.type === 'core'),
          date,
        ).toBe(true);
        expect(strengthOf(plan, from5, addDays(from5, 6)).length).toBeGreaterThan(0);
      }
    }
  });

  it('leaves activities and the runs cleared for them alone', () => {
    const busy = addActivity(
      bench,
      { date: addDays(from5, 5), type: 'cycle', minutes: 180 },
      today,
    ).proposed;
    changed(busy, from5, { minutes: 45, sessionsPerWeek: 4, availableDays: WEEKDAYS });
  });

  it('changes a plan with a repeated week', () => {
    const request = Object.values(RUNNERS).find((r) => r.kind === 'runWalk') as PlanRequest;
    const plan = repeatWeek(generatePlan(request), 2).proposed;
    const from = mondayOfWeek(plan, 3);
    const strength = { ...mine, minutes: 30, sessionsPerWeek: 2 } as const;
    const { proposed } = changeStrength(plan, { from, strength }, plan.request.startDate);
    expect(others(proposed)).toEqual(others(plan));
    expect(strengthOf(proposed, from).length).toBe(
      2 * (plan.weeks.length - 2 - (plan.weeks[0]?.index === 0 ? 1 : 0)),
    );
    const again = repeatWeek(proposed, 2).proposed;
    expect(again.adjustments).toEqual([{ kind: 'strength', from: addDays(from, 7), strength }]);
  });
});

describe('changeStrength on plans with any changes', () => {
  // Refused with a problem the runner can read; anything else is a bug
  const attempt = (plan: Plan, change: (p: Plan) => Proposal): Plan => {
    try {
      return change(plan).proposed;
    } catch (e) {
      if (e instanceof InvalidRequestError && e.problem) return plan;
      throw e;
    }
  };

  it.each(PLANS)('no run, race or activity ever changes: %s', (_, request) => {
    const random = seeded(7);
    const below = (n: number) => Math.floor(random() * n);
    const one = <T>(items: readonly T[]): T => items[below(items.length)] as T;
    const start = generatePlan(request);
    const on = request.startDate;
    let tried = 0;
    for (let round = 0; round < 60; round++) {
      const day = () => addDays(on, below(7 * start.weeks.length));
      const kinds: ((p: Plan) => Proposal)[] = [
        (p) => {
          const { id } = one(sessionsOf(p).filter((s) => s.kind === 'run' || isStrength(s)));
          const days = moveDays(p, id);
          return moveSession(p, id, days.length > 0 ? one(days) : on);
        },
        (p) => {
          const date = day();
          const running = one(['none', 'easy'] as const);
          return goAway(p, { start: date, end: addDays(date, below(12)), running }, on);
        },
        (p) => easeOff(p, { start: day(), days: 1 + below(7) }, on),
        (p) => addTuneUp(p, { date: day(), distanceM: 3000 }, on),
        (p) => addActivity(p, { date: day(), type: 'cycle', minutes: 30 + below(200) }, on),
        (p) => hotDay(p, { date: day(), celsius: 30 }, on),
        (p) => changeStrength(p, { from: one(p.weeks).startDate, strength: one(SETUPS) }, on),
      ];
      let plan = start;
      for (let i = 0; i < 6; i++) plan = attempt(plan, one(kinds));
      const from = one(plan.weeks.filter((w) => w.index >= 1)).startDate;
      const strength = one(SETUPS);
      if (sameStrength(strength, strengthOn(plan, from))) continue;
      const after = changed(plan, from, strength, on);
      expect(undoPlan(plan, after)).toEqual(plan);
      tried++;
      // A hot day beside an activity stops weeks from being made again, with or without strength (#336)
      if (plan.adjustments?.some((r) => r.kind === 'heat')) continue;
      const style = { volume: 'steady', difficulty: 'comfortable' } as const;
      const styled = attempt(after, (p) => changeStyle(p, { from, style }, on));
      expect(strengthOn(styled, from)).toEqual(strength);
    }
    expect(tried).toBeGreaterThan(50);
  });
});

describe('after a strength change', () => {
  const over = { minutes: 45, equipment: 'dumbbells' } as const;
  const shorter = changed(bench, from5, over);
  const wanted = { ...mine, ...over };
  const from6 = mondayOfWeek(bench, 6);
  const days = {
    availableDays: ['tue', 'wed', 'fri', 'sat'],
    longRunDay: 'sat',
    runsPerWeek: 4,
  } as const;

  it('weeks made again keep the choices', () => {
    const style = { volume: 'steady', difficulty: 'comfortable' } as const;
    const result = { distanceM: 5000, timeS: 1410, date: addDays(from5, 2) };
    const made: Plan[] = [
      changeDays(shorter, { from: from6, days }, today).proposed,
      changeDays(shorter, { from: mondayOfWeek(bench, 4), days }, today).proposed,
      changeStyle(shorter, { from: from6, style }, today).proposed,
      changeUnit(shorter, { from: from6, unit: 'mi' }, today).proposed,
      recalibrate(shorter, result).proposed,
    ];
    for (const plan of made) {
      expect(plan.adjustments).toContainEqual({ kind: 'strength', from: from5, strength: wanted });
      const full = (p: Plan, a?: IsoDate, b?: IsoDate) =>
        new Set(strengthOf(p, a, b).map((s) => s.minutes));
      expect(full(plan, from6)).toEqual(new Set([45, 20]));
      expect(full(plan, '', addDays(from5, -1))).not.toContain(45);
    }
    expect(strengthOf(regenerateFrom(shorter, from5, {}))).toEqual(strengthOf(shorter));
  });

  it('a change of days before it plans strength by the choices of each week', () => {
    const plan = changeDays(shorter, { from: mondayOfWeek(bench, 4), days }, today).proposed;
    const plain = changeDays(bench, { from: mondayOfWeek(bench, 4), days }, today).proposed;
    expect(strengthOf(plan, '', addDays(from5, -1))).toEqual(
      strengthOf(plain, '', addDays(from5, -1)),
    );
    expect(strengthOf(plan, from5)).toEqual(strengthOf(changed(plain, from5, over), from5));
  });

  it('undo gives the plan before', () => {
    expect(undoPlan(bench, shorter)).toEqual(bench);
  });

  it('undo keeps what is done, and the choices of the weeks that stay', () => {
    const style = { volume: 'steady', difficulty: 'comfortable' } as const;
    const styled = changeStyle(shorter, { from: from5, style }, today).proposed;
    const run = sessionsOf(styled).find(
      (s) =>
        s.kind === 'run' &&
        s.date >= from5 &&
        JSON.stringify(s) !== JSON.stringify(sessionsOf(bench).find((b) => b.id === s.id)),
    ) as Session;
    const logged = logSession(
      styled,
      { sessionId: run.id, date: run.date, status: 'done', where: 'outdoors' },
      run.date,
    );
    const undone = undoPlan(bench, logged);
    expect(sessionsOf(undone)).toContainEqual(run);
    expect(strengthOn(undone, '2027-03-01')).toEqual(mine);
    // Back to the plan with 45 minutes, those stay
    const toLonger = undoPlan(shorter, logged);
    expect(strengthOn(toLonger, from5)).toEqual(wanted);
  });
});

describe('the exercises after a strength change', () => {
  const plan = changed(bench, from5, { minutes: 45, equipment: 'none' });
  const setup = (over: Partial<StrengthPrefs>) =>
    generatePlan({ ...benchmarkRequest(), strength: { ...mine, ...over } });
  const wanted = setup({ minutes: 45, equipment: 'none' });

  it('the checklist of a session goes by the choices of its own week', () => {
    expect(strengthOf(plan, from5).length).toBeGreaterThan(0);
    for (const { id, date } of strengthOf(plan)) {
      expect(strengthChecklist(plan, id)).toEqual(
        strengthChecklist(date < from5 ? bench : wanted, id),
      );
    }
  });

  it('so does its workout in openGym', () => {
    for (const { id, date } of strengthOf(plan)) {
      expect(strengthWorkoutOn(plan, id, 'some')).toEqual(
        strengthWorkoutOn(date < from5 ? bench : wanted, id, 'some'),
      );
    }
  });

  it('a session moved over the start keeps the choices it was planned with', () => {
    const last = strengthOf(plan, '', addDays(from5, -1)).at(-1) as StrengthSession;
    const day = moveDays(plan, last.id).find((d) => d >= from5) as IsoDate;
    const moved = moveSession(plan, last.id, day).proposed;
    const there = strengthOf(moved, from5).find((s) => s.movedFrom === last.date);
    expect(strengthWorkoutOn(moved, there?.id ?? '', 'some')).toEqual(
      strengthWorkoutOn(bench, last.id, 'some'),
    );
  });

  it('a session done early, before the start, stays what it was', () => {
    const early = strengthOf(bench, from5)[0] as StrengthSession;
    const day = moveDays(bench, early.id).find((d) => d < from5) as IsoDate;
    const moved = moveSession(bench, early.id, day).proposed;
    const there = strengthOf(moved, '', addDays(from5, -1)).find((s) => s.movedFrom);
    const id = there?.id ?? '';
    const after = changed(moved, from5, { minutes: 30, equipment: 'none' });
    expect(strengthWorkoutOn(after, id, 'some')).toEqual(strengthWorkoutOn(moved, id, 'some'));
    expect(strengthChecklist(after, id)).toEqual(strengthChecklist(moved, id));
  });

  it('the plan has each workout once, as it is at its last use, in the order of first use', () => {
    const uses = strengthOf(plan).map((s) => strengthWorkoutOn(plan, s.id, 'some'));
    const ids = [...new Set(uses.map((w) => w.id))];
    const last = ids.map((id) => uses.filter((w) => w.id === id).at(-1));
    expect(strengthWorkouts(plan, 'some')).toEqual(last);
    expect(last).not.toEqual(ids.map((id) => uses.find((w) => w.id === id)));
    const gym = strengthWorkouts(plan, 'some').find((w) => w.id === 'legs');
    expect(gym).toEqual(strengthWorkouts(wanted, 'some').find((w) => w.id === 'legs'));
  });

  it('counts the short core as asked for only where the choices ask for it', () => {
    const core = { minutes: 20, sessionsPerWeek: 3, availableDays: WEEKDAYS } as const;
    const short = changed(bench, from5, core);
    const asked = setup(core);
    for (const { id } of strengthOf(short, from5)) {
      expect(strengthWorkoutId(short, id)).toBe(strengthWorkoutId(asked, id));
    }
  });
});

it('leaves the plan open to later changes where the running days switch behind it', () => {
  const request = {
    ...benchmarkRequest(),
    runner: { ...benchmarkRequest().runner, runsPerWeek: 3, availableDays: WEEKDAYS },
  };
  const plan = generatePlan({
    ...request,
    runner: { ...request.runner, longRunDay: 'tue' },
    strength: { ...request.strength, enabled: false },
  });
  const today = plan.request.startDate;
  const monday = (week: number) => plan.weeks.find((w) => w.index === week)?.startDate ?? '';
  const days = {
    availableDays: ['mon', 'tue', 'thu', 'sat'],
    longRunDay: 'mon',
    runsPerWeek: 3,
  } as const;
  const onDays = changeDays(plan, { from: monday(4), days }, today).proposed;
  const strength = {
    enabled: true,
    focus: 'running',
    legDay: 'separate',
    sessionsPerWeek: 1,
    availableDays: ['sun'],
    minutes: 45,
    equipment: 'gym',
  } as const;
  const strong = changeStrength(onDays, { from: monday(2), strength }, today).proposed;
  const inMiles = changeUnit(strong, { from: monday(2), unit: 'mi' }, today).proposed;
  expect(strengthOf(inMiles).map((s) => s.date)).toEqual(strengthOf(strong).map((s) => s.date));
});
