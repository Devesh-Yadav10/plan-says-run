import { generatePlan, recommendStyle } from '@plansays/engine';
import type { PlanRequest } from '@plansays/engine';
import { describe, expect, it } from 'vitest';
import { fixturePlans } from '../../test/plans';
import { TODAY, planOf, planWithout, runOn } from '../../test/takeover';
import { missingAnswers, prefilledDraft, takeoverDraft, takeoverRequest } from './draft';

const answered = (over: Parameters<typeof planOf>[0] = {}) => {
  const draft = takeoverDraft(planOf(over), 'first');
  return { ...draft, you: { ...draft.you, injuryHistory: false } };
};

describe('takeoverDraft', () => {
  it('fills in what the file says', () => {
    expect(takeoverDraft(planOf(), 'new')).toEqual({
      v: 1,
      mode: 'new',
      kind: 'race',
      takeover: { source: 'order-1' },
      race: { date: '2027-01-24', distance: '10k', name: 'Harbour Loop', elevation: 'flat' },
      you: { level: 3 },
      week: {
        runsPerWeek: 4,
        availableDays: ['mon', 'tue', 'thu', 'sat'],
        longRunDay: 'sat',
      },
      fitness: {
        result: { distanceM: 5000, timeS: 1500, date: '2026-12-19' },
        weeklyVolumeKm: 22,
        longestRunKm: 9,
      },
      strength: { mode: 'off' },
    });
  });

  it('takes the paces from the newest result, not from an older one over the race distance', () => {
    const { profile } = generatePlan({
      ...takeoverRequest(answered(), planOf(), 'km'),
      startDate: TODAY,
      race: { date: '2027-03-06', distance: '10k', elevation: 'flat' },
    } as PlanRequest);
    const fromOlder = generatePlan({
      ...takeoverRequest(answered(), planOf(), 'km'),
      startDate: TODAY,
      race: { date: '2027-03-06', distance: '10k', elevation: 'flat' },
      fitness: { results: [{ distanceM: 10_000, timeS: 3000, date: '2026-10-04' }] },
    } as PlanRequest);
    expect(takeoverRequest(answered(), planOf(), 'km').fitness.results).toEqual([
      { distanceM: 5000, timeS: 1500, date: '2026-12-19' },
    ]);
    expect(profile.vdot).not.toBe(fromOlder.profile.vdot);
  });

  it('fills the strength choices the file lacks with the usual ones', () => {
    const strength = {
      enabled: true,
      sessionsPerWeek: 2,
      availableDays: ['mon', 'thu'],
      equipment: 'dumbbells',
    } as const;
    expect(takeoverDraft(planOf({ strength }), 'first').strength).toEqual({
      mode: 'checklist',
      ...strength,
      legDay: 'withHardRuns',
      focus: 'running',
      minutes: 30,
    });
  });

  it('takes openGym and the experience when the runner uses it here', () => {
    const app = { app: 'openGym', experience: 'new' } as const;
    const strength = { enabled: true, sessionsPerWeek: 2, availableDays: ['mon', 'thu'] } as const;
    const plan = planOf({ strength });
    const openGym = { mode: 'openGym', experience: 'new' };
    expect(takeoverDraft(plan, 'new', undefined, false, app).strength).toMatchObject(openGym);
    const here = fixturePlans.benchmark.request;
    expect(takeoverDraft(plan, 'new', here, true, app).strength).toMatchObject(openGym);
    expect(prefilledDraft(plan, [], 'new', TODAY, app).strength).toMatchObject(openGym);
    expect(takeoverDraft(planOf(), 'new', undefined, false, app).strength).toEqual({ mode: 'off' });
  });

  it('recommends a style beside a plan here that is not for a race', () => {
    const { request } = fixturePlans.baseOpenEnded;
    expect(takeoverDraft(planOf(), 'new', request).style).toBeUndefined();
  });

  it('takes injuries, age and style from a plan here, as the file has none', () => {
    const here = fixturePlans.benchmark.request;
    const runner = { ...here.runner, injuryHistory: true, injuryNotes: 'Calf', age: 36 };
    const draft = takeoverDraft(planOf(), 'new', { ...here, runner });
    expect(draft.you).toEqual({ level: 3, injuryHistory: true, injuryNotes: 'Calf', age: 36 });
    expect(draft.style).toEqual(here.style);
  });

  it('keeps the answers of the plan here when it took over the same plan before', () => {
    const here = fixturePlans.benchmark.request as Extract<PlanRequest, { kind: 'race' }>;
    const older = { distanceM: 5000, timeS: 1600, date: '2026-11-01' };
    const again = (results: PlanRequest['fitness']['results']) =>
      takeoverDraft(planOf(), 'new', { ...here, fitness: { ...here.fitness, results } }, true);
    const draft = again([older]);
    expect(draft.race).toMatchObject({ date: here.race.date, distance: here.race.distance });
    expect(draft.week).toMatchObject({ availableDays: here.runner.availableDays });
    // The file has a newer result
    expect(draft.fitness?.result).toEqual({ distanceM: 5000, timeS: 1500, date: '2026-12-19' });
    const newer = { distanceM: 5000, timeS: 1480, date: '2026-12-26' };
    expect(again([newer]).fitness?.result).toEqual(newer);
  });
});

describe('missingAnswers', () => {
  it('asks only for injuries when the file has the rest', () => {
    expect(missingAnswers(takeoverDraft(planOf(), 'first'))).toEqual(['you']);
    expect(missingAnswers(answered())).toEqual([]);
  });

  it('asks for what the file lacks', () => {
    const bare = planOf({
      race: { date: '2027-01-24', distance: '10k' },
      results: [],
    });
    const rest = planWithout(
      ['level', 'runsPerWeek', 'availableDays', 'longRunDay', 'weeklyVolumeKm'],
      bare,
    );
    expect(missingAnswers(takeoverDraft(rest, 'first'))).toEqual([
      'race',
      'you',
      'week',
      'fitness',
    ]);
  });

  it('does not ask for the weekly distance, which the runs say', () => {
    const rest = planWithout(['weeklyVolumeKm', 'longestRunKm']);
    const draft = takeoverDraft(rest, 'first');
    expect(missingAnswers({ ...draft, you: { level: 3, injuryHistory: false } })).toEqual([]);
  });
});

describe('takeoverRequest', () => {
  it('starts on the Monday of the plan before, in the unit, with the recommended style', () => {
    const request = takeoverRequest(answered(), planOf(), 'mi');
    expect(request.startDate).toBe('2026-11-23');
    expect(request.unit).toBe('mi');
    expect(request.style).toEqual(recommendStyle(request).style);
  });
});

describe('prefilledDraft', () => {
  const runs = ['2026-12-05', '2026-12-08', '2026-12-15', '2026-12-26'].map((d, i) =>
    runOn(d, { distanceM: 6000 + i * 1000 }),
  );

  it('sets up a new plan after one that is over, from what was run in the last 4 weeks', () => {
    const draft = prefilledDraft(planOf({ status: 'over' }), runs, 'first', TODAY);
    expect(draft.kind).toBeUndefined();
    expect(draft.race).toBeUndefined();
    expect(draft.takeover).toBeUndefined();
    expect(draft.week?.runsPerWeek).toBe(4);
    // 30 km in 4 weeks
    expect(draft.fitness).toMatchObject({ weeklyVolumeKm: 7.5, longestRunKm: 9 });
  });

  it('keeps race and start of a plan that has not begun', () => {
    const ahead = planOf({ status: 'ahead', start: '2027-01-06' });
    const draft = prefilledDraft(ahead, [], 'new', TODAY);
    expect(draft).toMatchObject({
      mode: 'new',
      kind: 'race',
      startDate: '2027-01-06',
      race: { distance: '10k' },
      fitness: { weeklyVolumeKm: 22, longestRunKm: 9 },
    });
  });

  it('has nothing to fill in without a plan in the file', () => {
    expect(prefilledDraft(undefined, [], 'first', TODAY)).toEqual({ v: 1, mode: 'first' });
  });
});
