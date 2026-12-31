import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  InvalidRequestError,
  changeStrength,
  generatePlan,
  sameStrength,
  strengthOn,
} from '@plansays/engine';
import type { IsoDate, Plan, PlanRequest, StrengthPrefs } from '@plansays/engine';
import type { StrengthApp } from '@plansays/training';
import { vi } from 'vitest';
import { fixturePlans } from '../test/plans';
import { proposing } from '../test/propose';
import { StrengthSettings } from './StrengthSettings';

vi.mock('@plansays/engine', async (importOriginal) => {
  const engine = await importOriginal<typeof import('@plansays/engine')>();
  return { ...engine, changeStrength: vi.fn(engine.changeStrength) };
});

const TODAY = '2026-12-11';
const NEXT = '2026-12-14';
const LAST_WEEK = '2027-01-19';
const APP: StrengthApp = { app: 'openGym', experience: 'some' };
const { benchmark } = fixturePlans;
const planWith = (strength: Partial<StrengthPrefs>): Plan =>
  generatePlan({
    ...benchmark.request,
    strength: { ...benchmark.request.strength, ...strength },
  } as PlanRequest);
const changed = (plan: Plan, from: IsoDate, strength: Partial<StrengthPrefs>): Plan =>
  changeStrength(plan, { from, strength: { ...strengthOn(plan, from), ...strength } }, TODAY)
    .proposed;

const show = (plan: Plan = benchmark, strengthApp?: StrengthApp, today = TODAY) => {
  const onApp = vi.fn();
  const shown = { plan, strengthApp };
  const { propose, proposed } = proposing(() => shown.plan, today);
  const page = () => (
    <StrengthSettings
      plan={shown.plan}
      date={today}
      today={today}
      pendingIds={[]}
      strengthApp={shown.strengthApp}
      propose={propose}
      onApp={onApp}
    />
  );
  const { rerender } = render(page());
  const sync = (news: Partial<typeof shown>) => {
    Object.assign(shown, news);
    rerender(page());
  };
  return { proposed, onApp, sync };
};

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const press = (name: string | RegExp) => fireEvent.click(button(name));
const group = (name: string) => within(screen.getByRole('group', { name }));
const picked = (name: string) =>
  group(name)
    .getAllByRole('button')
    .filter((b) => b.getAttribute('aria-pressed') === 'true')
    .map((b) => (b.querySelector('.choice-label') ?? b).textContent?.replaceAll('\u00a0', ' '));
const starting = () => screen.queryByLabelText<HTMLSelectElement>('Starting');
const newChoices = (proposed: ReturnType<typeof show>['proposed'], from: IsoDate = NEXT) => {
  const plan = proposed.mock.calls[0]?.[0].proposed;
  if (!plan) throw new Error('nothing was proposed');
  return strengthOn(plan, from);
};

afterEach(() => {
  cleanup();
  vi.mocked(changeStrength).mockClear();
});

describe('the settings for strength', () => {
  it('start from the choices of the plan, with nothing to save', () => {
    show(planWith({ minutes: 45 }), APP);
    screen.getByRole('heading', { level: 1, name: 'Strength settings' });
    expect(picked('Strength')).toEqual(['openGym']);
    expect(picked('How used are you to strength training?')).toEqual(["I've done some"]);
    expect(picked('Session length')).toEqual(['45 min']);
    expect(button('Save').disabled).toBe(true);
    expect(starting()).toBeNull();
  });

  it('show those of a plan with the checklist, and of one without strength', () => {
    show();
    expect(picked('Strength')).toEqual(['Checklist']);
    expect(screen.queryByRole('group', { name: /^How used/ })).toBeNull();
    cleanup();
    show(planWith({ enabled: false }), APP);
    expect(picked('Strength')).toEqual(['Off']);
    expect(screen.queryByRole('group', { name: 'Session length' })).toBeNull();
    expect(button('Save').disabled).toBe(true);
  });

  it('save how the runner does strength at once, without a preview', () => {
    const { proposed, onApp } = show(benchmark, APP);
    press(/^I lift regularly/);
    expect(starting()).toBeNull();
    press('Save');
    expect(proposed).not.toHaveBeenCalled();
    expect(onApp).toHaveBeenCalledOnce();
    expect(onApp.mock.calls[0]?.[0]).toMatchObject({ mode: 'openGym', experience: 'regular' });
  });

  it('go from openGym to the checklist and back', () => {
    const { onApp } = show(benchmark, APP);
    press(/^Checklist/);
    press('Save');
    expect(onApp.mock.calls[0]?.[0]).toMatchObject({ mode: 'checklist' });
    press(/^openGym/);
    expect(button('Save').disabled).toBe(true);
  });

  it('preview a change of the plan from the next Monday, and apply both kinds with it', () => {
    const { proposed, onApp } = show(planWith({ minutes: 45 }), APP);
    press(/^75/);
    press(/^I lift regularly/);
    expect(starting()?.value).toBe(NEXT);
    press('Preview change');
    expect(proposed).toHaveBeenCalledOnce();
    expect(newChoices(proposed).minutes).toBe(75);
    expect(onApp).not.toHaveBeenCalled();
    const [proposal, , afterApply] = proposed.mock.calls[0] ?? [];
    if (!proposal) throw new Error('nothing was proposed');
    afterApply?.(proposal.proposed);
    expect(onApp).toHaveBeenCalledOnce();
    expect(onApp.mock.calls[0]?.[0]).toMatchObject({ experience: 'regular' });
  });

  it('keep what was changed when another Monday has the same choices', () => {
    const { proposed } = show(planWith({ minutes: 45 }));
    press(/^75/);
    fireEvent.change(starting() as HTMLSelectElement, { target: { value: '2026-12-28' } });
    expect(picked('Session length')).toEqual(['75 min']);
    press('Preview change');
    expect(newChoices(proposed, '2026-12-28').minutes).toBe(75);
    expect(newChoices(proposed).minutes).toBe(45);
  });

  it('fill in the choices of another Monday where they differ', () => {
    const plan = changed(planWith({ minutes: 45 }), '2026-12-28', { minutes: 20 });
    show(plan, APP);
    press(/^75/);
    press(/^I lift regularly/);
    fireEvent.change(starting() as HTMLSelectElement, { target: { value: '2026-12-28' } });
    expect(picked('Session length')).toEqual(['20 min']);
    expect(picked('How used are you to strength training?')).toEqual(['I lift regularly']);
    expect(starting()?.value).toBe('2026-12-28');
    press('Save');
  });

  it('take strength out with Off, and bring the last choices back', () => {
    const plan = planWith({ minutes: 60, focus: 'overall' });
    const { proposed, onApp } = show(plan, APP);
    press(/^Off/);
    press('Preview change');
    const off = proposed.mock.calls[0]?.[0].proposed as Plan;
    expect(strengthOn(off, NEXT).enabled).toBe(false);
    proposed.mock.calls[0]?.[2]?.(off);
    expect(onApp).not.toHaveBeenCalled();
    cleanup();

    const again = show(off, APP);
    press(/^openGym/);
    expect(picked('Session length')).toEqual(['60 min']);
    press('Preview change');
    expect(sameStrength(newChoices(again.proposed), plan.request.strength)).toBe(true);
  });

  it('ask for the days and the equipment on a plan that never had strength', () => {
    const plan = planWith({ enabled: false, sessionsPerWeek: 0, availableDays: [] });
    const { proposed } = show(plan);
    press(/^Checklist/);
    expect(picked('Session length')).toEqual(['30 min']);
    expect(button('Preview change').disabled).toBe(true);
    press(/^Gym/);
    fireEvent.click(group('Days you can lift').getByRole('button', { name: 'Tuesday' }));
    screen.getByText(/2 sessions need 2 days, and you picked 1/);
    expect(button('Preview change').disabled).toBe(true);
    fireEvent.click(group('Days you can lift').getByRole('button', { name: 'Thursday' }));
    press('Preview change');
    expect(newChoices(proposed)).toMatchObject({
      enabled: true,
      sessionsPerWeek: 2,
      availableDays: ['tue', 'thu'],
      equipment: 'gym',
    });
  });

  it('leave only how it is done in the last week of the plan', () => {
    const { onApp } = show(benchmark, undefined, LAST_WEEK);
    screen.getByText('Your plan has no full week left to change.');
    expect(screen.queryByRole('group', { name: 'Session length' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Off/ })).toBeNull();
    press(/^openGym/);
    press(/^New to it/);
    press('Save');
    expect(onApp.mock.calls[0]?.[0]).toMatchObject({ mode: 'openGym', experience: 'new' });
  });

  it('say why the engine refuses a change, until the next one', () => {
    vi.mocked(changeStrength).mockImplementationOnce(() => {
      throw new InvalidRequestError('change.from', 'must be today or later', {
        code: 'date-past',
        params: { date: 'date' },
      });
    });
    const { proposed } = show(planWith({ minutes: 45 }));
    press(/^75/);
    press('Preview change');
    expect(proposed).not.toHaveBeenCalled();
    screen.getByRole('alert');
    press(/^60/);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('take in what a sync brings, except where the runner chose something else', () => {
    const { proposed, sync } = show(benchmark, APP);
    press(/^I lift regularly/);
    sync({ plan: changed(benchmark, NEXT, { equipment: 'none' }) });
    expect(picked('Equipment')).toEqual(['No equipment']);
    expect(picked('How used are you to strength training?')).toEqual(['I lift regularly']);
    button('Save');
    press(/^20/);
    sync({ plan: changed(benchmark, NEXT, { equipment: 'dumbbells', minutes: 60 }) });
    press('Preview change');
    expect(newChoices(proposed)).toMatchObject({ equipment: 'dumbbells', minutes: 20 });
  });

  it('leave openGym on when it comes with a sync during a change of the plan', () => {
    const { proposed, onApp, sync } = show();
    press(/^20/);
    sync({ strengthApp: APP });
    expect(picked('Strength')).toEqual(['openGym']);
    sync({ strengthApp: undefined });
    press('Preview change');
    sync({ strengthApp: APP });
    proposed.mock.calls[0]?.[2]?.(benchmark);
    expect(onApp).not.toHaveBeenCalled();
  });
});
