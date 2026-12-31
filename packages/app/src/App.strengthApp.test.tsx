import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { easeOff, strengthOn, strengthWorkouts } from '@plansays/engine';
import type { Plan } from '@plansays/engine';
import { workoutName } from '@plansays/text';
import { newChainState, rebuildNext } from '@plansays/training';
import type { StrengthApp } from '@plansays/training';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { archivePlan } from './lib/archiveStore';
import { pushHash } from './lib/navigation';
import { saveSent } from './lib/openGym/sent';
import { phone } from './lib/phone';
import { PLAN_KEY, newId, saveChain } from './lib/planStore';
import { draftToRequest } from './lib/setup/draft';
import type { SetupDraft } from './lib/setup/draft';
import { DRAFT_KEY } from './lib/setup/storage';
import { readWriteStorage, writeStorage } from './lib/storage';
import { STRENGTH_APP_KEY } from './lib/strengthAppStore';
import { readTakeover } from './lib/takeover/read';
import { fixturePlans } from './test/plans';
import { planOf, takeoverOf } from './test/takeover';
import { chooseFile, press } from './test/takeoverFlow';

vi.mock('./lib/phone', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/phone')>();
  return { ...actual, phone: vi.fn(actual.phone) };
});
vi.mock('./lib/takeover/read', () => ({ readTakeover: vi.fn() }));

const APP: StrengthApp = { app: 'openGym', experience: 'regular' };
const ANSWERS = {
  sessionsPerWeek: 2,
  availableDays: ['tue', 'thu'],
  legDay: 'withHardRuns',
  focus: 'running',
  minutes: 30,
  equipment: 'gym',
} as const;
const OPEN_GYM = { ...ANSWERS, mode: 'openGym', experience: 'regular' } as const;
const CHECKLIST = { ...ANSWERS, mode: 'checklist' } as const;

const draftOf = (
  mode: SetupDraft['mode'],
  strength: NonNullable<SetupDraft['strength']>,
  startDate = '2026-12-14',
): SetupDraft => ({
  v: 1,
  mode,
  kind: 'race',
  race: { name: 'Spring 10K', date: '2027-03-14', distance: '10k', elevation: 'flat' },
  you: { level: 4, injuryHistory: false },
  week: { runsPerWeek: 4, availableDays: ['mon', 'tue', 'thu', 'sat'], longRunDay: 'mon' },
  fitness: {
    result: { distanceM: 10000, timeS: 3120, date: '2026-11-15' },
    weeklyVolumeKm: 34,
    longestRunKm: 11,
  },
  startDate,
  strength,
  style: { volume: 'progressive', difficulty: 'balanced' },
});

const read = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null') as unknown;
const store = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const storedPlan = () => read(PLAN_KEY) as { plan: { request: unknown }; lined?: unknown };
const openPreview = (draft: SetupDraft) => {
  store(DRAFT_KEY, draft);
  window.location.hash = '#/setup/preview';
  render(<App />);
  return screen.findByRole('button', { name: 'Create plan' });
};
// Easy running after a race, which a next plan can follow from tomorrow
const storeEasyRunning = () => {
  vi.setSystemTime(new Date('2026-12-21T23:50:00'));
  const chain = newChainState(fixturePlans.baseOpenEnded, newId(new Date()));
  saveChain(writeStorage, { ...chain, fallback: true });
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T12:00:00') });
  localStorage.clear();
  window.location.hash = '';
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve));
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('the app for strength, chosen in setup', () => {
  it('is kept with a new plan, which itself does not hold it', async () => {
    const draft = draftOf('first', OPEN_GYM);
    fireEvent.click(await openPreview(draft));
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/opengym/));
    expect(read(STRENGTH_APP_KEY)).toEqual(APP);
    expect(storedPlan().plan.request).toEqual(draftToRequest({ ...draft, strength: CHECKLIST }));
  });

  it('goes with the checklist, and stays when strength is off', async () => {
    store(STRENGTH_APP_KEY, APP);
    fireEvent.click(await openPreview(draftOf('first', { mode: 'off' })));
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/today/));
    expect(read(STRENGTH_APP_KEY)).toEqual(APP);
    cleanup();

    fireEvent.click(await openPreview(draftOf('new', CHECKLIST)));
    press('Start new plan');
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/today/));
    expect(localStorage.getItem(STRENGTH_APP_KEY)).toBeNull();
  });

  it('is kept with a next plan', async () => {
    storeEasyRunning();
    fireEvent.click(await openPreview(draftOf('next', OPEN_GYM, '2026-12-22')));
    // The easy running has no strength, so there is nothing to add yet
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/plan/));
    expect(storedPlan().lined).toBeDefined();
    expect(read(STRENGTH_APP_KEY)).toEqual(APP);
  });

  it('is not kept when the next plan was not lined up', async () => {
    storeEasyRunning();
    const create = await openPreview(draftOf('next', OPEN_GYM, '2026-12-22'));
    vi.setSystemTime(new Date('2026-12-22T00:10:00'));
    fireEvent.click(create);
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/setup\/start/));
    expect(storedPlan().lined).toBeUndefined();
    expect(localStorage.getItem(STRENGTH_APP_KEY)).toBeNull();
  });

  it('stays when a plan is picked under Developer', async () => {
    store(STRENGTH_APP_KEY, APP);
    window.location.hash = '#/settings/developer';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: /Marathon, 3:15/ }));
    expect(storedPlan().plan).toBeDefined();
    expect(read(STRENGTH_APP_KEY)).toEqual(APP);
  });

  describe('with a plan taken over', () => {
    const strength = {
      enabled: true,
      sessionsPerWeek: 1,
      availableDays: ['mon'],
      equipment: 'gym',
    } as const;
    const review = async () => {
      vi.setSystemTime(new Date('2026-12-29T10:00:00'));
      vi.mocked(readTakeover).mockResolvedValue({
        kind: 'read',
        takeover: takeoverOf({ strength }),
      });
      const takeover = { source: planOf().sourceId, answered: ['strength'] } as const;
      store(DRAFT_KEY, { ...draftOf('first', OPEN_GYM), takeover });
      window.location.hash = '#/setup/import';
      render(<App />);
      await screen.findByLabelText('Choose the zip');
      await chooseFile();
      return screen.findByRole('button', { name: 'Create plan' });
    };

    it('is kept', async () => {
      fireEvent.click(await review());
      await waitFor(() => expect(window.location.hash).toMatch(/^#\/opengym/));
      expect(storedPlan().plan).toBeDefined();
      expect(read(STRENGTH_APP_KEY)).toEqual(APP);
      press('Later');
      await waitFor(() => expect(window.location.hash).toBe('#/today'));
      // What came in is said there
      expect(await screen.findByRole('button', { name: 'Done' })).toBeTruthy();
    });

    it('is not kept when the plan could not be stored', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const create = await review();
      const setItem = localStorage.setItem.bind(localStorage);
      const full = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
        if (key === PLAN_KEY) throw new DOMException('full', 'QuotaExceededError');
        setItem(key, value);
      });
      fireEvent.click(create);
      await screen.findByRole('alert');
      full.mockRestore();
      expect(localStorage.getItem(STRENGTH_APP_KEY)).toBeNull();
    });
  });
});

describe('setup with openGym in use', () => {
  const chain = () => rebuildNext(newChainState(fixturePlans.benchmark, newId(new Date())), 'km');

  it.each([
    ['#/plan?date=2026-12-11', 'New plan'],
    ['#/plans?date=2026-12-11', 'Set up next plan'],
  ])('starts from it on %s', async (hash, name) => {
    store(STRENGTH_APP_KEY, APP);
    saveChain(writeStorage, chain());
    window.location.hash = hash;
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name }));
    await waitFor(() => expect(window.location.hash).toBe('#/setup/kind'));
    const { strength } = read(DRAFT_KEY) as SetupDraft;
    expect(strength).toMatchObject({ mode: 'openGym', experience: 'regular' });
  });

  it('starts from it when the stored plan cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    store(STRENGTH_APP_KEY, APP);
    const [first, ...rest] = fixturePlans.benchmark.weeks;
    const weeks = [{ ...first, index: 99 }, ...rest] as typeof fixturePlans.benchmark.weeks;
    saveChain(writeStorage, newChainState({ ...fixturePlans.benchmark, weeks }, newId(new Date())));
    render(<App />);
    await screen.findByRole('button', { name: 'Start a plan' });
    const { strength } = read(DRAFT_KEY) as SetupDraft;
    expect(strength).toMatchObject({ mode: 'openGym', experience: 'regular' });
  });

  it('says on the strength page of a next plan that the choice applies now', async () => {
    store(STRENGTH_APP_KEY, APP);
    saveChain(writeStorage, chain());
    store(DRAFT_KEY, draftOf('next', CHECKLIST));
    window.location.hash = '#/setup/strength';
    render(<App />);
    expect(await screen.findByText(/^This also applies to the plan you follow now/)).toBeTruthy();
  });
});

describe('the page of openGym', () => {
  const show = async (hash: string) => {
    window.location.hash = hash;
    render(<App />);
    return screen.findByRole('heading', { level: 1 });
  };
  const titled = () => screen.findByRole('heading', { level: 1, name: 'Strength' });
  const storeBenchmark = () =>
    saveChain(
      writeStorage,
      rebuildNext(newChainState(fixturePlans.benchmark, newId(new Date())), 'km'),
    );

  it('opens once after a new plan, and Later leads to Today, never back into setup', async () => {
    fireEvent.click(await openPreview(draftOf('first', OPEN_GYM)));
    await titled();
    expect(screen.queryByRole('link', { name: /^Back/ })).toBeNull();
    press('Later');
    await waitFor(() => expect(window.location.hash).toBe('#/today?date=2026-12-14'));
    expect(history.state).toEqual({ index: 0 });

    act(() => pushHash('#/opengym?date=2026-12-14'));
    await titled();
    screen.getByRole('link', { name: 'Back to Today' });
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
  });

  it('is a page as any other after a reload', async () => {
    fireEvent.click(await openPreview(draftOf('first', OPEN_GYM)));
    await titled();
    cleanup();
    render(<App />);
    await titled();
    screen.getByRole('link', { name: 'Back to Plan' });
    expect(screen.queryByRole('button', { name: 'Later' })).toBeNull();
  });

  it('opens after a next plan when openGym is new and the running plan has strength', async () => {
    storeBenchmark();
    fireEvent.click(await openPreview(draftOf('next', OPEN_GYM, '2027-02-01')));
    await titled();
    expect(storedPlan().lined).toBeDefined();
    press('Later');
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/plan/));
  });

  it('does not open after a next plan when openGym was in use', async () => {
    store(STRENGTH_APP_KEY, APP);
    storeBenchmark();
    fireEvent.click(await openPreview(draftOf('next', OPEN_GYM, '2027-02-01')));
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/plan/));
  });

  it('switches a running plan to openGym and back, without changing the plan', async () => {
    storeBenchmark();
    const before = storedPlan();
    await show('#/opengym?date=2026-12-11');
    await titled();
    press('Use openGym');
    expect(read(STRENGTH_APP_KEY)).toEqual({ app: 'openGym', experience: 'some' });
    screen.getByText('PSR Legs');
    expect(window.location.hash).toBe('#/opengym?date=2026-12-11');

    fireEvent.click(screen.getByRole('link', { name: /^Strength settings/ }));
    await screen.findByRole('heading', { level: 1, name: 'Strength settings' });
    press(/^I lift regularly/);
    press('Save');
    await titled();
    expect(read(STRENGTH_APP_KEY)).toEqual(APP);

    fireEvent.click(screen.getByRole('link', { name: /^Strength settings/ }));
    await screen.findByRole('heading', { level: 1, name: 'Strength settings' });
    press(/^Checklist/);
    press('Save');
    await screen.findByRole('button', { name: 'Use openGym' });
    expect(localStorage.getItem(STRENGTH_APP_KEY)).toBeNull();
    expect(storedPlan()).toEqual(before);
  });

  describe('settings that change the plan', () => {
    const minutes = () => {
      const { plan } = read(PLAN_KEY) as { plan: Plan };
      return strengthOn(plan, '2026-12-14').minutes;
    };
    const settings = () => screen.findByRole('heading', { level: 1, name: 'Strength settings' });
    const edit = async () => {
      store(STRENGTH_APP_KEY, APP);
      storeBenchmark();
      await show('#/opengym?date=2026-12-11');
      fireEvent.click(screen.getByRole('link', { name: /^Strength settings/ }));
      await settings();
      press(/^20/);
      press(/^New to it/);
      press('Preview change');
      return screen.findByRole('dialog', { name: 'Proposed change' });
    };

    it('apply both kinds of choice with the preview, and undo takes back the plan', async () => {
      const preview = await edit();
      expect(preview.textContent).toMatch(/20.min/);
      expect(preview.textContent).toContain("you're new to strength training");
      press('Apply');
      await titled();
      expect(minutes()).toBe(20);
      expect(read(STRENGTH_APP_KEY)).toEqual({ app: 'openGym', experience: 'new' });

      cleanup();
      await show('#/changes?date=2026-12-11');
      fireEvent.click(await screen.findByRole('button', { name: /^Undo/ }));
      const confirm = screen.queryByRole('dialog');
      if (confirm) fireEvent.click(within(confirm).getByRole('button', { name: /^Undo/ }));
      expect(minutes()).toBe(fixturePlans.benchmark.request.strength.minutes);
      expect(read(STRENGTH_APP_KEY)).toEqual({ app: 'openGym', experience: 'new' });
    });

    it('apply neither when the runner leaves the preview, and keep the answers', async () => {
      await edit();
      press('Cancel');
      expect(minutes()).toBe(fixturePlans.benchmark.request.strength.minutes);
      expect(read(STRENGTH_APP_KEY)).toEqual(APP);
      expect(screen.getByRole('button', { name: /^20/ }).getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('shows Today without a plan', async () => {
    await show('#/opengym');
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/today/));
  });
});

describe('strength in openGym', () => {
  const open = (hash: string) => {
    cleanup();
    window.location.hash = hash;
    render(<App />);
  };
  const IMPORT = "Haven't imported it yet?";
  const { benchmark, baseOpenEnded } = fixturePlans;

  it('names the workout on Today, on its page and in the row on Plan', async () => {
    store(STRENGTH_APP_KEY, APP);
    saveChain(writeStorage, newChainState(benchmark, newId(new Date())));
    open('#/today?date=2026-12-16');
    await screen.findByRole('heading', { level: 2, name: 'PSR Upper' });
    fireEvent.click(screen.getByRole('link', { name: IMPORT }));
    await screen.findByRole('heading', { level: 1, name: 'Strength' });
    screen.getByRole('link', { name: 'Back to Today' });

    open('#/workout/2026-12-16-strength-1');
    await screen.findByRole('heading', { level: 1, name: 'PSR Upper' });
    screen.getByRole('link', { name: IMPORT });

    open('#/plan');
    await screen.findByRole('link', { name: /^Strength 4 workouts/ });
  });

  it('has a workout more to add once an eased week needs it', async () => {
    vi.mocked(phone).mockReturnValue({ ...phone(), openGym: true });
    store(STRENGTH_APP_KEY, APP);
    for (const workout of strengthWorkouts(benchmark, APP.experience, '2026-12-11'))
      saveSent(readWriteStorage, workout, workoutName(workout.id), '2026-12-11');
    const { proposed } = easeOff(benchmark, { start: '2026-12-14', days: 7 }, '2026-12-11');
    saveChain(writeStorage, newChainState(proposed, newId(new Date())));
    open('#/opengym?date=2026-12-11');
    await screen.findByRole('button', { name: 'PSR Short Core 4 exercises' });
    expect(
      screen.getAllByRole('button', { name: /^PSR .* Sent$/ }).map((b) => b.textContent),
    ).toEqual(['PSR Upper Sent', 'PSR Legs Sent', 'PSR Legs Light Sent', 'PSR Race Week Sent']);
  });

  it('names the workouts of the next plan without the actions, and leaves past plans as they were', async () => {
    store(STRENGTH_APP_KEY, APP);
    const { request } = benchmark;
    if (request.kind !== 'race') throw new Error('benchmark is a race');
    const lined = {
      ...request,
      startDate: '2027-01-04',
      race: { ...request.race, date: '2027-03-14' },
    };
    const chain = rebuildNext({ ...newChainState(baseOpenEnded, newId(new Date())), lined }, 'km');
    saveChain(writeStorage, chain);
    const legs = chain.next?.plan.weeks
      .flatMap((w) => w.sessions)
      .find((s) => s.kind === 'strength' && s.type === 'lower');
    archivePlan(readWriteStorage, {
      id: 'old',
      plan: benchmark,
      history: [],
      archivedAt: '2026-12-10T12:00:00.000Z',
      outcome: 'completed',
    });
    open(`#/past/next/workout/${legs?.id}`);
    await screen.findByRole('heading', { level: 1, name: 'PSR Legs' });
    screen.getByText(/^Back squat/);
    expect(screen.queryByRole('link', { name: IMPORT })).toBeNull();

    open('#/past/old/workout/2026-11-26-strength-1');
    await screen.findByRole('heading', { level: 1, name: 'Lower body' });
  });
});
