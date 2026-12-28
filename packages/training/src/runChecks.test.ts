import { generatePlan, leastToMatch, logSession } from '@plansays/engine';
import type { IsoDate, Plan, RunSession } from '@plansays/engine';
import { fixturePlans } from './plans.test-helpers.js';
import { newChainState } from './plan.js';
import { checkDays, heldRuns } from './runChecks.js';

const plan = fixturePlans.benchmark;
const runsOf = (of: Plan): RunSession[] =>
  of.weeks.flatMap((w) => w.sessions).filter((s): s is RunSession => s.kind === 'run');
const on = (of: Plan, date: IsoDate): RunSession => {
  const session = runsOf(of).find((s) => s.date === date);
  if (session === undefined) throw new Error(`No run on ${date}`);
  return session;
};
const dates = (days: readonly { date: IsoDate }[]): IsoDate[] => days.map((d) => d.date);

// From 2026-12-10: a tempo, hill repeats without paces, a time trial, easy runs, a long run with
// paces and, 14 days on, reps
const TODAY = '2026-12-10';
const TEMPO = '2026-12-10';
const LONG = '2026-12-21';
const REPS = '2026-12-24';

describe('checkDays', () => {
  const chain = newChainState(plan, 'p1');

  it('gives the open runs with paces of today and the 14 days after, with their least run', () => {
    expect(checkDays(chain, TODAY, [])).toEqual(
      [TEMPO, LONG, REPS].map((date) => ({ date, least: leastToMatch(on(plan, date)) })),
    );
  });

  it('leaves out the days before today and from 15 days on', () => {
    expect(dates(checkDays(chain, '2026-12-11', []))).toEqual([LONG, REPS]);
    expect(dates(checkDays(chain, '2026-12-09', []))).toEqual([TEMPO, LONG]);
  });

  it('leaves out done, skipped and waiting sessions', () => {
    const done = logSession(
      plan,
      { sessionId: on(plan, TEMPO).id, date: TEMPO, status: 'done', effort: 6 },
      REPS,
    );
    const skipped = logSession(
      done,
      { sessionId: on(plan, LONG).id, date: LONG, status: 'skipped', skipReason: 'ill' },
      REPS,
    );
    const logged = newChainState(skipped, 'p1');
    expect(dates(checkDays(logged, TODAY, []))).toEqual([REPS]);
    expect(checkDays(logged, TODAY, [on(plan, REPS).id])).toEqual([]);
  });

  it('gives two entries for two sessions of one day, by day', () => {
    const together: Plan = {
      ...plan,
      weeks: plan.weeks.map((w) => ({
        ...w,
        sessions: w.sessions.map((s) => (s.date === REPS ? { ...s, date: TEMPO } : s)),
      })),
    };
    expect(dates(checkDays(newChainState(together, 'p1'), TODAY, []))).toEqual([
      TEMPO,
      TEMPO,
      LONG,
    ]);
  });

  it('goes to the follower after the chain end of the current plan', () => {
    // The benchmark's sessions in an open-ended base, which gives way to whatever follows it
    const base: Plan = { ...plan, request: fixturePlans.baseOpenEnded.request };
    const follower = generatePlan({
      ...fixturePlans.half205Hilly.request,
      startDate: '2027-01-11',
    });
    const chain = {
      ...newChainState(base, 'p1'),
      next: { plan: follower, lined: true, id: 'p2' },
    };
    // The base's intervals of 01-14 and sharpener of 01-19 give way
    expect(dates(checkDays(chain, '2027-01-04', []))).toEqual([
      '2027-01-04',
      '2027-01-07',
      '2027-01-09',
      '2027-01-14',
    ]);
    expect(checkDays(chain, '2027-01-04', []).at(-1)?.least).toEqual(
      leastToMatch(on(follower, '2027-01-14')),
    );
  });
});

describe('heldRuns', () => {
  const run = (date: IsoDate, end = `${date}T08:00:00Z`) => ({
    date,
    start: `${date}T07:00:00Z`,
    end,
  });

  it('gives the times of the runs from yesterday on, whatever they came with', () => {
    const late = { ...run('2026-12-11'), start: '2026-12-11T08:00:00+01:00' };
    const runs = [run('2026-12-09'), run('2026-12-10'), late, run('2026-12-12')];
    expect(heldRuns(runs, '2026-12-11')).toEqual([
      { start: '2026-12-10T07:00:00.000Z', end: '2026-12-10T08:00:00.000Z' },
      { start: '2026-12-11T07:00:00.000Z', end: '2026-12-11T08:00:00.000Z' },
      { start: '2026-12-12T07:00:00.000Z', end: '2026-12-12T08:00:00.000Z' },
    ]);
  });

  it('leaves out a run without usable times, or one from far ahead', () => {
    expect(heldRuns([run('2026-12-11', 'soon'), run('3000-01-01')], '2026-12-11')).toEqual([]);
  });
});
