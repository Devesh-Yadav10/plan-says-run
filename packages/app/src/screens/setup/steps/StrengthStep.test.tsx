import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, vi } from 'vitest';
import { fixturePlans } from '../../../test/plans';
import { continueButton, expectHiddenLabel, isDisabled, renderStep } from '../../../test/setupFlow';

const EXPERIENCE = 'How used are you to strength training?';

const press = (name: RegExp | string) => fireEvent.click(screen.getByRole('button', { name }));

describe('StrengthStep', () => {
  it('names the group for screen readers only, as the page says it already', () => {
    renderStep('strength', { kind: 'race' });
    expectHiddenLabel('Strength');
  });

  it('lets Off alone enable Continue', () => {
    const { draft } = renderStep('strength', { kind: 'race' });
    expect(isDisabled(continueButton())).toBe(true);
    press(/^Off/);
    expect(draft().strength).toEqual({ mode: 'off' });
    expect(isDisabled(continueButton())).toBe(false);
  });

  it('offers openGym with the questions of the checklist and the experience', () => {
    const { draft } = renderStep('strength', { kind: 'race' });
    press(/^openGym/);
    expect(screen.queryByText('Later')).toBeNull();
    expect(draft().strength).toEqual({
      mode: 'openGym',
      experience: 'some',
      sessionsPerWeek: 2,
      availableDays: [],
      legDay: 'withHardRuns',
      focus: 'running',
      minutes: 30,
    });
    for (const name of [
      'Focus',
      'Equipment',
      'Session length',
      'Days you can lift',
      'Leg day goes',
    ]) {
      expect(screen.getByRole('group', { name })).toBeTruthy();
    }
    const asked = within(screen.getByRole('group', { name: EXPERIENCE }));
    expect(asked.getAllByRole('button').map((b) => b.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    press(/^I lift regularly/);
    press('Tuesday');
    press('Friday');
    expect(isDisabled(continueButton())).toBe(true);
    press(/^Gym/);
    expect(draft().strength).toMatchObject({ mode: 'openGym', experience: 'regular' });
    expect(isDisabled(continueButton())).toBe(false);
  });

  it('asks for the experience only with openGym', () => {
    renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    expect(screen.queryByRole('group', { name: EXPERIENCE })).toBeNull();
  });

  it('keeps the answers between the checklist and openGym', () => {
    const { draft } = renderStep('strength', { kind: 'race' });
    press(/^openGym/);
    press(/^New to it/);
    press(/^Overall strength/);
    press(/^No equipment/);
    press('More sessions');
    press('Tuesday');
    const given = draft().strength;
    press(/^Checklist/);
    expect(draft().strength).toEqual({ ...given, mode: 'checklist' });
    press(/^openGym/);
    expect(draft().strength).toEqual(given);
  });

  it('starts from the experience the runner has with openGym now', () => {
    const { draft } = renderStep(
      'strength',
      { kind: 'race', strength: { mode: 'off' } },
      { strengthApp: { app: 'openGym', experience: 'regular' } },
    );
    press(/^openGym/);
    expect(draft().strength?.experience).toBe('regular');
  });

  describe('for a next plan', () => {
    const note =
      'This also applies to the plan you follow now, as soon as you create the next one.';
    const openGym = { app: 'openGym', experience: 'some' } as const;
    const next = { mode: 'next', kind: 'race' } as const;
    const { benchmark } = fixturePlans;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T12:00:00') });
    });
    afterEach(() => vi.useRealTimers());

    it('says that openGym also applies to the plan that runs now', () => {
      renderStep('strength', next, { follows: benchmark });
      press(/^Checklist/);
      expect(screen.queryByText(note)).toBeNull();
      press(/^openGym/);
      expect(screen.getByText(note)).toBeTruthy();
      press(/^Off/);
      expect(screen.queryByText(note)).toBeNull();
    });

    it('says that the checklist and another experience do too', () => {
      renderStep('strength', next, { follows: benchmark, strengthApp: openGym });
      press(/^openGym/);
      expect(screen.queryByText(note)).toBeNull();
      press(/^New to it/);
      expect(screen.getByText(note)).toBeTruthy();
      press(/^I've done some/);
      expect(screen.queryByText(note)).toBeNull();
      press(/^Checklist/);
      expect(screen.getByText(note)).toBeTruthy();
    });

    it('says nothing when the plan that runs now has no strength to come', () => {
      vi.setSystemTime(new Date('2027-01-24T12:00:00'));
      renderStep('strength', next, { follows: benchmark });
      press(/^openGym/);
      expect(screen.queryByText(note)).toBeNull();
    });
  });

  it('says nothing about the plan that a new one replaces', () => {
    renderStep('strength', { mode: 'new', kind: 'race' });
    press(/^openGym/);
    expect(screen.queryByText(/This also applies/)).toBeNull();
  });

  it('stores the shown defaults when Checklist is chosen', () => {
    const { draft } = renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    expect(draft().strength).toEqual({
      mode: 'checklist',
      sessionsPerWeek: 2,
      availableDays: [],
      legDay: 'withHardRuns',
      focus: 'running',
      minutes: 30,
    });
    expect(isDisabled(continueButton())).toBe(true);
  });

  it('asks focus, equipment and length after Checklist, with the defaults selected', () => {
    renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    const focus = within(screen.getByRole('group', { name: 'Focus' }));
    const recommended = focus.getByRole('button', { name: /^Strength for running/ });
    expect(recommended.textContent).toContain('Recommended');
    expect(recommended.getAttribute('aria-pressed')).toBe('true');
    expect(
      focus.getByRole('button', { name: /^Overall strength/ }).getAttribute('aria-pressed'),
    ).toBe('false');
    const equipment = within(screen.getByRole('group', { name: 'Equipment' }));
    for (const name of [/^Gym/, /^Dumbbells at home/, /^No equipment/]) {
      expect(equipment.getByRole('button', { name }).getAttribute('aria-pressed')).toBe('false');
    }
    const length = within(screen.getByRole('group', { name: 'Session length' }));
    expect(length.getByRole('button', { name: '30\u00a0min' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(length.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '20\u00a0min',
      '30\u00a0min',
      '45\u00a0min',
      '60\u00a0min',
      '75\u00a0min',
    ]);
  });

  it('shows no focus or length as selected for a saved draft that lacks them', () => {
    renderStep('strength', {
      kind: 'race',
      strength: { mode: 'checklist', sessionsPerWeek: 2, availableDays: ['tue', 'fri'] },
    });
    for (const name of ['Focus', 'Session length']) {
      const group = within(screen.getByRole('group', { name }));
      for (const button of group.getAllByRole('button')) {
        expect(button.getAttribute('aria-pressed')).toBe('false');
      }
    }
    expect(isDisabled(continueButton())).toBe(true);
  });

  it('stores the chosen focus, equipment and length', () => {
    const { draft } = renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    press(/^Overall strength/);
    press(/^No equipment/);
    press('60\u00a0min');
    expect(draft().strength).toMatchObject({ focus: 'overall', equipment: 'none', minutes: 60 });
  });

  it('keeps Continue disabled until equipment is chosen', () => {
    renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    const days = within(screen.getByRole('group', { name: 'Days you can lift' }));
    fireEvent.click(days.getByRole('button', { name: 'Tuesday' }));
    fireEvent.click(days.getByRole('button', { name: 'Friday' }));
    expect(isDisabled(continueButton())).toBe(true);
    press(/^Gym/);
    expect(isDisabled(continueButton())).toBe(false);
  });

  it('marks leg day with my hard runs as recommended and selected', () => {
    renderStep('strength', { kind: 'race', strength: { mode: 'checklist' } });
    const row = screen.getByRole('button', { name: /^With my hard runs/ });
    expect(row.textContent).toContain('Recommended');
    expect(row.getAttribute('aria-pressed')).toBe('true');
  });

  it('enables Continue once enough strength days are picked', () => {
    const { draft } = renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    const days = within(screen.getByRole('group', { name: 'Days you can lift' }));
    fireEvent.click(days.getByRole('button', { name: 'Tuesday' }));
    fireEvent.click(days.getByRole('button', { name: 'Friday' }));
    press(/^Gym/);
    expect(draft().strength?.availableDays).toEqual(['tue', 'fri']);
    expect(isDisabled(continueButton())).toBe(false);
  });

  it('notes and blocks Continue when sessions per week exceed the strength days', () => {
    renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    // After the stepper's own output
    const hint = screen.getAllByRole('status').at(-1);
    expect(hint?.textContent).toBe('');
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Days you can lift' })).getByRole('button', {
        name: 'Tuesday',
      }),
    );
    expect(hint?.textContent).toBe(
      '2 sessions need 2 days, and you picked 1. Add a day or lift less often.',
    );
    expect(isDisabled(continueButton())).toBe(true);
    press('Fewer sessions');
    expect(hint?.textContent).toBe('');
    expect(screen.getAllByRole('status').at(-1)).toBe(hint);
    press(/^Gym/);
    expect(screen.queryByText(/sessions need/)).toBeNull();
    expect(isDisabled(continueButton())).toBe(false);
  });

  it('steps sessions per week and switches leg day', () => {
    const { draft } = renderStep('strength', { kind: 'race' });
    press(/^Checklist/);
    press('More sessions');
    press(/^On separate days/);
    expect(draft().strength).toMatchObject({ sessionsPerWeek: 3, legDay: 'separate' });
  });

  it('hides the checklist options when Off is chosen', () => {
    renderStep('strength', { kind: 'race', strength: { mode: 'off' } });
    expect(screen.queryByRole('button', { name: 'More sessions' })).toBeNull();
  });
});
