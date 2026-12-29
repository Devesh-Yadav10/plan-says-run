import { textFor } from '@plansays/text';
import { applyOperation, makeOperation } from '@plansays/training';
import { describe, expect, it } from 'vitest';
import { RUNS, TODAY, docWith, takeoverOf } from '../../test/takeover';
import { takeoverDraft } from './draft';
import type { SetupDraft } from '../setup/draft';
import { reviewTakeover } from './review';

const text = textFor('en');
const context = { unit: 'km', today: TODAY, waiting: [], text } as const;

const reviewed = (
  change: (draft: SetupDraft) => SetupDraft = (d) => d,
  takeover = takeoverOf(),
  doc = docWith(),
) => {
  if (!takeover.plan) throw new Error('No plan');
  const draft = change(takeoverDraft(takeover.plan, 'first'));
  return reviewTakeover(takeover, draft, doc, context);
};

const ok = (...args: Parameters<typeof reviewed>) => {
  const review = reviewed(...args);
  if (review.kind !== 'ok') throw new Error(JSON.stringify(review));
  return review;
};

describe('reviewTakeover', () => {
  it('shows the plan before injuries are answered', () => {
    const { plan, startsFromKm, isAgain } = ok();
    expect(plan.weeks[0]?.startDate).toBe('2026-11-23');
    expect(startsFromKm).toBeGreaterThan(25);
    expect(isAgain).toBe(false);
  });

  it('shows no plan while another answer is missing', () => {
    expect(reviewed((d) => ({ ...d, fitness: {} }))).toEqual({ kind: 'open' });
  });

  it('goes on from the distance the runner says', () => {
    const said = ok((d) => ({ ...d, takeover: { source: 'order-1', fromKm: 18 } }));
    expect(said.startsFromKm).toBeCloseTo(18, 0);
    expect(said.input.fromKm).toBe(18);
  });

  it('eases back in after a pause of a week, unless that is turned off', () => {
    const runs = RUNS.filter((r) => r.date < '2026-12-19');
    const { plan } = takeoverOf();
    const workouts = plan?.workouts.filter((w) => w.date < '2026-12-19') ?? [];
    const paused = takeoverOf({ workouts }, { runs });
    expect(ok(undefined, paused).input.easeBack).toBe(true);
    const off = ok((d) => ({ ...d, takeover: { source: 'order-1', easeBack: false } }), paused);
    expect(off.input.easeBack).toBe(false);
    expect(ok().input.easeBack).toBe(false);
  });

  it('names the step whose answer the engine refuses', () => {
    const result = { distanceM: 5000, timeS: 1500, date: '2026-10-19' };
    const day = (date: string) =>
      reviewed((d) => ({ ...d, race: { ...d.race, date }, fitness: { result } }));
    expect(day('2026-12-01')).toMatchObject({ kind: 'refused', step: 'race' });
    expect(day('2028-12-01')).toMatchObject({ kind: 'refused', step: 'race' });
    expect(
      reviewed((d) => ({ ...d, takeover: { source: 'order-1', fromKm: 5000 } })),
    ).toMatchObject({ kind: 'refused', step: 'distance' });
    expect(reviewed((d) => ({ ...d, week: { ...d.week, runsPerWeek: 1 } }))).toMatchObject({
      kind: 'refused',
      step: 'week',
    });
  });

  it('says when it updates the plan here', () => {
    const { input } = ok();
    const op = makeOperation(
      { op: 'takeOver', args: { input, id: 'a', entryId: 'b', unit: 'km' } },
      { today: TODAY, at: `${TODAY}T10:00:00.000Z` },
      [],
    );
    expect(ok(undefined, takeoverOf(), applyOperation(docWith(), op).doc).isAgain).toBe(true);
  });
});
