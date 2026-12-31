import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TakeoverProblem } from '@plansays/text';
import { applyOperation, makeOperation } from '@plansays/training';
import type { TrainingDocument } from '@plansays/training';
import { InvalidRequestError } from '@plansays/engine';
import { pressBack, pushHash, replaceHash } from '../../../lib/navigation';
import type { TakeoverSaved } from '../../../lib/takeover/save';
import { loadDraft } from '../../../lib/setup/storage';
import { readTakeover } from '../../../lib/takeover/read';
import { readStorage } from '../../../lib/storage';
import { isDisabled } from '../../../test/setupFlow';
import { fixturePlans } from '../../../test/plans';
import { RUNS, TODAY, docWith, planWithout, takenDoc, takeoverOf } from '../../../test/takeover';
import {
  SAVED,
  answered,
  chooseFile,
  follow,
  press,
  renderTakeover,
} from '../../../test/takeoverFlow';

vi.mock('../../../lib/takeover/read', () => ({ readTakeover: vi.fn() }));

const brings = (takeover = takeoverOf()) =>
  vi.mocked(readTakeover).mockResolvedValue({ kind: 'read', takeover });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T10:00:00`) });
  localStorage.clear();
  brings();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const title = () => screen.getByRole('heading', { level: 1 }).textContent;

const start = (doc: TrainingDocument, request = fixturePlans.benchmark.request) =>
  applyOperation(
    doc,
    makeOperation(
      {
        op: 'startPlan',
        args: { request: { ...request, startDate: '2026-12-07' }, id: 'here', unit: 'km' },
      },
      { today: '2026-12-07', at: '2026-12-07T10:00:00.000Z' },
      [],
    ),
  ).doc;

describe('the way in', () => {
  it('is on the first page of a new plan', () => {
    renderTakeover({ hash: '#/setup/kind' });
    expect(screen.getByRole('link', { name: /Coming from Runna\?/ }).getAttribute('href')).toBe(
      '#/setup/import',
    );
  });

  it('is not offered for a plan that follows the current one', () => {
    localStorage.setItem('plansays.setupDraft', '{"v":1,"mode":"next"}');
    renderTakeover({ hash: '#/setup/kind', doc: start(docWith()) });
    expect(screen.queryByRole('link', { name: /Runna/ })).toBeNull();
  });
});

describe('choosing the file', () => {
  it('says how to get it and that it stays on the device, or also goes to the own server', () => {
    renderTakeover();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('The file is read on this device and not sent anywhere.'));
    cleanup();
    renderTakeover({ hasServer: true });
    expect(screen.getByText(/also goes to your own server/));
  });

  it.each<[Exclude<TakeoverProblem, 'noRoom' | 'notSaved'>, RegExp]>([
    ['notRunna', /isn't a Runna export/],
    ['damaged', /is damaged/],
    ['tooLarge', /too large/],
    ['unsupported', /can't be opened here/],
    ['failed', /Couldn't read the file/],
  ])('says %s and stays', async (kind, words) => {
    vi.mocked(readTakeover).mockResolvedValue({ kind });
    renderTakeover();
    await chooseFile();
    expect(screen.getByRole('alert').textContent).toMatch(words);
    expect(window.location.hash).toBe('#/setup/import');
    expect(isDisabled(button('Choose the zip'))).toBe(false);
  });

  it('shows how far the reading is', async () => {
    let done: (() => void) | undefined;
    vi.mocked(readTakeover).mockImplementation(async (_file, _today, onProgress) => {
      onProgress(12, 340);
      await new Promise<void>((resolve) => (done = resolve));
      return { kind: 'read', takeover: takeoverOf() };
    });
    renderTakeover();
    fireEvent.change(screen.getByLabelText('Choose the zip'), {
      target: { files: [new File([''], 'a.zip')] },
    });
    expect(isDisabled(await screen.findByRole('button', { name: 'Reading 12 of 340…' }))).toBe(
      true,
    );
    done?.();
    await waitFor(() => expect(window.location.hash).toBe('#/setup/review'));
  });
});

describe('the review', () => {
  it('shows what comes in, what stays out and the coming weeks', async () => {
    brings(takeoverOf({}, { left: { strava: 3, unreadable: 1, textNotUnderstood: 0, tracks: 0 } }));
    renderTakeover();
    await chooseFile();
    expect(title()).toBe('Harbour Loop');
    expect(screen.getByText('You go on in week 6 of 9, up to your race on Sun 24 Jan.'));
    const comesIn = screen.getByRole('list', { name: 'What comes in' });
    expect(within(comesIn).getByText(`${RUNS.length} workouts of this plan, as done`));
    expect(within(comesIn).getByText('1 other activity'));
    const staysOut = screen.getByRole('list', { name: 'What stays out' });
    expect(
      within(staysOut)
        .getAllByRole('listitem')
        .map((li) => li.textContent?.trim()),
    ).toEqual(['3 activities that came from Strava', "1 activity that couldn't be read"]);
    const weeks = within(screen.getByRole('list', { name: 'The coming weeks' })).getAllByRole(
      'listitem',
    );
    expect(weeks[0]?.textContent).toMatch(/^Week 6/);
    expect(weeks.length).toBeGreaterThan(2);
  });

  it('asks for injuries on the page, and Create waits for the answer', async () => {
    const { onTakeOver } = renderTakeover();
    await chooseFile();
    expect(isDisabled(button('Create plan'))).toBe(true);
    press('No');
    expect(isDisabled(button('Create plan'))).toBe(false);
    press('Create plan');
    await screen.findByText('left to #/today');
    const [takeover, plan] = onTakeOver.mock.calls[0] ?? [];
    expect(takeover?.runs).toHaveLength(RUNS.length);
    expect(plan?.input.request.runner.injuryHistory).toBe(false);
    expect(plan?.input.request.fitness.results).toEqual([
      { distanceM: 5000, timeS: 1500, date: '2026-12-19' },
    ]);
    // Nothing is left of the answers
    expect(loadDraft(readStorage)).toBeUndefined();
  });

  it('shows openGym when the runner uses it here, and hands on the answer', async () => {
    const strength = {
      enabled: true,
      sessionsPerWeek: 1,
      availableDays: ['mon'],
      equipment: 'gym',
    } as const;
    brings(takeoverOf({ strength }));
    const doc = docWith({ strengthApp: { app: 'openGym', experience: 'regular' } });
    const { onTakeOver } = renderTakeover({ doc });
    await chooseFile();
    const row = screen.getByRole('link', { name: /with openGym, you lift regularly/ });
    expect(row.textContent).toContain('From Runna');
    press('No');
    press('Create plan');
    await screen.findByText('left to #/today');
    expect(onTakeOver.mock.calls[0]?.[3]).toMatchObject({ mode: 'openGym', experience: 'regular' });
  });

  it('opens a missing answer and comes back to the review with it', async () => {
    const plan = planWithout(['longRunDay']);
    brings({ ...takeoverOf(), plan });
    renderTakeover();
    await chooseFile();
    press('No');
    const open = screen.getByRole('list', { name: 'Still to answer' });
    expect(within(open).getAllByRole('link')).toHaveLength(1);
    follow(/When can you run\?/);
    expect(isDisabled(button('Done'))).toBe(true);
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Long run day' })).getAllByRole(
        'button',
      )[5] as HTMLElement,
    );
    await answered();
    expect(screen.queryByRole('list', { name: 'Still to answer' })).toBeNull();
    expect(isDisabled(button('Create plan'))).toBe(false);
  });

  it('says where each answer comes from', async () => {
    renderTakeover();
    await chooseFile();
    press('No');
    const facts = within(screen.getByRole('list', { name: 'Built from' }));
    expect(facts.getByRole('link', { name: /5K in 25:00/ }).textContent).toMatch(/From Runna/);
    expect(facts.getByRole('link', { name: /volume/ }).textContent).toMatch(/Our suggestion/);
    // The level is of the file, but the injuries are the runner's own answer
    expect(facts.getByRole('link', { name: /injuries/ }).textContent).not.toMatch(/From Runna/);
    expect(facts.queryByRole('link', { name: /starts/ })).toBeNull();
  });

  it('uses another result when the runner picks it', async () => {
    const { onTakeOver } = renderTakeover();
    await chooseFile();
    press('No');
    follow(/5K in 25:00/);
    press(/10.km · 50:00/);
    await answered();
    press('Create plan');
    await screen.findByText('left to #/today');
    expect(onTakeOver.mock.calls[0]?.[1]?.input.request.fitness.results).toEqual([
      { distanceM: 10_000, timeS: 3000, date: '2026-10-04' },
    ]);
  });

  it('goes on from the distance the runner gives', async () => {
    renderTakeover();
    await chooseFile();
    press('No');
    follow(/Goes on from/);
    fireEvent.change(screen.getByLabelText('Weekly distance, km'), { target: { value: '18' } });
    await answered();
    expect(screen.getByRole('link', { name: /Goes on from 18\skm a week/ }).textContent).toMatch(
      /Your own answer/,
    );
  });

  it('offers to ease back in after a week off, on unless turned off', async () => {
    const early = (r: { date: string }) => r.date < '2026-12-19';
    const { plan } = takeoverOf();
    brings(
      takeoverOf({ workouts: plan?.workouts.filter(early) ?? [] }, { runs: RUNS.filter(early) }),
    );
    const { onTakeOver } = renderTakeover();
    await chooseFile();
    press('No');
    const ease = screen.getByRole<HTMLInputElement>('switch', { name: 'Ease back in' });
    expect(ease.checked).toBe(true);
    fireEvent.click(ease);
    expect(ease.checked).toBe(false);
    press('Create plan');
    await screen.findByText('left to #/today');
    expect(onTakeOver.mock.calls[0]?.[1]?.input.easeBack).toBe(false);
  });

  it('names a refusal with the way to change it, and the runs can still come in', async () => {
    brings(takeoverOf({ race: { date: '2028-12-01', distance: '10k', elevation: 'flat' } }));
    const { onTakeOver } = renderTakeover();
    await chooseFile();
    press('No');
    expect(screen.getByRole('alert').textContent).toMatch(/too far away/);
    expect(screen.getByRole('link', { name: 'Change the race' }));
    expect(isDisabled(button('Create plan'))).toBe(true);
    press('Only add my runs');
    await screen.findByText('left to #/today');
    expect(onTakeOver.mock.calls[0]?.[1]).toBeUndefined();
  });

  it.each([
    ['noRoom', /nothing was added/],
    ['failed', /won't be added twice/],
  ] as const)('stays with what to do when saving gives %s', async (kind, words) => {
    renderTakeover({ save: async () => ({ kind }) });
    await chooseFile();
    press('No');
    press('Create plan');
    expect((await screen.findByRole('alert')).textContent).toMatch(words);
    expect(isDisabled(button('Create plan'))).toBe(false);
    expect(loadDraft(readStorage)?.takeover?.source).toBe('order-1');
  });

  it('speaks German and miles', async () => {
    renderTakeover({ language: 'de', doc: docWith({ unit: 'mi' }) });
    await chooseFile('ZIP-Datei wählen');
    expect(screen.getByRole('link', { name: /^Weiter ab [\d,]+\smi pro Woche/ }));
  });

  it('takes the unit of the file when none was chosen here', async () => {
    brings(takeoverOf({}, { unit: 'mi' }));
    const { onTakeOver } = renderTakeover();
    await chooseFile();
    press('No');
    expect(screen.getByRole('link', { name: /Goes on from .*\smi a week/ }));
    press('Create plan');
    await screen.findByText('left to #/today');
    expect(onTakeOver.mock.calls[0]?.[1]?.unit).toBe('mi');
  });
});

describe('with a plan here', () => {
  it('asks before it replaces the plan, naming it and offering the export', async () => {
    const { onTakeOver } = renderTakeover({ doc: start(docWith()) });
    await chooseFile();
    press('Replace my plan');
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByText(/moves to Past plans/));
    expect(sheet.queryByText(/lined up next/)).toBeNull();
    expect(onTakeOver).not.toHaveBeenCalled();
    fireEvent.click(sheet.getByRole('button', { name: 'Replace my plan' }));
    await screen.findByText('left to #/today');
    expect(onTakeOver).toHaveBeenCalledOnce();
  });

  it('says when the lined-up plan goes too', async () => {
    const doc = start(docWith());
    const { chain } = doc;
    if (!chain) throw new Error('No plan');
    const lined = { ...fixturePlans.benchmark.request, startDate: '2027-01-11' };
    renderTakeover({ doc: { ...doc, chain: { ...chain, lined } } });
    await chooseFile();
    press('Replace my plan');
    expect(within(screen.getByRole('dialog')).getByText(/lined up next is removed/));
  });

  it('asks only about the lined-up plan behind the easy weeks after a race', async () => {
    const doc = start(docWith());
    const { chain } = doc;
    if (!chain) throw new Error('No plan');
    const lined = { ...fixturePlans.benchmark.request, startDate: '2027-01-11' };
    renderTakeover({ doc: { ...doc, chain: { ...chain, fallback: true, lined } } });
    await chooseFile();
    press('Create plan');
    expect(screen.getByRole('dialog', { name: 'Remove your next plan?' }));
  });

  it('does not ask for the easy weeks after a race, which are not a plan the runner made', async () => {
    const doc = start(docWith());
    const { chain } = doc;
    if (!chain) throw new Error('No plan');
    const { onTakeOver } = renderTakeover({ doc: { ...doc, chain: { ...chain, fallback: true } } });
    await chooseFile();
    press('Create plan');
    await screen.findByText('left to #/today');
    expect(onTakeOver).toHaveBeenCalledOnce();
  });

  it('updates the plan that came from the same one, without asking', async () => {
    const { onTakeOver } = renderTakeover({ doc: takenDoc() });
    await chooseFile();
    expect(screen.getByText(`${RUNS.length} workouts of this plan, as done`));
    press('Update my plan');
    await screen.findByText('left to #/today');
    expect(onTakeOver).toHaveBeenCalledOnce();
  });
});

describe('choosing the file again', () => {
  const again = async () => {
    act(() => pushHash('#/setup/import'));
    await chooseFile();
  };

  it('goes on after another kind of plan was picked in between', async () => {
    renderTakeover();
    await chooseFile();
    press('No');
    act(() => pushHash('#/setup/kind'));
    press(/^Build a base/);
    await again();
    expect(title()).toBe('Harbour Loop');
    press('No');
    expect(isDisabled(button('Create plan'))).toBe(false);
  });

  it('takes the newer result of a newer file, and keeps what the runner answered', async () => {
    const { onTakeOver } = renderTakeover();
    await chooseFile();
    press('No');
    follow(/runs a week/);
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Long run day' })).getByRole('button', {
        name: 'Thursday',
      }),
    );
    await answered();
    const latest = { distanceM: 5000, timeS: 1380, date: '2026-12-28' } as const;
    brings(takeoverOf({ results: [latest] }));
    await again();
    press('Create plan');
    await screen.findByText('left to #/today');
    const request = onTakeOver.mock.calls[0]?.[1]?.input.request;
    expect(request?.fitness.results).toEqual([latest]);
    expect(request?.runner.longRunDay).toBe('thu');
    expect(request?.runner.injuryHistory).toBe(false);
  });
});

describe('while it is saved', () => {
  const saving = async () => {
    let done: ((result: TakeoverSaved) => void) | undefined;
    const view = renderTakeover({
      save: () => new Promise<TakeoverSaved>((resolve) => (done = resolve)),
    });
    await chooseFile();
    press('No');
    press('Create plan');
    return { ...view, finish: (result: TakeoverSaved) => act(async () => done?.(result)) };
  };

  it('takes no other answer, and stays when the browser goes back', async () => {
    const { finish } = await saving();
    expect(
      screen.getByRole('list', { name: 'What comes in', hidden: true }).closest('[inert]'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull();
    expect(pressBack()).toBe(true);
    act(() => replaceHash('#/setup/kind'));
    expect(button('Adding your runs…'));
    await finish(SAVED);
    expect(screen.getByText('left to #/today'));
    expect(loadDraft(readStorage)).toBeUndefined();
  });

  it('tells on the review that it failed, also when the browser went back', async () => {
    const { finish } = await saving();
    act(() => replaceHash('#/setup/kind'));
    await finish({ kind: 'failed' });
    expect(screen.getByRole('alert').textContent).toMatch(/won't be added twice/);
    expect(window.location.hash).toBe('#/setup/review');
  });

  it('says why when the plan is refused only then', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderTakeover({
      save: async () => {
        throw new InvalidRequestError('race.date', 'is over');
      },
    });
    await chooseFile();
    press('No');
    press('Create plan');
    expect((await screen.findByRole('alert')).textContent).not.toMatch(/space/);
  });

  it('says that it is not all in when there is no room any more on the next try', async () => {
    let tries = 0;
    renderTakeover({ save: async () => ({ kind: tries++ === 0 ? 'failed' : 'noRoom' }) });
    await chooseFile();
    press('No');
    press('Create plan');
    await screen.findByRole('alert');
    press('Create plan');
    await waitFor(() => expect(tries).toBe(2));
    expect((await screen.findByRole('alert')).textContent).toMatch(/won't be added twice/);
  });
});

describe('a file without a plan to go on with', () => {
  it('sets up a new plan after the runs are in, when the old one is over', async () => {
    brings(takeoverOf({ status: 'over', race: { date: '2026-12-20', distance: '10k' } }));
    const { onTakeOver } = renderTakeover();
    await chooseFile();
    expect(title()).toBe('What comes in');
    expect(screen.getByText(/Your plan in Runna is over/));
    press('Add my runs and set up a plan');
    await waitFor(() => expect(window.location.hash).toBe('#/setup/kind'));
    expect(onTakeOver.mock.calls[0]?.[1]).toBeUndefined();
    await waitFor(() => expect(loadDraft(readStorage)?.week?.runsPerWeek).toBe(4));
  });

  it('counts a run once that also came in from elsewhere', async () => {
    brings(takeoverOf({ status: 'over', race: { date: '2026-12-20', distance: '10k' } }));
    const volume = async (doc: TrainingDocument) => {
      renderTakeover({ doc });
      await chooseFile();
      press('Add my runs and set up a plan');
      await waitFor(() => expect(window.location.hash).toBe('#/setup/kind'));
      const volumeKm = () => loadDraft(readStorage)?.fitness?.weeklyVolumeKm;
      await waitFor(() => expect(volumeKm()).toBeDefined());
      const km = volumeKm();
      cleanup();
      return km;
    };
    const copies = RUNS.map((r) => ({
      ...r,
      id: `health-${r.date}`,
      source: { bundleId: 'com.apple.health', app: 'Workout' },
      hasTrack: false,
      bests: [],
    }));
    const alone = await volume(docWith());
    expect(alone).toBeGreaterThan(0);
    expect(await volume(docWith({ runs: copies }))).toBe(alone);
  });

  it('keeps race and start of a plan that has not begun', async () => {
    brings(
      takeoverOf({
        status: 'ahead',
        start: '2027-01-04',
        race: { date: '2027-04-04', distance: '10k', elevation: 'flat' },
      }),
    );
    renderTakeover();
    await chooseFile();
    press('Add my runs and set up a plan');
    await waitFor(() => expect(window.location.hash).toBe('#/setup/you'));
    await waitFor(() =>
      expect(loadDraft(readStorage)).toMatchObject({ kind: 'race', startDate: '2027-01-04' }),
    );
  });

  it('adds only the runs beside a plan here', async () => {
    brings(takeoverOf(null));
    const { onTakeOver } = renderTakeover({ doc: start(docWith()) });
    await chooseFile();
    expect(screen.queryByRole('button', { name: 'Add my runs and set up a plan' })).toBeNull();
    press('Only add my runs');
    await screen.findByText('left to #/today');
    expect(onTakeOver).toHaveBeenCalledOnce();
  });
});

describe('closed halfway', () => {
  it('asks for the file again and keeps the answers', async () => {
    renderTakeover();
    await chooseFile();
    press('No');
    cleanup();
    renderTakeover({ hash: '#/setup/review' });
    await waitFor(() => expect(window.location.hash).toBe('#/setup/import'));
    expect(screen.getByText(/The answers you gave are still here/));
    await chooseFile();
    expect(isDisabled(button('Create plan'))).toBe(false);
  });

  it('starts anew with the file of another plan', async () => {
    renderTakeover();
    await chooseFile();
    press('No');
    cleanup();
    brings(takeoverOf({ sourceId: 'order-2' }));
    renderTakeover();
    await chooseFile();
    expect(isDisabled(button('Create plan'))).toBe(true);
  });

  it('forgets it when the runner sets up a plan of another kind instead', async () => {
    renderTakeover();
    await chooseFile();
    cleanup();
    renderTakeover({ hash: '#/setup/kind' });
    press('Continue');
    expect(loadDraft(readStorage)?.takeover).toBeUndefined();
    expect(window.location.hash).toBe('#/setup/race');
  });
});

it('keeps answers until Create, and stores nothing before', async () => {
  const { onTakeOver } = renderTakeover();
  await chooseFile();
  press('No');
  expect(Object.keys(localStorage)).toEqual(['plansays.setupDraft']);
  press('Close');
  expect(onTakeOver).not.toHaveBeenCalled();
  expect(loadDraft(readStorage)).toBeUndefined();
  expect(SAVED.kind).toBe('saved');
});
