import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { PlanRequest, RunSummary } from '@plansays/engine';
import { OFFERED } from '@plansays/text';
import type { Language } from '@plansays/text';
import { applyOperation, makeOperation } from '@plansays/training';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { runnerOn } from '../e2e/runnaExport';
import { makeExport } from '../../training/src/runna/makeExport.test-helpers';
import { namesIPhone } from '../../text/src/iPhoneWords.test-helpers';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LanguageProvider } from './components/LanguageProvider';
import { prepareDemo } from './demo/launch';
import exampleExport from './lib/export/example-export.json';
import { HR_KEY } from './lib/hrSetting';
import { ON_KEY, REMOVE_KEY } from './lib/calendar/sync';
import { BACKFILL_KEY } from './lib/import/backfill';
import { SENT_KEY } from './lib/openGym/sent';
import { PLAN_KEY } from './lib/planStore';
import type { Route } from './lib/route';
import { RUN_SUMMARIES_KEY } from './lib/runStore';
import { requestToDraft } from './lib/setup/draft';
import { DRAFT_KEY } from './lib/setup/storage';
import { readStorage, readWriteStorage } from './lib/storage';
import { STRENGTH_APP_KEY } from './lib/strengthAppStore';
import type { ConnectFlow } from './lib/sync/appSync';
import type { ConnectResult } from './lib/sync/connect';
import { SYNC_KEY } from './lib/sync/state';
import type { SyncState } from './lib/sync/types';
import { useLanguageSetting } from './lib/text';
import { loadTrainingDocument } from './lib/trainingStore';
import { NewerData, OldData } from './screens/OldData';
import { fixturePlans } from './test/plans';

const health = vi.hoisted(() => ({
  status: {
    phone: 'ready',
    connected: false,
    granted: [] as string[],
    waiting: 0,
    past: false,
    offersHistory: true,
    background: 'ask',
  } as object,
}));
const notice = vi.hoisted(() => ({
  status: { notifications: 'on', offered: true, found: false, phoneAsks: true },
}));
const calendarFails = vi.hoisted(() => ({ with: undefined as string | undefined }));
// Any call of an iPhone part throws
vi.mock('@plansays/capacitor-watch', () => ({
  WatchScheduler: {},
  LiveRun: {},
  // Health Connect is there, but not connected
  RunImport: {
    status: async () => ({ available: true, asked: false, historyAsked: false }),
    addListener: async () => ({ remove: async () => undefined }),
    finished: async () => undefined,
    historyCount: () => new Promise(() => undefined),
  },
  HealthConnect: {
    status: async () => health.status,
    connect: async () => health.status,
    allowBackground: async () => health.status,
  },
  CalendarSync: Object.fromEntries(
    ['status', 'requestAuthorization', 'replaceAll', 'remove'].map((name) => [
      name,
      async () => {
        const code = calendarFails.with;
        if (code === undefined || name === 'requestAuthorization')
          return { authorization: 'authorized' };
        if (name === 'status') return { authorization: 'denied' };
        throw Object.assign(new Error(code), { code });
      },
    ]),
  ),
  OpenLink: { open: async () => ({ opened: false }) },
  RunChecks: {
    status: async () => notice.status,
    setOffered: async () => undefined,
    setDays: async () => undefined,
    pausedUntil: async () => ({ until: 0 }),
    addListener: async () => ({ remove: async () => undefined }),
  },
  AppSettings: {
    region: async () => ({ region: 'IE' }),
    setLanguage: async () => undefined,
    setTheme: async () => undefined,
    tap: async () => undefined,
  },
}));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    },
  };
});
const keys = vi.hoisted(() => new Map<string | undefined, string>());
vi.mock('./lib/sync/serverConnect', () => ({
  ServerConnect: {
    getKey: async ({ of }: { of?: string } = {}) => (keys.has(of) ? { key: keys.get(of) } : {}),
    setKey: async () => undefined,
    deleteKey: async () => undefined,
  },
}));
const flow = vi.hoisted(() => ({ answer: undefined as unknown }));
vi.mock('./lib/sync/appSync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./lib/sync/appSync')>();
  const connect = async () => flow.answer as ConnectResult;
  const connectFlow: ConnectFlow = {
    connect,
    finishChoice: connect,
    abandonChoice: async () => undefined,
    resumeChoice: async () => undefined,
  };
  return { ...actual, appConnectFlow: () => () => connectFlow };
});

const TODAY = '2026-12-11';
const runner = runnerOn(TODAY);
const runnaExport = new File(
  [makeExport({ orders: [runner.order()], activities: runner.runs })],
  'export.zip',
);
const EASY = '2026-12-11-run-1';
const TEMPO = '2026-12-13-run-1';
const RACE = '2027-01-10-race-1';
const RUN = 'apple-run';
const ADDRESS = 'https://run.example.com';

// The runner of the demo, with a run that Apple's app recorded and a server brought here
let example: Record<string, string>;
const store = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const stored = <T,>(key: string) => JSON.parse(localStorage.getItem(key) ?? 'null') as T;

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00`) });
  await prepareDemo(TODAY, 'test');
  const runs = stored<RunSummary[]>(RUN_SUMMARIES_KEY);
  const last = runs.at(-1);
  if (last === undefined) throw new Error('The example has no runs');
  store(RUN_SUMMARIES_KEY, [
    ...runs,
    {
      ...last,
      planned: undefined,
      id: RUN,
      date: TODAY,
      start: `${TODAY}T07:00:00.000Z`,
      end: `${TODAY}T08:35:00.000Z`,
      source: { bundleId: 'com.apple.health.1' },
    },
  ]);
  example = { ...localStorage };
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00`) });
  localStorage.clear();
  for (const [key, value] of Object.entries(example)) localStorage.setItem(key, value);
  window.plansaysSkipWelcome = true;
  vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('offline')));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  keys.clear();
  flow.answer = undefined;
  notice.status = { notifications: 'on', offered: true, found: false, phoneAsks: true };
  calendarFails.with = undefined;
  health.status = notConnected;
  delete window.plansaysSkipWelcome;
});

let choose: (language: Language) => void;
const Chooser = () => {
  const { choose: chosen } = useLanguageSetting();
  choose = chosen;
  return null;
};

// All that a runner sees or hears: the text and what a screen reader says
const saidBy = (root: Element): string[] =>
  [...root.querySelectorAll('*')]
    .flatMap((element) => [
      ...[...element.childNodes]
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.nodeValue),
      ...['aria-label', 'title', 'placeholder', 'alt'].map((name) => element.getAttribute(name)),
    ])
    .filter((text): text is string => text !== null && text.trim() !== '');

type Stop = {
  // Changes what is stored before the app opens
  seed?: () => void;
  // In English, one after the other: the names of the buttons, in the open sheet when there is one
  press?: readonly (string | RegExp)[];
  // What the page then shows, or the sheet over it, so that no stop ends somewhere else
  shows: string | RegExp;
  now?: string; // the day, when it is not TODAY
  app?: Partial<ComponentProps<typeof App>>;
  page?: ReactNode; // in place of the app
  file?: unknown; // picked for a restore, or as it is when it is a file
  afterFile?: string; // the button to press once the file is read
  address?: string; // typed into the sheet of a server
};

const press = async (name: string | RegExp) => {
  const sheet = screen.queryByRole('dialog');
  const button = await (sheet ? within(sheet) : screen).findByRole('button', { name });
  await act(async () => void fireEvent.click(button));
};

async function visit(hash: string, stop: Stop) {
  if (stop.now !== undefined) vi.setSystemTime(new Date(`${stop.now}T12:00:00`));
  stop.seed?.();
  window.location.hash = `#${hash}`;
  render(
    <LanguageProvider region="IE">
      <Chooser />
      {stop.page ?? <App {...stop.app} />}
    </LanguageProvider>,
  );
  await act(async () => {});
  for (const name of stop.press ?? []) await press(name);
  if (stop.address !== undefined) {
    fireEvent.change(screen.getByLabelText('Server address'), { target: { value: stop.address } });
    await press('Continue');
  }
  if (stop.file !== undefined) {
    const input = document.querySelector('input[type=file]');
    if (input === null) throw new Error('No field for a file');
    const file =
      stop.file instanceof File
        ? stop.file
        : new File([JSON.stringify(stop.file)], 'plansays.json');
    fireEvent.change(input, { target: { files: [file] } });
  }
  if (stop.afterFile !== undefined) await press(stop.afterFile);
  await waitFor(() => {
    const shown = screen.queryByRole('dialog') ?? document.body;
    expect(saidBy(shown).join(' ')).toMatch(stop.shows);
  });
}

function wrongTexts(): string[] {
  return OFFERED.flatMap((language) => {
    act(() => choose(language));
    expect(document.documentElement.lang).toBe(language);
    return saidBy(document.body)
      .filter((text) => namesIPhone(language, text))
      .map((text) => `${language}: ${text}`);
  });
}

const at = (path: string, date = TODAY) => `${path}?date=${date}`;
const workout = (id: string) => at(`/workout/${id}`);

// Answered to the end, with the dates that a copied request leaves out
const draft = (request: PlanRequest) => () => {
  const { race: goal, fitness, ...answers } = requestToDraft(request);
  store(DRAFT_KEY, {
    ...answers,
    ...(goal && { race: { ...goal, date: '2027-03-14' } }),
    fitness: { ...fitness, result: 'none' },
    startDate: '2026-12-14',
  });
};
const race = fixturePlans.benchmark.request;
const setup = (request: PlanRequest, shows: string | RegExp): Stop => ({
  seed: draft(request),
  shows,
});

const doc = () => loadTrainingDocument(readWriteStorage, TODAY).doc;
const connection = { address: ADDRESS, account: 'anna', generation: 'gen-1' };
const connected = (state: Partial<SyncState> = {}) => {
  keys.set(undefined, 'device-key');
  store(SYNC_KEY, { connection, confirmed: { version: 1, doc: doc() }, queue: [], ...state });
};
const move = (sessionId: string, toDate: string, fromDate: string) =>
  makeOperation(
    {
      op: 'moveSession',
      args: { sessionId, toDate },
      entry: { id: sessionId, note: { kind: 'move', session: 'easy', fromDate, toDate } },
    },
    { today: TODAY, at: `${TODAY}T09:00:00.000Z` },
    [],
  );
const waitsForCheck = () => {
  const operation = move('2026-12-22-run-1', '2026-12-24', '2026-12-22');
  const before = doc();
  connected({
    confirmed: { version: 5, doc: before },
    queue: [{ id: 'q1', base: 3, operation, expect: 'seen' }],
    hold: {
      kind: 'recheck',
      id: 'q1',
      version: 5,
      document: applyOperation(before, operation).doc,
    },
  });
};
const intervals = () => store('plansays.intervals', { name: 'Anna', settings: true });
const runsAllowed = () => {
  store('plansays.intervals', { name: 'Anna', settings: true, runsSince: TODAY });
  keys.set('intervals', JSON.stringify({ kind: 'token', value: 'a-token' }));
};
const withNotice =
  (notifications: 'ask' | 'off', offered = true) =>
  () => {
    runsAllowed();
    notice.status = { notifications, offered, found: false, phoneAsks: true };
  };
const notConnected = {
  ...{ phone: 'ready', connected: false, granted: [], waiting: 0 },
  ...{ past: false, offersHistory: true, background: 'ask' },
};
const healthIs = (over: object) => () => void (health.status = { ...notConnected, ...over });
const healthOn = (granted: string[], waiting = 0) =>
  healthIs({ connected: true, granted: ['runs', ...granted], since: TODAY, waiting });
const withHealthNotice =
  (notifications: 'on' | 'ask', background: string, offered = true) =>
  () => {
    healthOn(ALL_PARTS)();
    health.status = { ...health.status, background };
    notice.status = { notifications, offered, found: false, phoneAsks: true };
  };
const ALL_PARTS = ['distance', 'heartRate', 'speed', 'elevation'];
// The past runs asked for, and read as far as this
const healthPast =
  (progress?: { read: number; total: number }, granted: string[] = []) =>
  () => {
    healthOn(ALL_PARTS)();
    health.status = { ...health.status, granted: [...ALL_PARTS, ...granted], past: true };
    if (progress === undefined) return;
    localStorage.setItem(
      BACKFILL_KEY,
      JSON.stringify({ before: '2026-07-01T00:00:00Z', excluding: [], ...progress, done: true }),
    );
  };
// The newest entry of the list is all that Garmin leaves
const garminClosed = () => {
  runsAllowed();
  const left = { id: 'i1', start_date_local: `${TODAY}T07:00:00`, source: 'GARMIN_CONNECT' };
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/activities') ? Response.json([left]) : Promise.reject(new TypeError('offline')),
  );
};
// The switch on, or off with the calendar still to be removed
const calendarIs = (key: typeof ON_KEY | typeof REMOVE_KEY, code?: string) => () => {
  quiet();
  localStorage.setItem(key, '1');
  calendarFails.with = code;
};
const noPlan = () => localStorage.clear();
const withOpenGym = () => store(STRENGTH_APP_KEY, { app: 'openGym', experience: 'some' });
const firstLaunch = () => {
  localStorage.clear();
  delete window.plansaysSkipWelcome;
};
const bothHaveTraining = () => {
  const side = { plan: { request: race, unit: 'km' }, runs: 12, training: true };
  flow.answer = { kind: 'choose', phone: side, server: side };
};

// Every page of the app; a new one doesn't compile until it is here
const PAGES: Record<Route['name'], Record<string, Stop>> = {
  today: {
    [at('/today')]: { shows: 'Add an activity' },
    [at('/today', '2026-12-09')]: { shows: 'Long run' },
    [at('/today', '2027-01-10')]: { shows: 'Race' },
    [at('/today', '2028-01-01')]: { shows: 'Go to plan start' },
  },
  plan: { [at('/plan')]: { shows: 'More ways to adjust' } },
  weeks: { [at('/weeks')]: { shows: 'All weeks' } },
  plans: { [at('/plans')]: { shows: 'Set up next plan' } },
  paces: { [at('/paces')]: { shows: 'Notes on your plan' } },
  changes: { [at('/changes')]: { shows: 'Changes' } },
  openGym: {
    [at('/opengym')]: { shows: 'Use openGym' },
    [at('/opengym?chosen')]: { seed: withOpenGym, shows: 'Add to my routines' },
    [at('/opengym?missing')]: {
      seed: withOpenGym,
      press: [/^PSR Full Body \d/],
      shows: 'Get it at opengym.ch',
    },
  },
  insights: { [at('/insights')]: { shows: 'Pace check' } },
  activity: { [at('/activity')]: { shows: 'This counts every run since' } },
  activities: { [at('/activities')]: { shows: 'All activities' } },
  zones: {
    [at('/zones')]: { shows: 'Set by you.' },
    [at('/zones?none')]: { seed: () => localStorage.removeItem(HR_KEY), shows: 'Birth date' },
    [at('/zones?age')]: {
      seed: () => store(HR_KEY, { birthDate: '1990-05-01' }),
      shows: 'From your age',
    },
  },
  fitness: { [at('/fitness')]: { shows: 'What changed it' } },
  records: { [at('/records')]: { shows: 'Longest run' } },
  settings: { [at('/settings')]: { shows: 'Your server' } },
  settingsCalendar: {
    [at('/settings/calendar')]: { shows: 'It stays on this phone' },
    [at('/settings/calendar?server')]: {
      seed: () => connected(),
      shows: "use your server's calendar link",
    },
    [at('/settings/calendar?on')]: {
      seed: calendarIs(ON_KEY),
      shows: 'before you uninstall the app',
    },
    [at('/settings/calendar?denied')]: {
      seed: calendarIs(ON_KEY, 'notAuthorized'),
      shows: 'Allow Calendar for the app',
    },
    [at('/settings/calendar?failed')]: {
      seed: calendarIs(ON_KEY, 'failed'),
      shows: "Couldn't update the calendar",
    },
    [at('/settings/calendar?gone')]: {
      seed: calendarIs(ON_KEY, 'calendarGone'),
      shows: "can't find its calendar",
    },
    [at('/settings/calendar?left')]: {
      seed: calendarIs(REMOVE_KEY, 'notAuthorized'),
      shows: 'Check in Android',
    },
    [at('/settings/calendar?leftFailed')]: {
      seed: calendarIs(REMOVE_KEY, 'failed'),
      shows: "Couldn't remove your sessions",
    },
  },
  settingsGarmin: {
    [at('/settings/garmin')]: { shows: 'Link your watch at intervals.icu' },
    [at('/settings/garmin?ended')]: { seed: intervals, shows: 'Access ended' },
    [at('/settings/garmin?runs')]: { seed: intervals, shows: 'Get your finished runs' },
    [at('/settings/garmin?closed')]: {
      seed: garminClosed,
      shows: 'Connect Health Connect in Settings',
    },
    [at('/settings/garmin?closed&on')]: {
      seed: () => {
        garminClosed();
        healthOn(ALL_PARTS)();
      },
      shows: 'Health Connect is connected',
    },
    [at('/settings/garmin?notice')]: { seed: runsAllowed, shows: 'Notification after a run' },
    [at('/settings/garmin?ask')]: {
      seed: withNotice('ask'),
      shows: 'Get a notification after a run',
    },
    [at('/settings/garmin?refused')]: {
      seed: withNotice('off'),
      shows: 'Notifications are off',
    },
  },
  // No Apple Watch, so it leads to Today
  live: { [at('/live')]: { shows: 'Add an activity' } },
  settingsHealth: {
    [at('/settings/health')]: { shows: 'Get your finished runs' },
    [at('/settings/health?none')]: {
      seed: healthIs({ phone: 'unavailable' }),
      shows: 'Not available on this phone',
    },
    [at('/settings/health?install')]: {
      seed: healthIs({ phone: 'install' }),
      shows: 'Install Health Connect',
    },
    [at('/settings/health?update')]: {
      seed: healthIs({ phone: 'update' }),
      shows: 'Update Health Connect',
    },
    [at('/settings/health?refused')]: {
      press: [/^Get your finished runs/, 'Continue'],
      shows: "Your runs weren't allowed",
    },
    [at('/settings/health?on')]: { seed: healthOn(ALL_PARTS), shows: 'Runs since' },
    [at('/settings/health?waiting')]: { seed: healthOn(ALL_PARTS, 1), shows: 'is waiting for' },
    [at('/settings/health?past')]: { seed: healthOn(ALL_PARTS), shows: 'Add your past runs' },
    [at('/settings/health?reading')]: { seed: healthPast(), shows: 'Adding your past runs' },
    [at('/settings/health?recent')]: {
      seed: healthPast({ read: 2, total: 2 }),
      shows: 'Access past data',
    },
    [at('/settings/health?month')]: {
      seed: () => {
        healthPast({ read: 2, total: 2 })();
        health.status = { ...health.status, offersHistory: false };
      },
      shows: 'on this phone only gives',
    },
    [at('/settings/health?done')]: {
      seed: healthPast({ read: 0, total: 0 }, ['history']),
      shows: 'No new past runs found',
    },
    [at('/settings/health?closed')]: {
      seed: withHealthNotice('ask', 'ask'),
      shows: 'Get a notification after a run',
    },
    [at('/settings/health?looks')]: {
      seed: withHealthNotice('on', 'on'),
      shows: 'also looks in Health Connect',
    },
    [at('/settings/health?opened')]: {
      seed: withHealthNotice('on', 'ask'),
      shows: 'Tap to let Plan Says Run also look',
    },
    [at('/settings/health?kept')]: {
      seed: withHealthNotice('on', 'ask'),
      press: [/^Only looks when you open it/],
      shows: 'Access data in the background',
    },
    [at('/settings/health?never')]: {
      seed: withHealthNotice('on', 'unavailable'),
      shows: "doesn't let Plan Says Run look",
    },
    [at('/settings/health?missing')]: { seed: healthOn(['speed']), shows: 'Not allowed: distance' },
  },
  settingsServer: {
    [at('/settings/server')]: { shows: 'Connect a server' },
    [at('/settings/server?on')]: { seed: () => connected(), shows: 'Syncs when Plan Says Run' },
  },
  settingsData: {
    [at('/settings/data')]: { shows: 'Delete my data' },
  },
  settingsDeveloper: { [at('/settings/developer')]: { shows: 'Developer' } },
  run: {
    [at(`/run/${RUN}`)]: { shows: /Source.*Workout/ },
    [at(`/run/demo-run-${TODAY}-44`)]: { shows: 'Long run' },
  },
  workout: {
    [workout(EASY)]: { shows: 'Where you run' },
    [workout('2026-12-09-run-1')]: { shows: 'View run' },
    [workout(TEMPO)]: { shows: 'Continuous tempo' },
    [workout('2026-12-13-strength-1')]: { shows: 'Strength' },
    [workout(RACE)]: { shows: 'Fitness today' },
    [workout('gone')]: { shows: "isn't in the current plan" },
  },
  next: { [at('/next')]: { shows: 'Recovery plan' } },
  past: { [at('/past/demo-base')]: { shows: 'Base plan' } },
  pastWorkout: { [at('/past/demo-base/workout/2026-09-23-run-1')]: { shows: 'Long run' } },
  setup: {
    '/setup/kind': { seed: noPlan, shows: 'Train for a race' },
    '/setup/race': setup(race, 'The race'),
    '/setup/base': setup(fixturePlans.baseOpenEnded.request, 'Build a base'),
    '/setup/recovery': setup(fixturePlans.recoveryAfterMarathon.request, 'Recover Which'),
    '/setup/you': setup(race, 'About you'),
    '/setup/week': setup(race, 'days'),
    '/setup/fitness': setup(race, 'result'),
    '/setup/runWalk': setup(fixturePlans.runWalkFirstTimer.request, 'minutes'),
    '/setup/start': setup(race, 'start'),
    '/setup/strength': setup(race, 'Strength'),
    '/setup/style': setup(race, 'style'),
    '/setup/preview': setup(race, 'Create plan'),
    '/setup/import': { shows: 'Choose the zip' },
  },
};

const adjust = (name: RegExp, shows: string | RegExp): Record<string, Stop> => ({
  [at('/plan')]: { press: ['More ways to adjust', name], shows },
});
const session = (name: RegExp, shows: string | RegExp): Record<string, Stop> => ({
  [workout(TEMPO)]: { press: ['More', name], shows },
});

// By the file that draws the sheet
const SHEETS: Record<string, Record<string, Stop>> = {
  AdjustSheet: { [at('/plan')]: { press: ['More ways to adjust'], shows: 'Tune-up race' } },
  EaseSheet: { [at('/plan')]: { press: ['Not feeling 100%'], shows: "If you're ill" } },
  AwaySheet: { [at('/plan')]: { press: ['Going away'], shows: "Will you run while you're away?" } },
  AltitudeSheet: adjust(/^At altitude/, 'Elevation in m'),
  TuneUpSheet: adjust(/^Tune-up/, 'Add a tune-up race'),
  ActivitySheet: { [at('/today')]: { press: ['Add an activity'], shows: 'Time in minutes' } },
  DaysSheet: adjust(/^Running days/, 'Change running days'),
  StyleSheet: adjust(/^Volume and difficulty/, 'Challenging'),
  RaceTimeSheet: adjust(/^Race time/, 'Update race time'),
  GoalTimeSheet: adjust(/^Goal time/, 'Your target for race day'),
  ChangePreview: {
    [at('/plan')]: { press: ['Not feeling 100%', 'Preview change'], shows: 'Apply' },
  },
  SessionSheet: {
    [workout('2026-12-15-run-1')]: { press: ['More'], shows: 'Change this session' },
  },
  MoveSheet: session(/^Move to another day/, 'Continuous tempo'),
  ShortenSheet: session(/^Shorten/, 'Length in km'),
  HeatSheet: session(/^Hot day/, 'Temperature'),
  StartTimeSheet: session(/^Start time/, 'Remove the time'),
  LogSheet: { [workout(EASY)]: { press: ['Log run'], shows: 'Where you ran' } },
  LinkSheet: { [workout(EASY)]: { press: ['Link a run'], shows: 'Link a run' } },
  RunScreen: {
    [at(`/run/${RUN}`)]: { press: ['Delete run'], shows: 'Delete this run?' },
    [at(`/run/demo-run-${TODAY}-44`)]: { press: [/link/i], shows: 'Unlink this run?' },
  },
  RaceResultSheet: {
    [at('/today', '2027-01-11')]: {
      now: '2027-01-11',
      press: [/result/i],
      shows: 'Your race result',
    },
  },
  ReplaceSheet: {
    '/setup/preview': { seed: draft(race), press: ['Create plan'], shows: 'Start a new plan?' },
  },
  UnitSheet: { [at('/settings')]: { press: ['miles'], shows: 'Plan in miles too?' } },
  LanguageSheet: { [at('/settings')]: { press: [/^Language/], shows: 'Same as phone' } },
  SettingsGarmin: {
    [at('/settings/garmin')]: {
      seed: intervals,
      press: ['Disconnect'],
      shows: 'Disconnect intervals.icu?',
    },
  },
  SettingsHealth: {
    [at('/settings/health')]: {
      seed: healthOn(ALL_PARTS),
      press: ['Disconnect'],
      shows: 'Disconnect Health Connect?',
    },
  },
  HealthConnectSheet: {
    [at('/settings/health')]: {
      press: [/^Get your finished runs/],
      shows: 'Android asks next',
    },
    '/': { seed: firstLaunch, press: ['Connect Health Connect'], shows: 'Android asks next' },
  },
  RunNoticeSheet: {
    [at('/today')]: { seed: withNotice('ask', false), shows: 'Know when your run is in' },
    [at('/today?health')]: {
      seed: withHealthNotice('ask', 'ask', false),
      shows: 'Android asks two things next',
    },
    [at('/settings/health')]: {
      seed: () => {
        withHealthNotice('ask', 'ask')();
        notice.status = { ...notice.status, phoneAsks: false };
      },
      press: [/^Get a notification/],
      shows: 'Android asks next whether',
    },
  },
  ConnectSheet: {
    [at('/settings/server')]: { press: [/^Connect a server/], shows: 'Server address' },
    [at('/settings/server?failed')]: {
      press: [/^Connect a server/],
      seed: () => (flow.answer = { kind: 'failed', problem: 'offline' }),
      address: ADDRESS,
      shows: 'Check your connection',
    },
    [at('/settings/server?refused')]: {
      press: [/^Connect a server/],
      seed: () => (flow.answer = { kind: 'failed', problem: 'noLocalNetwork' }),
      address: ADDRESS,
      shows: 'Allow Nearby devices',
    },
  },
  KeepWhichSheet: {
    [at('/settings/server')]: {
      press: [/^Connect a server/],
      seed: bothHaveTraining,
      address: ADDRESS,
      shows: "The one you don't keep",
    },
  },
  DisconnectSheet: {
    [at('/settings/server')]: {
      seed: () => connected(),
      press: ['Disconnect'],
      shows: 'Disconnect from',
    },
  },
  RecheckCard: {
    [at('/today')]: { seed: waitsForCheck, press: ['Check a change again'], shows: 'Drop it' },
  },
  TakeoverSheet: {
    '/setup/import': {
      file: runnaExport,
      afterFile: 'Replace my plan',
      shows: 'It moves to Past plans',
    },
  },
  OpenGymSheets: {
    [at('/opengym')]: {
      seed: withOpenGym,
      press: [/^Lifting experience/],
      shows: 'No session of your plan changes',
    },
    [at('/opengym?checklist')]: {
      seed: withOpenGym,
      press: ['Go back to the checklist'],
      shows: 'The workouts stay in openGym',
    },
    [at('/opengym?changed')]: {
      seed: () => {
        withOpenGym();
        store(SENT_KEY, { full: { name: 'PSR Full Body', print: '', date: TODAY } });
      },
      press: ['PSR Full Body Changed'],
      shows: 'Delete the old one in openGym first',
    },
  },
  RestoreSheet: { [at('/settings/data')]: { file: exampleExport, shows: /\d added/ } },
  DeleteSheet: {
    [at('/settings/data')]: { press: ['Delete my data'], shows: 'Not deleted' },
    [at('/settings/data?calendar')]: {
      seed: calendarIs(ON_KEY),
      press: ['Delete my data'],
      shows: 'added to its calendar',
    },
  },
  WelcomeHowAndroid: {
    '/': { seed: firstLaunch, press: ['Connect your watch'], shows: 'Link your watch' },
  },
};

// The pages in place of the app or before it, and what stands above every page
const Broken = (): ReactNode => {
  throw new Error('broken');
};
const quiet = () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
};
const OTHERS: Record<string, Stop> = {
  'the first launch, page 1': { seed: firstLaunch, shows: 'How Plan Says Run works' },
  'the first launch, page 1, with Health Connect connected': {
    seed: () => {
      firstLaunch();
      healthOn(ALL_PARTS)();
    },
    shows: 'Health Connect is connected',
  },
  'the first launch, page 1, without Health Connect': {
    seed: () => {
      firstLaunch();
      healthIs({ phone: 'unavailable' })();
    },
    shows: 'Mark it as done',
  },
  'the first launch, page 2': {
    seed: firstLaunch,
    press: ['Not now'],
    shows: 'Where should your training live?',
  },
  'no plan': { seed: noPlan, shows: 'Start a plan' },
  'after a delete': { seed: noPlan, app: { wiped: 'done' }, shows: 'Your data is deleted' },
  'after a delete that left the calendar': {
    seed: () => {
      noPlan();
      calendarIs(REMOVE_KEY, 'notAuthorized')();
    },
    app: { wiped: 'doneExceptCalendar' },
    shows: 'The calendar with your sessions may still be there',
  },
  'a delete that failed': { app: { wiped: 'failed' }, shows: "Couldn't finish deleting" },
  'files that could not be read': {
    seed: () => vi.spyOn(readStorage, 'loaded').mockReturnValue(false),
    shows: "Some of your saved data couldn't be read",
  },
  'a plan that could not be read': {
    seed: () => {
      quiet();
      localStorage.setItem(PLAN_KEY, 'garbage');
    },
    shows: "Your saved plan couldn't be read",
  },
  'a calendar that is not updated': {
    seed: calendarIs(ON_KEY, 'notAuthorized'),
    shows: "The calendar isn't being updated",
  },
  'runs that do not reach the watch': { seed: intervals, shows: "aren't reaching your watch" },
  'data of an earlier version': { page: <OldData />, shows: 'earlier Plan Says Run' },
  'data of an earlier version, deleted': {
    page: <OldData />,
    press: ['Delete and set up again'],
    shows: 'Not deleted',
  },
  'data of a newer version': { page: <NewerData />, shows: 'newer Plan Says Run' },
  'a page that broke': {
    seed: quiet,
    page: (
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>
    ),
    shows: 'Something went wrong',
  },
};

const stopsOf = (all: Record<string, Record<string, Stop>>) =>
  Object.entries(all).flatMap(([name, stops]) =>
    Object.entries(stops).map(([hash, stop]) => [name, hash, stop] as const),
  );

it.each(stopsOf(PAGES))('names no iPhone on the page %s at %s', async (_, hash, stop) => {
  await visit(hash, stop);
  expect(wrongTexts()).toEqual([]);
});

it.each(stopsOf(SHEETS))('names no iPhone in the sheet of %s at %s', async (_, hash, stop) => {
  await visit(hash, stop);
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(wrongTexts()).toEqual([]);
});

it.each(Object.entries(OTHERS))('names no iPhone on Android: %s', async (_, stop) => {
  await visit(at('/today'), stop);
  expect(wrongTexts()).toEqual([]);
});

it('opens every sheet that Android has', () => {
  const sources: Record<string, string> = import.meta.glob('./{components,screens}/**/*.tsx', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  const drawing = Object.entries(sources)
    .filter(([path, source]) => !path.includes('.test.') && /<(SheetForm|Sheet)\b/.test(source))
    .map(([path]) => path.replace(/^.*\/|\.tsx$/g, ''));
  // SheetForm: the frame of the others. DemoSheet: the browser demo. Settings: what Health may read
  const notHere = [
    'SheetForm',
    'DemoSheet',
    'Settings',
    'WatchPermissionSheet',
    'WelcomeHowIPhone',
  ];
  expect(drawing.filter((name) => !notHere.includes(name)).sort()).toEqual(
    Object.keys(SHEETS).sort(),
  );
});
