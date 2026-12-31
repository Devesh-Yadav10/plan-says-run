import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { changeStrength, generatePlan, strengthOn } from '@plansays/engine';
import type { LiftingExperience, Plan, PlanRequest } from '@plansays/engine';
import type { StrengthApp } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '../lib/dates';
import { pressBack } from '../lib/navigation';
import { SENT_KEY } from '../lib/openGym/sent';
import { readWriteStorage } from '../lib/storage';
import { fixturePlans } from '../test/plans';
import { OpenGym } from './OpenGym';

const { open, platform } = vi.hoisted(() => ({ open: vi.fn(), platform: { name: 'ios' } }));
vi.mock('@plansays/capacitor-watch', () => ({ OpenLink: { open } }));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  const Capacitor = { ...actual.Capacitor, getPlatform: () => platform.name };
  return { ...actual, Capacitor };
});

const { request } = fixturePlans.benchmark;
const planWith = (strength: Partial<PlanRequest['strength']>, from: PlanRequest = request) =>
  generatePlan({
    ...from,
    strength: {
      enabled: true,
      sessionsPerWeek: 2,
      availableDays: ['tue', 'thu'],
      legDay: 'withHardRuns',
      focus: 'overall',
      minutes: 45,
      equipment: 'gym',
      ...strength,
    },
  } as PlanRequest);
const PLAN = planWith({});
const TODAY = PLAN.request.startDate;
const NAMES = ['PSR Upper', 'PSR Legs', 'PSR Legs Light', 'PSR Race Week'];
const openGym = (experience: LiftingExperience = 'some'): StrengthApp => ({
  app: 'openGym',
  experience,
});

type Shown = {
  plan?: Plan;
  next?: Plan;
  today?: string;
  strengthApp?: StrengthApp | undefined;
  onLater?: () => void;
};
function show(shown: Shown = {}) {
  const onUse = vi.fn();
  const page = (now: Shown) => {
    const { plan = PLAN, next, today = TODAY, onLater } = now;
    return (
      <OpenGym
        plan={plan}
        next={next}
        date={today}
        today={today}
        pendingIds={[]}
        strengthApp={'strengthApp' in now ? now.strengthApp : openGym()}
        onUse={onUse}
        onLater={onLater}
      />
    );
  };
  const { rerender } = render(page(shown));
  return { onUse, change: (now: Shown) => rerender(page(now)) };
}

const list = () => within(screen.getByRole('list'));
const settings = () => screen.getByRole('link', { name: /^Strength settings/ });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const labels = () =>
  list()
    .getAllByRole('button')
    .map((b) => b.textContent?.trim());
const tap = (name: string | RegExp) => act(async () => void fireEvent.click(button(name)));
// The second click of a double one
const tapAgain = (name: string | RegExp) =>
  act(async () => void fireEvent.click(button(name), { detail: 2 }));
const stored = () => JSON.parse(localStorage.getItem(SENT_KEY) ?? '{}') as Record<string, unknown>;

beforeEach(() => {
  platform.name = 'ios';
  open.mockReset().mockResolvedValue({ opened: true });
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

// An iPhone would hyphenate it: "Erősítés az open-Gymben"
it('keeps the name openGym whole in the title', () => {
  show();
  expect(screen.getByRole('heading', { level: 1 }).className).toBe('page-title');
});

describe('the workouts to add to openGym', () => {
  it('are a button each, in the order the plan uses them, with how many exercises they have', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Strength');
    screen.getByText(/tap "Add to my routines", then come back here/);
    expect(labels().map((l) => l?.replace(/ \d exercises$/, ''))).toEqual(NAMES);
    expect(labels()[1]).toBe('PSR Legs 6 exercises');
    expect(screen.getByRole('link', { name: 'Back to Plan' }).getAttribute('href')).toBe(
      `#/plan?date=${TODAY}`,
    );
  });

  it('are those from today on, up to the start of the next plan', () => {
    const days = PLAN.weeks.flatMap((w) => w.sessions).filter((s) => s.kind === 'strength');
    show({ today: days.at(-1)?.date ?? '' });
    expect(labels()).toEqual(['PSR Race Week 4 exercises']);
    cleanup();

    const base = planWith({}, fixturePlans.baseOpenEnded.request);
    const start = base.weeks[2]?.startDate ?? '';
    const next = planWith({}, { ...fixturePlans.baseOpenEnded.request, startDate: start });
    show({ plan: base, next, today: start });
    screen.getByText('Your plan has no strength sessions from today on.');
  });

  it('are marked as sent once openGym opened, and stay so', async () => {
    show();
    await tap(/^PSR Upper/);
    await waitFor(() => expect(labels()[0]).toBe('PSR Upper Sent'));
    expect(open.mock.calls).toEqual([[{ url: expect.stringMatching(/^opengym:\/\/r#1\./) }]]);
    expect(stored()).toEqual({
      upper: { name: 'PSR Upper', date: TODAY, print: expect.any(String) },
    });
    cleanup();
    show();
    expect(labels()[0]).toBe('PSR Upper Sent');
    expect(labels()[1]).toBe('PSR Legs 6 exercises');
  });

  it('take no second tap while one opens', async () => {
    let opened: ((r: { opened: boolean }) => void) | undefined;
    open.mockReturnValue(new Promise((resolve) => (opened = resolve)));
    show();
    await tap(/^PSR Legs 6/);
    await waitFor(() => expect(open).toHaveBeenCalledOnce());
    await tap(/^PSR Legs 6/);
    await tap(/^PSR Upper/);
    await act(async () => opened?.({ opened: true }));
    expect(open).toHaveBeenCalledOnce();
    expect(Object.keys(stored())).toEqual(['legs']);
    await tap(/^PSR Upper/);
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  });

  it('ignore the second click of a double one once openGym opened', async () => {
    show();
    await tapAgain(/^PSR Legs 6/);
    expect(open).not.toHaveBeenCalled();
    await tap(/^PSR Legs 6/);
    await waitFor(() => button('PSR Legs Sent'));
    await tapAgain('PSR Legs Sent');
    expect(screen.queryByRole('dialog')).toBeNull();
    await tap('PSR Legs Sent');
    await tapAgain('Add again');
    screen.getByRole('dialog');
    expect(open).toHaveBeenCalledOnce();
  });

  it('keep every mark when the phone refuses to store them', async () => {
    vi.spyOn(readWriteStorage, 'setItem').mockReturnValue(false);
    show();
    await tap(/^PSR Legs 6/);
    await waitFor(() => button('PSR Legs Sent'));
    await tap(/^PSR Upper/);
    await waitFor(() => button('PSR Upper Sent'));
    button('PSR Legs Sent');
  });

  it('say no longer that openGym is missing after an opening that failed, but that it failed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open.mockResolvedValueOnce({ opened: false }).mockRejectedValueOnce(new Error('no bridge'));
    show();
    await tap(/^PSR Legs 6/);
    await screen.findByRole('alert');
    await tap(/^PSR Legs 6/);
    await waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(screen.getByRole('alert').textContent).toBe("openGym couldn't be opened. Try again.");
  });

  it('close the question about one that changes or leaves the plan', async () => {
    const { change } = show();
    await tap(/^PSR Legs 6/);
    await waitFor(() => button('PSR Legs Sent'));
    await tap('PSR Legs Sent');
    change({ strengthApp: openGym('regular') });
    screen.getByRole('dialog', { name: 'PSR Legs has changed' });
    change({ plan: planWith({ enabled: false }) });
    expect(screen.queryByRole('dialog')).toBeNull();
    change({});
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can be tapped again after an opening that failed', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open.mockRejectedValueOnce(new Error('no bridge'));
    show();
    await tap(/^PSR Legs 6/);
    await waitFor(() => expect(error).toHaveBeenCalledOnce());
    expect(stored()).toEqual({});
    await tap(/^PSR Legs 6/);
    await waitFor(() => expect(labels()[1]).toBe('PSR Legs Sent'));
  });

  it('ask before one is sent a second time', async () => {
    show();
    await tap(/^PSR Legs 6/);
    await waitFor(() => button('PSR Legs Sent'));
    await tap('PSR Legs Sent');
    const sheet = within(screen.getByRole('dialog', { name: 'Add PSR Legs again?' }));
    sheet.getByText(/second copy to openGym/);
    fireEvent.click(sheet.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(open).toHaveBeenCalledOnce();
    await tap('PSR Legs Sent');
    await tap('Add again');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  });

  it('say when they changed since, and that the old one has to go first', async () => {
    const { change } = show();
    expect(screen.queryByText(/marked "Changed"/)).toBeNull();
    await tap(/^PSR Legs 6/);
    await waitFor(() => button('PSR Legs Sent'));
    change({ strengthApp: openGym('regular') });
    screen.getByText(/marked "Changed" is no longer the one you sent/);
    await tap('PSR Legs Changed');
    const sheet = within(screen.getByRole('dialog', { name: 'PSR Legs has changed' }));
    sheet.getByText(/Delete the old one in openGym first/);
    await tap('Add the new one');
    await waitFor(() => button('PSR Legs Sent'));
    expect(screen.queryByText(/marked "Changed"/)).toBeNull();
  });

  it.each([
    ['ios', 'Get it in the App Store', 'https://apps.apple.com/app/id6822275400'],
    ['android', 'Get it at opengym.ch', 'https://opengym.ch'],
  ])('say on %s where to get openGym when it is not installed', async (name, label, href) => {
    platform.name = name;
    open.mockResolvedValue({ opened: false });
    show();
    await tap(/^PSR Legs 6/);
    const notice = within(await screen.findByRole('alert'));
    notice.getByText("openGym isn't installed on this phone.");
    const link = notice.getByRole('link', { name: label });
    expect([link.getAttribute('href'), link.getAttribute('target')]).toEqual([href, '_blank']);
    expect(labels()[1]).toBe('PSR Legs 6 exercises');
    expect(stored()).toEqual({});
    open.mockResolvedValue({ opened: true });
    await tap(/^PSR Legs 6/);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('leave out those that only come after the next plan starts', () => {
    const { request: base } = fixturePlans.baseOpenEnded;
    // Only the cutback week has a hard run right after the Tuesday
    const plan = planWith({ availableDays: ['tue', 'sat'] }, base);
    const cutback = plan.weeks.findIndex((w) => w.isCutback);
    const startDate = plan.weeks[cutback]?.startDate ?? '';
    const today = base.startDate;
    expect(startDate > today).toBe(true);
    show({ plan, today });
    button(/^PSR Short Core/);
    cleanup();
    show({ plan, today, next: planWith({}, { ...base, startDate }) });
    button(/^PSR Legs \d/);
    expect(screen.queryByText('PSR Short Core')).toBeNull();
  });

  it('are only listed in a browser, which sends to the app on the phone', () => {
    localStorage.setItem(SENT_KEY, '{"legs":{"name":"PSR Legs","print":"","date":"2026-12-01"}}');
    platform.name = 'web';
    show();
    screen.getByText(/open this page in the Plan Says Run app on your phone/);
    expect(screen.queryByText(/Add to my routines/)).toBeNull();
    expect(list().queryByRole('button')).toBeNull();
    const rows = list().getAllByRole('listitem');
    expect(rows[1]?.textContent).toMatch(/^PSR Legs +6 exercises$/);
    expect(rows).toHaveLength(NAMES.length);
    settings();
  });

  it.each([undefined, openGym()])(
    'are none in a plan without strength from today on',
    (strengthApp) => {
      show({ plan: planWith({ enabled: false }), strengthApp });
      screen.getByText('Your plan has no strength sessions from today on.');
      expect(screen.queryByRole('list')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Use openGym' })).toBeNull();
      const add = screen.getByRole('link', { name: 'Add strength' });
      expect(add.getAttribute('href')).toBe(`#/opengym/settings?date=${TODAY}`);
    },
  );
});

describe('the row to the settings', () => {
  it.each([undefined, openGym()])('says what the plan holds', (strengthApp) => {
    show({ strengthApp });
    expect(settings().textContent?.replaceAll('\u00a0', ' ')).toContain('45 min · gym · 2 a week');
    expect(settings().getAttribute('href')).toBe(`#/opengym/settings?date=${TODAY}`);
  });

  it('says what holds in the week that it can change', () => {
    const from = addDays(TODAY, 7);
    const strength = { ...strengthOn(PLAN, from), minutes: 75 } as const;
    const { proposed } = changeStrength(PLAN, { from, strength }, TODAY);
    show({ plan: proposed, today: addDays(TODAY, 2) });
    expect(settings().textContent).toContain('75');
  });
});

describe('with a change of strength ahead', () => {
  const from = addDays(TODAY, 14);
  const longer = changeStrength(
    PLAN,
    { from, strength: { ...strengthOn(PLAN, from), minutes: 75 } },
    TODAY,
  ).proposed;

  it('says from which day the new workouts are for, until that day', () => {
    show({ plan: longer });
    screen.getByText(/^These workouts are for your sessions from /);
    expect(labels()[0]).toBe('PSR Upper 10 exercises');
    cleanup();
    show({ plan: longer, today: from });
    expect(screen.queryByText(/^These workouts are for/)).toBeNull();
    cleanup();
    show();
    expect(screen.queryByText(/^These workouts are for/)).toBeNull();
  });
});

describe('with a workout sent that a change ahead replaces', () => {
  const from = addDays(TODAY, 14);
  const strength = { ...strengthOn(PLAN, from), minutes: 75 } as const;
  const longer = changeStrength(PLAN, { from, strength }, TODAY).proposed;

  it('says to keep the old one for the sessions before', async () => {
    const { change } = show();
    await tap(/^PSR Legs 6/);
    await waitFor(() => button('PSR Legs Sent'));
    change({ plan: longer });
    screen.getByText(/^A workout marked "Changed" .* Keep the old one in openGym until then/);
    await tap('PSR Legs Changed');
    const sheet = within(screen.getByRole('dialog', { name: 'PSR Legs has changed' }));
    sheet.getByText(/^Keep the old one in openGym until/);
    expect(screen.queryByText(/first/)).toBeNull();
  });
});

describe('without strength, once the next plan starts before a week can change', () => {
  it('there is no button to add it', () => {
    const { request: base } = fixturePlans.baseOpenEnded;
    const plan = planWith({ enabled: false }, base);
    const startDate = plan.weeks[1]?.startDate ?? '';
    show({ plan, today: addDays(base.startDate, 2), next: planWith({}, { ...base, startDate }) });
    screen.getByText('Your plan has no strength sessions from today on.');
    expect(screen.queryByRole('link', { name: 'Add strength' })).toBeNull();
  });
});

describe('on a plan with the checklist', () => {
  it.each(['ios', 'web'])('offers openGym, with some experience chosen: %s', async (name) => {
    platform.name = name;
    const { onUse } = show({ strengthApp: undefined });
    screen.getByText(/free and open-source app/);
    screen.getByText('No session of your plan changes.');
    expect(screen.queryByRole('list')).toBeNull();
    expect(button(/^I've done some/).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button(/^New to it/));
    await tapAgain('Use openGym');
    expect(onUse).not.toHaveBeenCalled();
    fireEvent.click(button('Use openGym'));
    expect(onUse).toHaveBeenCalledExactlyOnceWith('new');
  });
});

describe('right after setup', () => {
  it('has Later in place of the way back, and Done once every workout is sent', async () => {
    const onLater = vi.fn();
    show({ onLater });
    expect(screen.queryByRole('link')).toBeNull();
    for (const name of NAMES) {
      button('Later');
      await tap(new RegExp(`^${name} \\d`));
      await waitFor(() => button(`${name} Sent`));
    }
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
    fireEvent.click(button('Done'));
    expect(onLater).toHaveBeenCalledOnce();
  });

  it('has the way back again when the choice of openGym is gone', () => {
    const onLater = vi.fn();
    const { change } = show({ onLater });
    change({ onLater, strengthApp: undefined });
    screen.getByRole('link', { name: 'Back to Plan' });
    pressBack();
    expect(onLater).not.toHaveBeenCalled();
  });

  it('leaves with the Back of Android as with Later', () => {
    const onLater = vi.fn();
    show({ onLater });
    expect(pressBack()).toBe(true);
    expect(onLater).toHaveBeenCalledOnce();
  });
});
