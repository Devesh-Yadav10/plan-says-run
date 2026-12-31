import { changeStrength, strengthOn } from '@plansays/engine';
import type { StrengthPrefs } from '@plansays/engine';
import { fixturePlans } from '../../test/plans';
import { sessionWorkout, workoutsFrom } from './workouts';

const { benchmark } = fixturePlans;
const TODAY = '2026-12-11';
const APP = { app: 'openGym', experience: 'some' } as const;
const change = (plan: typeof benchmark, from: string, strength: Partial<StrengthPrefs>) =>
  changeStrength(plan, { from, strength: { ...strengthOn(plan, from), ...strength } }, TODAY)
    .proposed;

describe('the workouts with a change of strength ahead', () => {
  const later = change(benchmark, '2026-12-28', { minutes: 20 });

  it('are for the sessions from the Monday of the change', () => {
    expect(workoutsFrom(benchmark, undefined, 'some', TODAY)).toBeUndefined();
    expect(workoutsFrom(later, undefined, 'some', TODAY)).toBe('2026-12-28');
    expect(workoutsFrom(later, undefined, 'some', '2026-12-28')).toBeUndefined();
  });

  it('are for the Monday that made them, whatever changes after it', () => {
    const days = change(later, '2027-01-04', { legDay: 'separate' });
    expect(workoutsFrom(days, undefined, 'some', TODAY)).toBe('2026-12-28');
  });

  it('replace those of the sessions before it', () => {
    const sessions = later.weeks.flatMap((w) => w.sessions).filter((s) => s.kind === 'strength');
    const replaced = (from: string, to: string) =>
      sessions
        .filter((s) => s.date >= from && s.date < to)
        .map((s) => sessionWorkout(later, s, APP, TODAY)?.isReplaced);
    expect(replaced(TODAY, '2026-12-28')).toContain(true);
    expect(new Set(replaced('2026-12-28', '2028-01-01'))).toEqual(new Set([false]));
  });
});
