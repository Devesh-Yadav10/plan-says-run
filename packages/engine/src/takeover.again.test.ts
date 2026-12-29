import { goAway } from './adjust.js';
import { checkPlan } from './checks.js';
import { atAltitude, hotDay } from './conditions.js';
import { addDays, daysBetween, mondayOf } from './dates.js';
import { EngineError } from './errors.js';
import { TODAY, asDone, input, randomTakeover, request, seeded } from './fixtures/takeovers.js';
import { workout } from './fixtures/taken.js';
import { logFor, logSession } from './log.js';
import { moveSession, plannedId, sameWorkout } from './operations.js';
import { addActivity } from './plannedactivity.js';
import { isTakenOver } from './takenover.js';
import { takeOver } from './takeover.js';
import type { TakeoverInput } from './takeover.js';
import { addTuneUp } from './tuneup.js';
import type { IsoDate, Plan, RunSession, SessionLog } from './types.js';
import { changeStyle } from './restyle.js';
import { undoPlan } from './undo.js';

const runsOf = (plan: Plan): RunSession[] =>
  plan.weeks.flatMap((w) => w.sessions).filter((s): s is RunSession => s.kind === 'run');
const own = (plan: Plan): RunSession[] => runsOf(plan).filter((s) => !isTakenOver(s));
const on = (plan: Plan, date: IsoDate) =>
  plan.weeks.flatMap((w) => w.sessions).filter((s) => s.date === date);
const entryFor = (s: RunSession, runId?: string): SessionLog => ({
  sessionId: s.id,
  date: s.date,
  status: 'done',
  where: 'outdoors',
  effort: 5,
  ...(runId !== undefined && { runId }),
});
const done = (plan: Plan, s: RunSession, runId = `ours-${s.date}`): Plan =>
  logSession(plan, entryFor(s, runId), s.date);
const doneOf = (s: RunSession) => ({
  date: s.date,
  distanceM: s.estimatedDistanceM ?? 0,
  movingS: s.estimatedDurationS,
});

const FIRST = takeOver(input(), TODAY).plan;
const [a, b] = own(FIRST).filter((s) => s.date > TODAY) as [RunSession, RunSession];
const LATER = '2027-01-07'; // Thursday of week 7
const HERE = done(done(FIRST, a), b);
const since = (more: Partial<TakeoverInput> = {}): TakeoverInput => {
  const base = input(more);
  return { ...base, done: [...base.done, doneOf(a), doneOf(b)] };
};
const again = (more: Partial<TakeoverInput> = {}, plan = HERE, today = LATER) =>
  takeOver(since(more), today, { plan, waiting: [] }).plan;

describe('taking over the same plan again', () => {
  it('gives the same plan when nothing has changed', () => {
    expect(takeOver(input(), TODAY, { plan: FIRST, waiting: [] }).plan).toEqual(FIRST);
  });

  it('keeps the runs done here as they are, with their logs', () => {
    const plan = again();
    checkPlan(plan);
    for (const s of [a, b]) {
      expect(on(plan, s.date)).toContainEqual(s);
      expect(logFor(plan, s.id)).toEqual(logFor(HERE, s.id));
    }
    expect(runsOf(plan).filter(isTakenOver)).toEqual(runsOf(FIRST).filter(isTakenOver));
  });

  it('leaves out runs of ours that were missed, and goes on from this week', () => {
    const missed = own(HERE).filter((s) => s.date < LATER && s !== a && s !== b);
    expect(missed.length).toBeGreaterThan(0);
    const plan = again();
    for (const s of missed) expect(on(plan, s.date).filter((x) => x.kind === 'run')).toEqual([]);
    expect(plan.takeover).toMatchObject({ source: 'plan-1', resume: { week: 7 } });
    expect(own(plan).some((s) => s.date > LATER)).toBe(true);
  });

  it('fills a day with a new workout, but not one with a run done here', () => {
    const free = '2027-01-05';
    const workouts = [
      ...input().workouts,
      workout(a.date, { runId: 'file-1' }),
      workout(free, { runId: 'file-2' }),
    ];
    const plan = again({ workouts });
    expect(on(plan, a.date).filter((s) => s.kind === 'run')).toEqual([a]);
    const [filled] = on(plan, free);
    expect(filled && isTakenOver(filled)).toBe(true);
    expect(logFor(plan, filled?.id ?? '')).toMatchObject({ status: 'done', runId: 'file-2' });
    expect(plan.log?.filter((l) => l.runId === 'file-1')).toEqual([]);
  });

  it('takes no workout whose run is logged here on another day', () => {
    const workouts = [...input().workouts, workout('2027-01-05', { runId: `ours-${a.date}` })];
    expect(on(again({ workouts }), '2027-01-05').filter((s) => s.kind === 'run')).toEqual([]);
  });

  it('keeps a finished workout that a file no longer has', () => {
    const [gone, ...workouts] = input().workouts;
    const plan = again({ workouts });
    const kept = plan.log?.find((l) => l.runId === gone?.runId);
    expect(kept).toBeDefined();
    expect(runsOf(plan).filter(isTakenOver)).toHaveLength(input().workouts.length);
  });

  it('has a workout once when its run was deleted here and comes back', () => {
    const [first] = input().workouts;
    const log = HERE.log?.map((l) => {
      if (l.runId !== first?.runId) return l;
      return { sessionId: l.sessionId, date: l.date, status: l.status } as SessionLog;
    });
    const plan = again({}, { ...HERE, log: log ?? [] });
    expect(on(plan, first?.date ?? '')).toHaveLength(1);
    expect(plan.log?.some((l) => l.runId === first?.runId)).toBe(true);
  });

  it('counts a run logged by hand as run', () => {
    const plan = logSession(FIRST, entryFor(a), a.date);
    const byHand = takeOver(input(), addDays(a.date, 1), { plan, waiting: [] }).plan;
    const recorded = { ...input(), done: [...input().done, doneOf(a)] };
    const withRun = takeOver(recorded, addDays(a.date, 1), { plan, waiting: [] }).plan;
    expect(byHand.weeks).toEqual(withRun.weeks);
  });

  it('keeps the run of today and plans nothing else for it', () => {
    const plan = takeOver({ ...input(), done: [...input().done, doneOf(a)] }, a.date, {
      plan: done(FIRST, a),
      waiting: [],
    }).plan;
    expect(on(plan, a.date).filter((s) => s.kind === 'run')).toEqual([a]);
    expect(plan.takeover?.until).toBe(a.date);
  });

  it('takes other answers without judging the runs done by them', () => {
    const { runner } = request();
    const answers = request({
      fitness: { results: [] },
      runner: {
        ...runner,
        level: 1,
        availableDays: ['tue', 'sun'],
        longRunDay: 'sun',
        runsPerWeek: 2,
      },
    });
    const plan = again({ request: answers });
    checkPlan(plan);
    expect(on(plan, a.date)).toContainEqual(a);
  });

  it('keeps a run of a later day or week that is done already', () => {
    const early = own(FIRST).find((s) => s.date >= '2027-01-04') as RunSession;
    const today = '2027-01-02';
    const moved = moveSession(FIRST, early.id, today).proposed;
    const session = runsOf(moved).find((s) => plannedId(s) === early.id) as RunSession;
    const across = takeOver({ ...input(), done: [...input().done, doneOf(session)] }, today, {
      plan: done(moved, session),
      waiting: [],
    }).plan;
    checkPlan(across);
    const [kept] = on(across, today).filter((s) => s.kind === 'run') as [RunSession];
    expect(sameWorkout(kept, session)).toBe(true);
    expect(logFor(across, kept.id)).toBeDefined();

    // Logged for its planned day, which is still to come
    const ahead = { ...entryFor(b, 'r-b'), date: b.date };
    const plan = logSession(FIRST, ahead, b.date);
    const day = addDays(b.date, -1);
    const next = takeOver(
      { ...input(), done: [...input().done, { ...doneOf(b), date: day }] },
      day,
      {
        plan,
        waiting: [],
      },
    ).plan;
    checkPlan(next);
    expect(next.log?.find((l) => l.runId === 'r-b')).toMatchObject({ date: day, status: 'done' });
  });

  it('keeps a treadmill run that waits for its speeds', () => {
    const today = addDays(a.date, 1);
    const plan = takeOver({ ...input(), done: [...input().done, doneOf(a)] }, today, {
      plan: FIRST,
      waiting: [a.id],
    }).plan;
    checkPlan(plan);
    expect(on(plan, a.date)).toContainEqual(a);
    expect(logFor(plan, a.id)).toBeUndefined();
  });

  it('keeps the answer that the run of today was skipped', () => {
    const [ill] = own(FIRST).filter((s) => s.date >= TODAY) as [RunSession];
    const skip = {
      sessionId: ill.id,
      date: ill.date,
      status: 'skipped',
      skipReason: 'ill',
    } as const;
    const here = logSession(FIRST, skip, ill.date);
    const done = input().done;
    const today = ill.date;
    const plan = takeOver({ ...input(), done }, today, { plan: here, waiting: [] }).plan;
    checkPlan(plan);
    const [now] = own(plan).filter((s) => s.date === today) as [RunSession];
    expect(logFor(plan, now.id)).toMatchObject({ status: 'skipped', skipReason: 'ill' });
    // Imported again the next day the run is gone, and undoing brings it back with its answer
    const next = addDays(today, 1);
    const later = takeOver({ ...input(), done }, next, { plan: here, waiting: [] }).plan;
    expect(own(later).some((s) => s.date === today)).toBe(false);
    expect(undoPlan(here, later)).toEqual(here);
    // The same when the file has a workout for that day after all
    const workouts = [...input().workouts, workout(today)];
    const ran = takeOver(input({ workouts }), today, { plan: here, waiting: [] }).plan;
    expect(on(ran, today).filter(isTakenOver)).toHaveLength(1);
    expect(undoPlan(here, ran)).toEqual(here);
  });

  it('places again what the runner planned ahead, and leaves out what is over', () => {
    const steps: ((p: Plan) => Plan)[] = [
      (p) => goAway(p, { start: '2027-01-02', end: '2027-01-03', running: 'none' }, TODAY).proposed,
      (p) => goAway(p, { start: '2027-01-06', end: '2027-01-08', running: 'none' }, TODAY).proposed,
      (p) =>
        addTuneUp(p, { date: '2027-01-10', distanceM: 5000, name: 'Local 5K' }, TODAY).proposed,
      (p) => addActivity(p, { date: '2027-01-13', type: 'hike', minutes: 180 }, TODAY).proposed,
      (p) =>
        atAltitude(p, { window: { start: '2027-01-14', days: 3 }, metres: 2000 }, TODAY).proposed,
    ];
    const here = steps.reduce((p, step) => step(p), FIRST);
    const run = own(here).find((s) => s.date > '2027-01-17') as RunSession;
    const hot = hotDay(here, { date: run.date, celsius: 32 }, TODAY).proposed;
    const plan = takeOver(input(), LATER, { plan: hot, waiting: [] }).plan;
    checkPlan(plan);
    expect(plan.adjustments).toEqual(
      expect.arrayContaining([
        { kind: 'away', trip: { start: LATER, end: '2027-01-08', running: 'none' } },
        { kind: 'activity', date: '2027-01-13', type: 'hike', minutes: 180 },
        { kind: 'altitude', window: { start: '2027-01-14', days: 3 }, metres: 2000 },
        { kind: 'heat', date: run.date, celsius: 32 },
      ]),
    );
    expect(plan.adjustments).toHaveLength(4);
    expect(on(plan, '2027-01-10')).toContainEqual(
      expect.objectContaining({ kind: 'tuneUp', name: 'Local 5K' }),
    );
  });

  it('leaves out what no longer fits', () => {
    const here = addTuneUp(FIRST, { date: '2027-01-10', distanceM: 5000 }, TODAY).proposed;
    const early = request({ race: { ...request().race, date: '2027-01-09' } });
    const plan = takeOver(input({ request: early }), TODAY, { plan: here, waiting: [] }).plan;
    checkPlan(plan);
    expect(plan.weeks.flatMap((w) => w.sessions).some((s) => s.kind === 'tuneUp')).toBe(false);
  });

  it('refuses another plan than the one taken over', () => {
    expect(() =>
      takeOver(input({ sourceId: 'plan-2' }), LATER, { plan: HERE, waiting: [] }),
    ).toThrow('is not the plan taken over before');
  });
});

describe('undoing it', () => {
  const after = again({ workouts: [...input().workouts, workout('2027-01-05')] });

  it('gives the plan from before back', () => {
    expect(undoPlan(HERE, after)).toEqual(HERE);
  });

  it('gives each workout its own run back when the file had an earlier one of its day', () => {
    const day = '2026-12-28';
    const others = input().workouts.filter((w) => w.date !== day);
    const [evening, morning] = [
      workout(day, { runId: 'evening' }),
      workout(day, { runId: 'morning' }),
    ];
    const here = takeOver(input({ workouts: [...others, evening] }), TODAY).plan;
    const both = input({ workouts: [...others, morning, evening] });
    const now = takeOver(both, TODAY, { plan: here, waiting: [] }).plan;
    checkPlan(now);
    expect(now.log?.filter((l) => l.date === day)).toHaveLength(2);
    expect(undoPlan(here, now)).toEqual(here);
  });

  it('keeps a run done since, and what came with it up to that day', () => {
    const next = own(after).find((s) => s.date > LATER) as RunSession;
    const undone = undoPlan(HERE, done(after, next));
    checkPlan(undone);
    expect(undone.log?.find((l) => l.runId === `ours-${next.date}`)).toMatchObject({
      status: 'done',
    });
    expect(on(undone, a.date)).toContainEqual(a);
  });
});

function unlessRefused<T>(change: () => T): T | undefined {
  try {
    return change();
  } catch (e) {
    if (e instanceof EngineError && e.problem) return undefined;
    throw e;
  }
}

it('keeps every run done here and undoes, over many runners', () => {
  const random = seeded(277);
  let checked = 0;
  for (let i = 0; i < 260; i++) {
    const { input: first, today, name } = randomTakeover(random);
    const days = Math.floor(random() * 15);
    const race = first.request.race.date;
    const later = addDays(today, days);
    let here: Plan;
    try {
      here = takeOver(first, today).plan;
      if (later >= race) continue;
      // Some runs of next week are run in this one
      const nextMonday = addDays(mondayOf(today), 7);
      if (random() < 0.5) {
        const s = own(here).find((x) => x.date >= nextMonday);
        if (s) here = moveSession(here, s.id, addDays(nextMonday, -1)).proposed;
      }
    } catch (e) {
      if (e instanceof EngineError && e.problem) continue;
      throw e;
    }
    const extra: RunSession[] = [];
    for (const s of own(here).filter((x) => x.date >= today && x.date <= later)) {
      if (random() < 0.4) continue;
      here = logSession(here, entryFor(s, `ours-${s.id}`), later);
      extra.push(s);
    }
    const fromFile = Array.from({ length: days }, (_, n) => addDays(today, n + 1))
      .filter(() => random() < 0.3)
      .map((date) => workout(date, { runId: `file-${date}` }));
    // The file had only the later one of two workouts of a day
    const earlier = first.workouts
      .filter((_, n) => n % 5 === 0)
      .map((w) => ({ ...w, runId: `earlier-${w.runId}` }));
    const newer: TakeoverInput = {
      ...first,
      workouts: [...earlier, ...first.workouts, ...fromFile],
      done: [...first.done, ...asDone([...earlier, ...fromFile]), ...extra.map(doneOf)],
      easeBack: random() < 0.5,
    };
    const at = `${i}: ${name}, again ${daysBetween(today, later)} days later`;
    try {
      const { plan } = takeOver(newer, later, { plan: here, waiting: [] });
      checkPlan(plan);
      const ids = new Set(plan.log?.map((l) => l.runId));
      for (const l of here.log ?? []) expect(ids.has(l.runId), at).toBe(true);
      // The weeks ahead can be made again as those of any plan
      const next = addDays(mondayOf(later), 7);
      if (next < race) {
        const change = {
          from: next,
          style: {
            volume: 'progressive',
            difficulty: 'comfortable',
          },
        } as const;
        checkPlan(unlessRefused(() => changeStyle(plan, change, later).proposed) ?? plan);
      }
      const undone = undoPlan(here, plan);
      checkPlan(undone);
      for (const { sessionId, ...entry } of here.log ?? []) {
        expect(undone.log, `${at}: ${sessionId}`).toContainEqual(expect.objectContaining(entry));
      }
      for (const s of runsOf(here).filter(isTakenOver)) {
        expect(logFor(undone, s.id)?.runId, at).toBe(logFor(here, s.id)?.runId);
      }
      checked++;
    } catch (e) {
      throw new Error(at, { cause: e });
    }
  }
  expect(checked).toBeGreaterThan(150);
}, 60_000);
