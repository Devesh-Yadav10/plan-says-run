import { activitySuggestion, easeForActivity, shortenForActivity } from './activitycard.js';
import { easeOff, goAway } from './adjust.js';
import { followOn, followerStartDate } from './chain.js';
import { checkPlan } from './checks.js';
import { atAltitude, clearHotDay, hotDay } from './conditions.js';
import { addDays, mondayOf } from './dates.js';
import { changeDays } from './days.js';
import { EngineError } from './errors.js';
import { fitnessEntry } from './fitnesslog.js';
import { LEAST_S, TODAY, input, randomTakeover, seeded } from './fixtures/takeovers.js';
import { generatePlan } from './generate.js';
import { logSession, pacedReps } from './log.js';
import { paceCheck } from './pacecheck.js';
import { setGoalTime } from './goal.js';
import { easeBackIn } from './missed.js';
import { moveSession, recalibrate } from './operations.js';
import { addActivity, removeActivity } from './plannedactivity.js';
import { changeStyle } from './restyle.js';
import { changeUnit } from './reunit.js';
import { easeSession, shortenSession } from './shorten.js';
import { takeOver } from './takeover.js';
import { isTakenOver } from './takenover.js';
import { addTuneUp } from './tuneup.js';
import type { IsoDate, Plan, PlanTakeover, Proposal, Session, Week, Weekday } from './types.js';
import { undoPlan } from './undo.js';

type Random = () => number;
type Change = (plan: Plan, today: IsoDate, random: Random) => Proposal | undefined;

const pickOf = <T>(random: Random, from: readonly T[]): T | undefined =>
  from[Math.floor(random() * from.length)];
const aheadOf = (plan: Plan, today: IsoDate): Session[] =>
  plan.weeks.flatMap((w) => w.sessions).filter((s) => s.date >= today);
const runsAhead = (plan: Plan, today: IsoDate) =>
  aheadOf(plan, today).filter((s) => s.kind === 'run');
const some = (plan: Plan, today: IsoDate, random: Random): IsoDate =>
  addDays(today, Math.floor(random() * 21));
const nextMonday = (today: IsoDate): IsoDate => addDays(mondayOf(today), 7);

const CHANGES: Record<string, Change> = {
  moveSession: (plan, today, random) => {
    const s = pickOf(random, runsAhead(plan, today));
    const to = s && addDays(s.date, pickOf(random, [-2, -1, 1, 2]) as number);
    return to && to >= today ? moveSession(plan, s.id, to) : undefined;
  },
  shortenSession: (plan, today, random) => {
    const s = pickOf(random, runsAhead(plan, today));
    return (
      s && shortenSession(plan, s.id, { seconds: Math.round(s.estimatedDurationS * 0.7) }, today)
    );
  },
  easeSession: (plan, today, random) => {
    const s = pickOf(random, runsAhead(plan, today));
    return s && easeSession(plan, s.id, today);
  },
  easeOff: (plan, today, random) =>
    easeOff(plan, { start: today, days: pickOf(random, [2, 4, 7]) as number }, today),
  goAway: (plan, today, random) => {
    const start = some(plan, today, random);
    const running = pickOf(random, ['none', 'easy'] as const) as 'none' | 'easy';
    return goAway(plan, { start, end: addDays(start, Math.floor(random() * 10)), running }, today);
  },
  changeDays: (plan, today, random) => {
    const days = pickOf(random, [
      { availableDays: ['tue', 'thu', 'sun'], longRunDay: 'sun', runsPerWeek: 3 },
      { availableDays: ['mon', 'wed', 'fri', 'sat'], longRunDay: 'sat', runsPerWeek: 4 },
      { availableDays: ['mon', 'tue', 'thu', 'fri', 'sun'], longRunDay: 'mon', runsPerWeek: 5 },
    ] satisfies { availableDays: Weekday[]; longRunDay: Weekday; runsPerWeek: number }[]);
    return days && changeDays(plan, { from: nextMonday(today), days }, today);
  },
  changeStyle: (plan, today, random) => {
    const style = pickOf(random, [
      { volume: 'steady', difficulty: 'balanced' },
      { volume: 'steady', difficulty: 'challenging' },
      { volume: 'progressive', difficulty: 'balanced' },
    ] as const);
    return style && changeStyle(plan, { from: nextMonday(today), style }, today);
  },
  addTuneUp: (plan, today, random) =>
    addTuneUp(
      plan,
      { date: some(plan, today, random), distanceM: pickOf(random, [5000, 10_000]) as number },
      today,
    ),
  setGoalTime: (plan, _, random) => {
    const forecast = 3000 + Math.floor(random() * 600);
    return setGoalTime(plan, forecast);
  },
  easeBackIn: (plan, today) => easeBackIn(plan, today),
  addActivity: (plan, today, random) =>
    addActivity(plan, { date: some(plan, today, random), type: 'hike', minutes: 240 }, today),
  removeActivity: (plan, today, random) => {
    const date = some(plan, today, random);
    const { proposed } = addActivity(plan, { date, type: 'swim', minutes: 60 }, today);
    const added = aheadOf(proposed, today).find((s) => s.kind === 'activity' && s.date === date);
    return added && removeActivity(proposed, added.id, today);
  },
  hotDay: (plan, today, random) => {
    const s = pickOf(random, runsAhead(plan, today));
    return s && hotDay(plan, { date: s.date, celsius: 32 }, today);
  },
  clearHotDay: (plan, today, random) => {
    const s = pickOf(random, runsAhead(plan, today));
    if (!s) return undefined;
    const { proposed } = hotDay(plan, { date: s.date, celsius: 32 }, today);
    return clearHotDay(proposed, s.date, today);
  },
  atAltitude: (plan, today) =>
    atAltitude(plan, { window: { start: today, days: 10 }, metres: 2200 }, today),
  recalibrate: (plan, today, random) =>
    recalibrate(
      plan,
      { distanceM: 5000, timeS: 1300 + Math.floor(random() * 500), date: today, source: 'tuneUp' },
      today,
    ),
  forActivity: (plan, today) => {
    const record = {
      id: 'a-1',
      source: { bundleId: 'com.apple.health' },
      start: `${today}T08:00:00.000Z`,
      end: `${today}T13:00:00.000Z`,
      date: today,
      type: 'hike',
      durationS: 5 * 3600,
    } as const;
    const found = activitySuggestion(plan, [record], { restHr: 60, maxHr: 190 }, today);
    if (!found) return undefined;
    return (found.canShorten ? shortenForActivity : easeForActivity)(plan, found, today);
  },
  changeUnit: (plan, today) => changeUnit(plan, { from: nextMonday(today), unit: 'mi' }, today),
};
// These change what a run weighs in time, not how much is run
const REPACED = ['recalibrate', 'atAltitude', 'hotDay'];

// Few of the runners had a pause, or have a hard run next to today
const APPLIES: Record<string, number> = { easeBackIn: 5, forActivity: 10 };

// Undefined when the engine refuses the change for a reason it names
function changed(name: string, plan: Plan, today: IsoDate, random: Random): Plan | undefined {
  try {
    return CHANGES[name]?.(plan, today, random)?.proposed;
  } catch (e) {
    if (e instanceof EngineError && e.problem) return undefined;
    throw e;
  }
}

// An answered activity card stays answered after an undo, as on any plan
const unanswered = (plan: Plan): Plan =>
  Object.fromEntries(Object.entries(plan).filter(([k]) => k !== 'activityDismissed')) as Plan;

const pastOf = (plan: Plan, today: IsoDate) => ({
  sessions: plan.weeks.flatMap((w) => w.sessions).filter((s) => s.date < today || isTakenOver(s)),
  weeks: plan.weeks.filter((w) => w.startDate < mondayOf(today)),
  log: plan.log,
  takeover: plan.takeover,
});
const ranS = (w: Week): number =>
  w.sessions.reduce((sum, s) => sum + (s.kind === 'run' ? s.estimatedDurationS : 0), 0);

function expectNoJump(plan: Plan, today: IsoDate, name: string, slack: number): void {
  const { week, volumeS } = (plan.takeover as PlanTakeover).resume;
  for (const w of plan.weeks.filter((x) => x.startDate > today)) {
    if (w.sessions.some((s) => s.kind === 'race')) continue;
    const loaded = plan.weeks.filter(
      (x) => x.index >= week && x.index <= w.index && (x.index === week || !x.isCutback),
    ).length;
    const ceiling = Math.max(volumeS * 1.1 ** loaded, LEAST_S[plan.request.runner.level]);
    expect(ranS(w), `${name}, week ${w.index}`).toBeLessThanOrEqual(
      ceiling * slack + w.sessions.length * 300 + 600,
    );
  }
}

const random = seeded(276);
const PLANS = Array.from({ length: 260 }, () => randomTakeover(random)).flatMap((r) => {
  try {
    return [{ ...r, plan: takeOver(r.input, r.today).plan }];
  } catch (e) {
    if (e instanceof EngineError && e.problem) return [];
    throw e;
  }
});

it('has 200 plans to change', () => {
  expect(PLANS.length).toBeGreaterThanOrEqual(200);
});

describe.each(Object.keys(CHANGES))('%s on a plan taken over', (name) => {
  it('gives a valid plan with the past as it was and no jump, and undoes to the plan before', () => {
    let applied = 0;
    PLANS.forEach(({ plan, today, name: runner }, i) => {
      const at = `${name} on plan ${i}: ${runner}`;
      const next = changed(name, plan, today, random);
      if (!next) return;
      applied++;
      try {
        checkPlan(next);
      } catch (e) {
        throw new Error(at, { cause: e });
      }
      expect(pastOf(next, today), at).toEqual(pastOf(plan, today));
      // A run moved to another week is that week's to carry: the runner chose it
      if (name !== 'moveSession') expectNoJump(next, today, at, REPACED.includes(name) ? 1.35 : 1);
      expect(unanswered(undoPlan(plan, next)), at).toEqual(plan);
    });
    expect(applied).toBeGreaterThan(APPLIES[name] ?? 40);
  });
});

it('undoes the last of two changes, and then both', () => {
  const names = Object.keys(CHANGES);
  let applied = 0;
  PLANS.forEach(({ plan, today, name: runner }, i) => {
    const [a, b] = [pickOf(random, names) as string, pickOf(random, names) as string];
    const once = changed(a, plan, today, random);
    const twice = once && changed(b, once, today, random);
    if (!once || !twice) return;
    applied++;
    const at = `${a}, then ${b} on plan ${i}: ${runner}`;
    checkPlan(twice);
    expect(unanswered(undoPlan(once, twice)), at).toEqual(unanswered(once));
    const both = undoPlan(plan, twice, [], [once]);
    checkPlan(both);
    expect(unanswered(both), at).toEqual(plan);
  });
  expect(applied).toBeGreaterThan(80);
});

describe('what follows from a plan taken over', () => {
  const { plan } = takeOver(input(), TODAY);

  it('gives a recovery plan after the race as on any plan', () => {
    const result = { distanceM: 10_000, timeS: 3000, date: '2027-01-24' };
    const next = generatePlan(followOn(plan, { raceResult: result }));
    checkPlan(next);
    expect(next.request.kind).toBe('recovery');
    expect(next.weeks[0]?.startDate).toBe(followerStartDate(plan));
    expect(next).not.toHaveProperty('takeover');
  });

  it('judges the paces of our runs and not of workouts another app planned', () => {
    expect(paceCheck(plan, TODAY)?.sessions).toEqual([]);
    const later = '2027-01-10';
    const paced = runsAhead(plan, TODAY).filter(
      (s) => s.date <= later && s.quality && pacedReps(s, 'km').length > 0,
    );
    expect(paced.length).toBeGreaterThan(1);
    const done = paced.reduce(
      (p, s) =>
        logSession(
          p,
          {
            sessionId: s.id,
            date: s.date,
            status: 'done',
            where: 'outdoors',
            repKph: pacedReps(s, 'km').map((r) => Math.round((r.band.maxKph + 1.5) * 10) / 10),
            effort: 2,
          },
          later,
        ),
      plan,
    );
    const check = paceCheck(done, later);
    expect(check?.sessions.map((s) => s.sessionId)).toEqual(paced.map((s) => s.id));
    expect(check?.suggestion?.direction).toBe('up');
  });

  it('has a forecast for the race and an entry in the fitness log', () => {
    const race = aheadOf(plan, TODAY).find((s) => s.kind === 'race');
    expect(race).toHaveProperty('forecast');
    const entry = fitnessEntry(plan, TODAY, { kind: 'plan', planKind: 'race' });
    expect(entry).toMatchObject({ vdot: plan.profile.vdot, basis: { date: '2026-12-17' } });
  });
});
