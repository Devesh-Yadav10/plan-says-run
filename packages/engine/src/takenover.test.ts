import { activitySuggestion } from './activitycard.js';
import { easeOff, goAway } from './adjust.js';
import { checkPlan, planWarnings } from './checks.js';
import { atAltitude, hotDay } from './conditions.js';
import { addDays } from './dates.js';
import { EngineError, PlanInvariantError } from './errors.js';
import { benchmarkRequest } from './fixtures/requests.js';
import { takenPlan, UNTIL, workout } from './fixtures/taken.js';
import { generatePlan, withSessions } from './generate.js';
import { linkableSessions, linkRun, matchRuns, unlinkLog } from './linkrun.js';
import { countsForPaceCheck, doneDays, logSession, unlinkRun } from './log.js';
import { daysOff, missedSuggestion } from './missed.js';
import { moveDays, moveSession } from './operations.js';
import { easeSession, shortenLimits, shortenSession } from './shorten.js';
import { skipSuggestion } from './skip.js';
import { isTakenOver, takenRun } from './takenover.js';
import type { Plan, RunSession, RunSteps, Session, TakenKind, Week } from './types.js';

const plan = takenPlan();
const today = addDays(UNTIL, 1);
const sessions = (p: Plan): Session[] => p.weeks.flatMap((w) => w.sessions);
const takenOn = (p: Plan, date: string): RunSession =>
  sessions(p).find((s) => s.date === date && isTakenOver(s)) as RunSession;
const long = takenOn(plan, UNTIL);
const withWeek = (p: Plan, index: number, change: (w: Week) => Week): Plan => ({
  ...p,
  weeks: p.weeks.map((w) => (w.index === index ? change(w) : w)),
});
const withRun = (p: Plan, week: number, s: Session): Plan =>
  withWeek(p, week, (w) => withSessions(w, [...w.sessions, s]));
const swapped = (p: Plan, id: string, change: (s: RunSession) => Session): Plan => ({
  ...p,
  weeks: p.weeks.map((w) =>
    w.sessions.some((s) => s.id === id)
      ? withSessions(
          w,
          w.sessions.map((s) => (s.id === id ? change(s as RunSession) : s)),
        )
      : w,
  ),
});
const without = (p: Plan, field: keyof Plan): Plan =>
  Object.fromEntries(Object.entries(p).filter(([k]) => k !== field)) as unknown as Plan;
const rule = (p: Plan): string => {
  try {
    checkPlan(p);
  } catch (e) {
    if (e instanceof PlanInvariantError) return e.rule;
    throw e;
  }
  return 'passes';
};
const problem = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof EngineError) return e.problem?.code ?? 'general';
    throw e;
  }
  return 'passes';
};

describe('a session made from a workout of another plan', () => {
  const steps: RunSteps = {
    warmup: { kind: 'run', goal: { type: 'distance', metres: 2000 }, target: { effort: 2 } },
    blocks: [
      {
        repeat: 5,
        steps: [
          { kind: 'run', goal: { type: 'distance', metres: 1000 }, target: { effort: 5 } },
          { kind: 'walk', goal: { type: 'time', seconds: 90 }, target: { effort: 1 } },
        ],
      },
    ],
  };

  it('keeps its own steps and what was run', () => {
    const run = takenRun(
      workout('2026-12-24', { kind: 'intervals', steps, distanceM: 9100, movingS: 2900 }),
      1,
    );
    expect(run).toMatchObject({
      id: '2026-12-24-run-1',
      nameId: 'taken-intervals',
      quality: true,
      effort: 5,
      takenOver: true,
      why: [{ code: 'TAKEN_OVER' }],
      estimatedDistanceM: 9100,
      estimatedDurationS: 2900,
      warmup: steps.warmup,
      blocks: steps.blocks,
    });
    expect(run).not.toHaveProperty('cooldown');
  });

  it('is one step over the distance when the workout has no steps', () => {
    expect(takenRun(workout('2026-12-24'), 1).blocks).toEqual([
      {
        repeat: 1,
        steps: [{ kind: 'run', goal: { type: 'distance', metres: 8000 }, target: { effort: 2 } }],
      },
    ]);
  });

  it('is one step over the time when no distance was recorded', () => {
    const run = takenRun(workout('2026-12-24', { distanceM: 0 }), 1);
    expect(run.blocks[0]?.steps[0]?.goal).toEqual({ type: 'time', seconds: 2880 });
    expect(run).not.toHaveProperty('estimatedDistanceM');
  });

  it.each<[TakenKind, string, string]>([
    ['easy', 'easy', 'easy'],
    ['long', 'long-easy', 'long-easy'],
    ['tempo', 'tempo-continuous', 'taken-tempo'],
    ['intervals', 'intervals-800', 'taken-intervals'],
    ['sharpener', 'sharpener', 'sharpener'],
    ['race', 'tempo-continuous', 'taken-race'],
    ['other', 'easy', 'taken-run'],
  ])('maps %s to the template %s named %s', (kind, templateId, nameId) => {
    expect(takenRun(workout('2026-12-24', { kind }), 1)).toMatchObject({ templateId, nameId });
  });

  it('is a 5K time trial only when the hard part is 5 km', () => {
    const trial = (metres: number): RunSteps => ({
      blocks: [
        {
          repeat: 1,
          steps: [{ kind: 'run', goal: { type: 'distance', metres }, target: { effort: 5 } }],
        },
      ],
    });
    const named = (over: Parameters<typeof workout>[1]) =>
      takenRun(workout('2026-12-24', { kind: 'timeTrial', ...over }), 1).nameId;
    expect(named({ steps: trial(5000) })).toBe('time-trial-5k');
    expect(named({ steps: trial(3000) })).toBe('taken-race');
    expect(named({ distanceM: 5060 })).toBe('time-trial-5k');
    expect(named({ distanceM: 10_000 })).toBe('taken-race');
  });
});

it.each([
  { distanceM: 0.4, movingS: 300 },
  { distanceM: 100, movingS: 0.4 },
])('holds a workout as short as %o', (short) => {
  const run = takenRun(workout(UNTIL, short), 1);
  expect(run.estimatedDurationS).toBeGreaterThan(0);
  expect(run.estimatedDistanceM).not.toBe(0);
});

describe('a plan that holds taken-over sessions', () => {
  it('passes every check', () => {
    expect(rule(plan)).toBe('passes');
    expect(planWarnings(plan)).toEqual([]);
  });

  it('keeps a plan without a takeover free of the marks', () => {
    const own = generatePlan(benchmarkRequest());
    expect(own).not.toHaveProperty('takeover');
    expect(sessions(own).some(isTakenOver)).toBe(false);
  });

  it.each<[string, Plan]>([
    ['taken-over sessions without a takeover', without(plan, 'takeover')],
    [
      'a taken-over session after the last day of the plan before',
      { ...plan, takeover: { ...(plan.takeover as object), until: '2026-12-27' } as never },
    ],
    ...(['2099-01-01', '2027-01-04', '2026-12-26'] as const).map((until): [string, Plan] => [
      `a last day away from the week it goes on in, ${until}`,
      { ...plan, takeover: { ...plan.takeover, until } as never },
    ]),
    [
      'a step without a length',
      swapped(plan, long.id, (s) => ({
        ...s,
        blocks: [
          {
            repeat: 1,
            steps: [{ kind: 'run', goal: { type: 'distance', metres: -5 }, target: { effort: 2 } }],
          },
        ],
      })),
    ],
    [
      'a source without an end',
      { ...plan, takeover: { ...plan.takeover, source: 'x'.repeat(501) } as never },
    ],
    ['a reason of ours', swapped(plan, long.id, (s) => ({ ...s, why: [{ code: 'RACE_DAY' }] }))],
    ['a move', swapped(plan, long.id, (s) => ({ ...s, movedFrom: '2026-12-29' }))],
    ['no steps', swapped(plan, long.id, (s) => ({ ...s, blocks: [] }))],
    ['no length', swapped(plan, long.id, (s) => ({ ...s, estimatedDurationS: 0 }))],
    ['a mark that is not true', swapped(plan, long.id, (s) => ({ ...s, takenOver: 1 as never }))],
    ['an empty source', { ...plan, takeover: { ...plan.takeover, source: '' } as never }],
    [
      'a resume week outside the plan',
      {
        ...plan,
        takeover: { ...plan.takeover, resume: { ...plan.takeover?.resume, week: 10 } } as never,
      },
    ],
    [
      'a volume that is no number',
      {
        ...plan,
        takeover: { ...plan.takeover, resume: { ...plan.takeover?.resume, volumeS: NaN } } as never,
      },
    ],
    [
      'a name of its own on a run of ours',
      swapped(plan, '2026-12-29-run-1', (s) => ({ ...s, nameId: 'taken-run' })),
    ],
    [
      'a marked week after the takeover',
      withWeek(plan, 7, (w) => ({ ...w, adjustment: 'takenOver' })),
    ],
  ])('refuses %s', (_, broken) => {
    expect(rule(broken)).toBe('takeover');
  });

  it('holds two workouts on one day, more runs than planned, and any day, length or spacing', () => {
    const extra = (date: string, slot: number, over = {}) =>
      takenRun(workout(date, { runId: `x-${date}-${slot}`, ...over }), slot);
    const busy = [
      extra('2026-12-23', 1, { kind: 'race', distanceM: 40_000, movingS: 20_000 }),
      extra('2026-12-24', 2, { kind: 'intervals' }),
      extra('2026-12-25', 1, { kind: 'tempo' }),
      extra('2026-12-27', 1, { kind: 'long' }),
    ].reduce((p, s) => withRun(p, 5, s), plan);
    expect(rule(busy)).toBe('passes');
    expect(planWarnings(busy)).toEqual([]);
  });

  it('keeps our own hard days apart from taken-over ones', () => {
    const quality = sessions(generatePlan(benchmarkRequest())).find(
      (s): s is RunSession => s.kind === 'run' && s.quality,
    ) as RunSession;
    const beside = { ...quality, id: '2026-12-29-run-1', date: '2026-12-29' };
    expect(rule(swapped(plan, '2026-12-29-run-1', () => beside))).toBe('qualityAdjacent');
  });

  it('accepts a session whose run was deleted', () => {
    const unlogged = { ...plan, log: (plan.log ?? []).filter((l) => l.sessionId !== long.id) };
    expect(rule(unlogged)).toBe('passes');
    expect(doneDays(unlogged).has(UNTIL)).toBe(true);
  });

  it('takes no log other than the run that was done', () => {
    const entry = {
      sessionId: long.id,
      date: UNTIL,
      status: 'skipped',
      skipReason: 'ill',
    } as const;
    expect(problem(() => logSession(plan, entry, today))).toBe('taken-over');
    const done = { sessionId: long.id, date: UNTIL, status: 'done', effort: 6 } as const;
    expect(logSession(plan, done, today).log?.at(-1)).toMatchObject({ effort: 6 });
  });
});

describe('what the app offers beside taken-over sessions', () => {
  it('never counts them for the pace check, also with paces of the plan before', () => {
    const paced = takenRun(
      workout('2026-12-24', {
        kind: 'intervals',
        steps: {
          blocks: [
            {
              repeat: 5,
              steps: [
                {
                  kind: 'run',
                  goal: { type: 'distance', metres: 1000 },
                  target: { effort: 4, pace: { fast: 280, slow: 300 } },
                },
              ],
            },
          ],
          cooldown: { kind: 'run', goal: { type: 'time', seconds: 600 }, target: { effort: 2 } },
        },
      }),
      1,
    );
    expect(paced.cooldown?.goal).toEqual({ type: 'time', seconds: 600 });
    expect(countsForPaceCheck(paced)).toBe(false);
    expect(countsForPaceCheck({ ...paced, takenOver: undefined } as never)).toBe(true);
    expect(
      sessions(plan)
        .filter(isTakenOver)
        .some((s) => countsForPaceCheck(s as RunSession)),
    ).toBe(false);
  });

  it('never counts days before the takeover as missed', () => {
    const none = { ...plan, log: [] };
    expect(missedSuggestion(none, today)).toBeUndefined();
  });

  it('counts days off from the last run that was done', () => {
    expect(daysOff(plan, '2027-01-02')).toBe(4);
  });

  it('counts days off from the takeover when it brought no workout', () => {
    const empty: Plan = {
      ...plan,
      log: [],
      weeks: plan.weeks.map((w) =>
        withSessions(
          w,
          w.sessions.filter((s) => !isTakenOver(s)),
        ),
      ),
    };
    expect(daysOff(empty, '2027-01-02')).toBe(4);
  });

  it('offers nothing about one that is still today', () => {
    const swim = {
      id: 'a',
      date: UNTIL,
      type: 'cycling',
      durationS: 14_400,
      source: 'x',
    } as never;
    const card = activitySuggestion(plan, [swim], {}, UNTIL);
    expect(card?.sessionId).not.toBe(long.id);
    expect(skipSuggestion(plan, UNTIL)).toBeUndefined();
  });
});

describe('what can be done with a taken-over session', () => {
  const day = UNTIL;

  it.each<[string, () => unknown]>([
    ['moving it', () => moveSession(plan, long.id, '2026-12-30')],
    ['shortening it', () => shortenSession(plan, long.id, { seconds: 1800 }, day)],
    ['easing it', () => easeSession(plan, long.id, day)],
    ['a hot day on its day', () => hotDay(plan, { date: day, celsius: 30 }, day)],
    ['opening it again', () => unlinkLog(plan, `run-${UNTIL}`)],
  ])('refuses %s', (_, act) => {
    expect(problem(act)).toBe('taken-over');
  });

  it('offers no days and no lengths for it', () => {
    expect(moveDays(plan, long.id)).toEqual([]);
    expect(shortenLimits(plan, long.id, day)).toBeUndefined();
  });

  it('stays on its day when another session wants it, also without its run', () => {
    const unlogged = { ...plan, log: (plan.log ?? []).filter((l) => l.sessionId !== long.id) };
    expect(problem(() => moveSession(unlogged, '2026-12-29-run-1', UNTIL))).toBe('move-on-logged');
  });

  it.each<[string, (p: Plan) => Plan]>([
    ['easing off', (p) => easeOff(p, { start: UNTIL, days: 7 }, UNTIL).proposed],
    [
      'a trip',
      (p) => goAway(p, { start: UNTIL, end: '2027-01-03', running: 'none' }, UNTIL).proposed,
    ],
    [
      'altitude',
      (p) => atAltitude(p, { window: { start: UNTIL, days: 7 }, metres: 2500 }, UNTIL).proposed,
    ],
  ])('leaves it as it was run through %s, with or without its run', (_, change) => {
    const unlogged = { ...plan, log: (plan.log ?? []).filter((l) => l.sessionId !== long.id) };
    for (const p of [plan, unlogged]) {
      const after = change(p);
      expect(takenOn(after, UNTIL)).toEqual(long);
      expect(after.weeks.find((w) => w.index === 6)?.adjustment).toBe('takenOver');
    }
  });

  it('takes a run again on its own day only', () => {
    const deleted = unlinkRun(plan, `run-${UNTIL}`);
    const run = { id: 'new', date: '2026-12-29', location: 'outdoor' } as const;
    expect(linkableSessions(deleted, '2026-12-29', []).map((s) => s.id)).not.toContain(long.id);
    expect(linkableSessions(deleted, UNTIL, []).map((s) => s.id)).toContain(long.id);
    expect(problem(() => linkRun(deleted, long.id, run, today))).toBe('link-other-week');
    const linked = linkRun(deleted, long.id, { ...run, date: UNTIL }, today);
    expect(takenOn(linked.plan, UNTIL)).toEqual(long);
  });

  it('takes a copy of its run from another source', () => {
    const unlogged = { ...plan, log: (plan.log ?? []).filter((l) => l.sessionId !== long.id) };
    const copy = {
      id: 'copy',
      date: UNTIL,
      distanceM: long.estimatedDistanceM as number,
      movingS: long.estimatedDurationS,
    };
    expect(matchRuns(unlogged, [copy], []).get('copy')).toBe(long.id);
  });
});
