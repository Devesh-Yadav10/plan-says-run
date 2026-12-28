import { metresPer, pacedReps, watchWorkout } from '@plansays/engine';
import { textFor } from '@plansays/text';
import type { Page } from '@playwright/test';
import { recorded } from '../src/test/laps';
import { expect, test } from './test';
import { DATA, expectFits, hard, open, seed, setTextSize, workout } from './textFit';

test.use({ timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });
// In the middle of the plan
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date('2026-12-15T12:00:00+01:00')));

// The app as on a phone that holds these files and this key
const asPhone = (
  page: Page,
  platform: 'ios' | 'android',
  language: string,
  data: Record<string, unknown>,
  key?: string,
) =>
  page.addInitScript(
    ({ platform, spoken, stored, key }) => {
      const files = new Map(stored);
      const keychain = { key };
      type Options = { path?: string; data?: string; from?: string; to?: string; key?: string };
      const missing = () => Object.assign(new Error('missing'), { code: 'OS-PLUG-FILE-0008' });
      const read = (path = '') => {
        const data = files.get(path);
        if (data === undefined) throw missing();
        return data;
      };
      const does: Record<string, (o: Options) => unknown> = {
        readFile: ({ path }) => ({ data: read(path) }),
        readdir: ({ path }) => ({
          files: [...files.keys()]
            .filter((f) => f.startsWith(`${path}/`))
            .map((f) => ({ name: f.slice(`${path}/`.length) })),
        }),
        writeFile: async ({ path = '', data = '' }) => {
          // As slow as on a phone, so that a page can't read a track too soon unnoticed
          if (path.startsWith('plansays-tracks/')) await new Promise((r) => setTimeout(r, 200));
          files.set(path, data);
        },
        rename: ({ from = '', to = '' }) => {
          files.set(to, read(from));
          files.delete(from);
        },
        deleteFile: ({ path = '' }) => {
          read(path);
          files.delete(path);
        },
        getKey: () => (keychain.key === undefined ? {} : { key: keychain.key }),
        setKey: ({ key }) => void (keychain.key = key),
        deleteKey: () => void (keychain.key = undefined),
      };
      const plugins = {
        AppSettings: ['region', 'setLanguage', 'setStatusBar'],
        Filesystem: ['readFile', 'readdir', 'writeFile', 'rename', 'deleteFile'],
        ServerConnect: ['getKey', 'setKey', 'deleteKey', 'signIn'],
      };
      Object.assign(window, {
        keychain,
        files,
        plansaysSkipWelcome: platform === 'ios',
        plansaysPhone: { languages: [spoken] },
        CapacitorCustomPlatform: { name: platform, plugins: {} },
        Capacitor: {
          nativePromise: async (_plugin: string, method: string, options: Options) =>
            does[method]?.(options) ?? {},
          PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
            name,
            methods: methods.map((method) => ({ name: method, rtype: 'promise' })),
          })),
        },
      });
    },
    {
      platform,
      spoken: language,
      stored: Object.entries(data).map(([name, value]): [string, string] => [
        `plansays/${name}.json`,
        typeof value === 'string' ? value : JSON.stringify(value),
      ]),
      key,
    },
  );

type Event = { id: number; start_date_local: string; name: string; [field: string]: unknown };

// A sample at the end of each lap
function streamsOf(laps: readonly Lap[]) {
  const [time, distance] = [[0], [0]];
  for (const lap of laps) {
    time.push((time.at(-1) ?? 0) + lap.elapsed_time);
    distance.push((distance.at(-1) ?? 0) + lap.distance);
  }
  return [
    { type: 'time', data: time },
    { type: 'distance', data: distance },
    { type: 'heartrate', data: time.map(() => 150) },
  ];
}

type Lap = { elapsed_time: number; moving_time: number; distance: number };
type Activity = { id: string; source: string; [field: string]: unknown };

// A stand-in for intervals.icu that keeps its calendar, with a workout of the runner's own, and has the
// activities it is given, newest first. laps: those of every activity. onPage: before each page of past
// runs is answered, with its number
async function intervals(page: Page) {
  const site = {
    events: [
      { id: 1, start_date_local: '2026-12-16T00:00:00', name: 'Yoga', type: 'Yoga' },
    ] as Event[],
    status: 200,
    garmin: true,
    upload: true,
    threshold: null as number | null,
    authorization: undefined as string | undefined,
    activities: [] as Activity[],
    laps: [] as readonly Lap[],
    runsStatus: 200, // of what is asked about activities
    detailsStatus: 200 as number | 'offline', // of the laps and curves of one
    onDetails: undefined as (() => Promise<void>) | undefined, // before they are answered
    asked: [] as string[], // about activities
    pages: [] as string[], // of past runs: the newest time asked for
    onPage: undefined as ((page: number) => Promise<void> | void) | undefined,
  };
  let next = 100;
  await page.route('https://intervals.icu/**', async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*, authorization, content-type',
      'access-control-allow-methods': '*',
    };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    site.authorization = request.headers()['authorization'];
    const answer = (json: unknown) => route.fulfill({ status: 200, headers, json });
    if (site.status !== 200) return route.fulfill({ status: site.status, headers, json: {} });
    if (/\/activit(y|ies)\b/.test(pathname)) {
      site.asked.push(request.url());
      const [oldest = '', newest = ''] = ['oldest', 'newest'].map((n) => searchParams.get(n) ?? '');
      const limit = searchParams.get('limit');
      if (limit !== null) {
        site.pages.push(newest);
        await site.onPage?.(site.pages.length);
      }
      if (site.runsStatus !== 200)
        return route.fulfill({ status: site.runsStatus, headers, json: {} });
      if (pathname.endsWith('/activities')) {
        const listed = site.activities.filter(({ start_date_local: start }) => {
          const day = String(start).slice(0, 10);
          return day >= oldest && day <= newest.slice(0, 10);
        });
        return answer(listed.slice(0, limit === null ? undefined : Number(limit)));
      }
      await site.onDetails?.();
      if (site.detailsStatus === 'offline') return route.abort();
      if (site.detailsStatus !== 200)
        return route.fulfill({ status: site.detailsStatus, headers, json: {} });
      if (pathname.endsWith('/intervals')) return answer({ icu_intervals: site.laps });
      return answer(streamsOf(site.laps));
    }
    if (pathname.endsWith('/connections')) {
      return answer({
        garmin_training_connected: site.garmin,
        coros_connected: false,
        suunto_connected: false,
      });
    }
    if (pathname.endsWith('/sport-settings/Run')) {
      site.threshold = (request.postDataJSON() as { threshold_pace: number }).threshold_pace;
      return answer({});
    }
    if (pathname.endsWith('/events')) return answer(site.events);
    if (pathname.endsWith('/events/bulk')) {
      for (const sent of request.postDataJSON() as Event[]) {
        const there = site.events.find((e) => e['external_id'] === sent['external_id']);
        if (there) Object.assign(there, sent);
        else site.events.push({ ...sent, id: next++ });
      }
      return answer([]);
    }
    if (pathname.endsWith('/events/bulk-delete')) {
      const gone = (request.postDataJSON() as Event[]).map(({ id }) => id);
      site.events = site.events.filter((e) => !gone.includes(e.id));
      return answer({});
    }
    return answer({
      icu_garmin_upload_workouts: site.upload,
      coros_upload_workouts: false,
      suunto_upload_workouts: false,
      sportSettings: [{ types: ['Run'], threshold_pace: site.threshold }],
    });
  });
  return site;
}

async function comeBackAfter(page: Page, minutes: number) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.setFixedTime(now + minutes * 60_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}
// Long enough to look again when all was fine
const comeBack = (page: Page) => comeBackAfter(page, 61);
// Long enough for Garmin to have taken or refused what was sent
const laterOn = (page: Page) => comeBackAfter(page, 5);
const goTo = (page: Page, path: string) =>
  page.evaluate((hash) => void (location.hash = hash), `#${path}`);
const heldKey = (page: Page) =>
  page.evaluate(() => (window as unknown as { keychain: { key?: string } }).keychain.key);

test('planned runs go to intervals.icu and leave it again on disconnect', async ({ page }) => {
  const site = await intervals(page);
  await asPhone(page, 'ios', 'en', DATA);
  await open(page, '/settings/developer');
  await page.getByLabel('intervals.icu API key').fill('a-test-key');
  await page.getByRole('button', { name: 'Connect with this key' }).click();
  await goTo(page, '/settings/garmin');
  await expect(page.getByText('Checking whether they reach your watch…')).toBeVisible();
  await laterOn(page);
  await expect(page.getByText('Up to date')).toBeVisible();

  const sent = site.events.filter((e) => e['external_id'] !== undefined);
  expect(sent.length).toBeGreaterThan(3);
  await expect(page.getByText(`${sent.length} runs sent`)).toBeVisible();
  expect(sent.every((e) => String(e['external_id']).startsWith('plansays:'))).toBe(true);
  expect(site.threshold).toBeGreaterThan(2);
  expect(site.authorization).toBe(`Basic ${btoa('API_KEY:a-test-key')}`);

  // Refused twice: it is sent once more, and then the page says so
  const refused = sent[1];
  if (!refused) throw new Error('nothing sent');
  refused['push_errors'] = [{ service: 'GARMIN' }];
  await comeBack(page);
  await laterOn(page);
  await expect(page.getByText("1 run didn't reach your watch")).toBeVisible();
  delete refused['push_errors'];
  await laterOn(page);
  await expect(page.getByText('Up to date')).toBeVisible();

  // One the runner deleted there comes back, and nothing is sent twice
  site.events = site.events.filter((e) => e !== sent[0]);
  await comeBack(page);
  await expect.poll(() => site.events.length).toBe(sent.length + 1);

  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect.poll(() => site.events.map((e) => e.name)).toEqual(['Yoga']);
  await expect.poll(() => heldKey(page)).toBeUndefined();
});

// Connected with finished runs allowed, unless the connection says otherwise
const connected = (
  page: Page,
  language: string,
  connection: Record<string, unknown> = {},
  data: Record<string, unknown> = {},
) =>
  asPhone(
    page,
    'ios',
    language,
    {
      ...DATA,
      ...data,
      'plansays.intervals': {
        name: 'Anna',
        settings: false,
        runsSince: '2026-12-01',
        ...connection,
      },
    },
    JSON.stringify({ kind: 'token', value: 'a-test-token' }),
  );
const finishedRuns = (page: Page, language: 'en' | 'hu' | 'de' = 'en') =>
  page.getByRole('region', { name: textFor(language).garmin.runs.label });
// What Garmin leaves of a run once it no longer shares it
const unreadRun: Activity = {
  id: 'i801',
  source: 'COROS',
  type: 'Run',
  start_date: '2026-12-16T06:00:00Z',
  start_date_local: '2026-12-16T07:00:00',
  elapsed_time: 1800,
  analyzed: '2026-12-16T06:31:00Z',
};
const stub: Activity = {
  id: 'i900',
  source: 'GARMIN_CONNECT',
  start_date_local: `${hard.date}T09:00:00`,
};

test('a finished run comes in with its laps, once, and marks its session as done', async ({
  page,
}) => {
  if (hard.kind !== 'run') throw new Error('Not a run');
  const steps = recorded(hard, watchWorkout(hard, 'outdoor', 'km'));
  const site = await intervals(page);
  site.laps = steps.map(({ durationS, distanceM }) => ({
    elapsed_time: durationS,
    moving_time: durationS,
    distance: distanceM,
  }));
  const seconds = steps.reduce((sum, s) => sum + s.durationS, 0);
  site.activities = [
    {
      id: 'i800',
      source: 'GARMIN_CONNECT',
      type: 'Run',
      start_date: `${hard.date}T07:00:00Z`,
      start_date_local: `${hard.date}T08:00:00`,
      elapsed_time: seconds,
      moving_time: seconds,
      distance: steps.reduce((sum, s) => sum + s.distanceM, 0),
      analyzed: `${hard.date}T09:00:00Z`,
    },
  ];
  await page.clock.setFixedTime(new Date(`${hard.date}T12:00:00+01:00`));
  await connected(page, 'en');
  await open(page, '/settings/garmin');
  const part = finishedRuns(page);
  await expect(part.getByText('Last checked today at 12:00')).toBeVisible();

  await goTo(page, workout(hard));
  await page.getByRole('link', { name: 'View run' }).click();
  await expect(page.getByText('Source Garmin')).toBeVisible();
  const reps = pacedReps(hard, 'km');
  await expect(page.locator('.rep-table tbody tr')).toHaveCount(reps.length);
  const pace = textFor('en').format.pace(
    (metresPer('km') * 3.6) / (reps[0]?.plannedKph ?? 0),
    'km',
  );
  await expect(page.locator('.rep-table tbody tr').first()).toContainText(pace);

  // The list once more, and nothing of the run
  const ofRun = () => site.asked.filter((url) => url.includes('/activity/i800/'));
  expect(ofRun()).toHaveLength(2);
  const before = site.asked.length;
  await comeBack(page);
  await expect.poll(() => site.asked.length).toBeGreaterThan(before);
  await goTo(page, `/settings/garmin?date=${hard.date}`);
  await expect(part.getByText('Last checked today at 13:01')).toBeVisible();
  expect(ofRun()).toHaveLength(2);
  expect(site.asked.join(' ')).not.toMatch(/latlng|map/);
  await goTo(page, `/activities?date=${hard.date}`);
  await expect(page.locator('a[href*="/run/icu-i800"]')).toHaveCount(1);

  site.activities = [stub, ...site.activities];
  await comeBack(page);
  await goTo(page, `/settings/garmin?date=${hard.date}`);
  await expect(part.getByText('Garmin no longer shares your runs this way')).toBeVisible();
  await expect(part.getByText(/^Turn on saving to Apple Health/)).toBeVisible();
});

test('finished runs that are not allowed are offered, and never asked for', async ({ page }) => {
  const site = await intervals(page);
  await connected(page, 'en', { runsSince: undefined });
  await open(page, '/settings/garmin');
  await expect(
    finishedRuns(page).getByRole('button', { name: /^Get your finished runs/ }),
  ).toBeVisible();
  await laterOn(page);
  await expect(page.getByText('No threshold pace')).toBeVisible();
  expect(site.asked).toEqual([]);
});

for (const language of ['en', 'hu', 'de'] as const)
  test(`the finished runs fit, whatever they say: ${language}`, async ({ page }) => {
    const { runs, offline } = textFor(language).garmin;
    await page.setViewportSize({ width: 375, height: 812 });
    const site = await intervals(page);
    await connected(page, language);
    await open(page, '/settings/garmin');
    const part = finishedRuns(page, language);
    const says = async (text: string) => {
      await expect(part.getByText(text, { exact: true })).toBeVisible();
      await expectFits(page);
      const path = test.info().outputPath(`runs-${text.replace(/\W+/g, '-')}.png`);
      await page.screenshot({ path, fullPage: true });
    };
    await says(runs.lastChecked('today', 12, 0));
    site.detailsStatus = 500;
    site.activities = [unreadRun];
    await comeBack(page);
    await says(`${runs.unread(1)} ${runs.lastChecked('today', 13, 1)}`);
    site.runsStatus = 503;
    await comeBack(page);
    await says(offline.title);
    site.runsStatus = 400;
    await comeBack(page);
    await says(runs.failed.title);
    site.runsStatus = 401;
    await comeBack(page);
    await says(runs.ended.title);
    site.runsStatus = 200;
    site.activities = [{ ...stub, start_date_local: '2026-12-15T09:00:00' }];
    await comeBack(page);
    await says(runs.closed('iPhone').title);
    site.runsStatus = 403;
    await comeBack(page);
    await says(runs.offer.title);
  });

// One a day before new ones are fetched, newest first
const pastRuns = (count: number): Activity[] =>
  Array.from({ length: count }, (_, i) => {
    const day = new Date(Date.UTC(2026, 10, 30 - i)).toISOString().slice(0, 10);
    return {
      id: `p${i}`,
      source: 'COROS',
      type: 'Run',
      start_date: `${day}T06:00:00Z`,
      start_date_local: `${day}T07:00:00`,
      elapsed_time: 1800,
      moving_time: 1800,
      distance: 6000,
      average_heartrate: 150,
      analyzed: `${day}T07:00:00Z`,
    };
  });
const storedPlanOf = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { files: Map<string, string> }).files.get('plansays/plansays.plan.json'),
  );

test('past runs come in with few requests, and mark no session as done', async ({ page }) => {
  const site = await intervals(page);
  site.activities = pastRuns(700);
  // None of its sessions is marked as done yet
  const { 'plansays.plan': held } = DATA;
  await connected(
    page,
    'en',
    {},
    { 'plansays.plan': { ...held, plan: { ...held.plan, log: [] } } },
  );
  await open(page, '/settings/garmin');
  const part = finishedRuns(page);
  await expect(part.getByText('Last checked today at 12:00')).toBeVisible();
  const before = await storedPlanOf(page);
  expect(site.pages).toEqual([]);
  await part.getByRole('button', { name: /^Add your past runs/ }).click();
  await expect(part.getByText('700 past runs added')).toBeVisible();
  // The last one finds nothing older
  expect(site.pages).toEqual(['2026-11-30T23:59:59', '2025-07-19T23:59:59', '2024-12-31T23:59:59']);
  expect(site.asked.filter((url) => url.includes('/activity/'))).toEqual([]);

  expect(await storedPlanOf(page)).toBe(before);
  await goTo(page, '/activities');
  await expect(page.locator('a[href*="/run/icu-p0?"]')).toBeVisible();
  await goTo(page, '/run/icu-p699');
  await expect(page.getByText('Source COROS')).toBeVisible();
});

test('adding past runs stops halfway and goes on from there', async ({ page }) => {
  const site = await intervals(page);
  site.activities = pastRuns(700);
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  site.onPage = (n) => (n === 2 ? held : undefined);
  await connected(page, 'en');
  await open(page, '/settings/garmin');
  const part = finishedRuns(page);
  await part.getByRole('button', { name: /^Add your past runs/ }).click();
  const soFar = '500 runs added so far, back to 19 Jul 2025.';
  await expect(part.getByText(soFar)).toBeVisible();
  await part.getByRole('button', { name: 'Stop' }).click();
  const goOn = part.getByRole('button', { name: /^Go on adding your past runs/ });
  await expect(goOn).toContainText(soFar);
  letGo();
  await comeBack(page);
  await expect(part.getByText('Last checked today at 13:01')).toBeVisible();
  await expect(goOn).toContainText(soFar);
  expect(site.pages).toHaveLength(2);
  await goOn.click();
  await expect(part.getByText('700 past runs added')).toBeVisible();
  expect(site.pages[2]).toBe(site.pages[1]);
});

test('adding past runs waits after too many requests, then goes on by itself', async ({ page }) => {
  const site = await intervals(page);
  site.activities = pastRuns(700);
  site.onPage = (n) => void (site.runsStatus = n === 2 ? 429 : 200);
  await connected(page, 'en');
  await open(page, '/settings/garmin');
  const part = finishedRuns(page);
  await part.getByRole('button', { name: /^Add your past runs/ }).click();
  const again = part.getByRole('button', { name: /^Can't reach intervals\.icu 500 runs added/ });
  await expect(again).toBeVisible();
  site.runsStatus = 200;
  await again.click();
  await comeBackAfter(page, 5);
  await expect(again).toBeVisible();
  expect(site.pages).toHaveLength(2);
  await comeBackAfter(page, 11);
  await expect(part.getByText('700 past runs added')).toBeVisible();
});

for (const language of ['en', 'hu', 'de'] as const)
  test(`adding past runs fits, whatever it says: ${language}`, async ({ page }) => {
    const { runs, offline } = textFor(language).garmin;
    const { past } = runs;
    await page.setViewportSize({ width: 375, height: 812 });
    const site = await intervals(page);
    // An empty one that Garmin left, last, so that it comes with the second page
    const garmins = { ...stub, start_date_local: '2020-01-01T09:00:00' };
    site.activities = [...pastRuns(700), garmins];
    let letGo = () => {};
    const hold = () => (site.onPage = () => new Promise<void>((resolve) => (letGo = resolve)));
    await connected(page, language);
    await open(page, '/settings/garmin');
    const row = finishedRuns(page, language).getByRole('status');
    const shows = async (title: string, sub: string, name: string) => {
      await expect(row.getByText(title, { exact: true })).toBeVisible();
      await expect(row.getByText(sub, { exact: true })).toBeVisible();
      await expectFits(page);
      await setTextSize(page, 16);
      await page.screenshot({ path: test.info().outputPath(`past-${name}.png`), fullPage: true });
    };
    const tap = () => row.getByRole('button').click();
    const soFar = past.progress(500, '2025-07-19');

    const offer = past.offer('2026-12-01');
    await shows(offer.title, offer.sub, 'idle');
    hold();
    await tap();
    await shows(past.reading, past.looking, 'looking');
    letGo();
    await shows(past.reading, soFar, 'reading');
    await tap();
    await shows(past.stopped, soFar, 'stopped');
    letGo();
    site.onPage = undefined;
    site.runsStatus = 503;
    await tap();
    await shows(offline.title, `${soFar} ${past.again}`, 'offline');
    site.runsStatus = 400;
    await tap();
    await shows(past.failed, `${soFar} ${past.again}`, 'failed');
    site.runsStatus = 200;
    await tap();
    await shows(past.done(700), `${past.leftOut} ${past.lookAgain}`, 'done');
    // The check that follows is still out, as it would take the place of this
    site.onPage = () => void (site.runsStatus = 401);
    const stays = new Promise<void>(() => undefined);
    await page.route(/\/activities\?(?!.*limit=)/, () => stays);
    await tap();
    await shows(past.ended.title, past.ended.sub, 'ended');
  });

// The laps of a past run
const kilometres = Array.from({ length: 6 }, (_, i) => ({
  elapsed_time: 290 + i * 4,
  moving_time: 290 + i * 4,
  distance: 1000,
}));
const detailsAsked = (site: { asked: string[] }) =>
  site.asked.filter((url) => url.includes('/activity/')).map((url) => new URL(url).pathname);
// Past runs as they are stored before one is opened, newest first
const storedPast = (count: number) => ({
  'plansays.runSummaries': pastRuns(count).map(({ id, start_date }) => ({
    id: `icu-${id}`,
    source: { bundleId: 'icu.intervals.coros', app: 'COROS' },
    start: String(start_date),
    end: String(start_date).replace('06:00', '06:30'),
    date: String(start_date).slice(0, 10),
    location: 'outdoor',
    distanceM: 6000,
    movingS: 1800,
    elapsedS: 1800,
    avgHr: 150,
    hasTrack: false,
    bests: [],
  })),
});

test('a past run gets its laps and heart rate when it is opened, once', async ({ page }) => {
  const { run, records } = textFor('en').progress;
  const site = await intervals(page);
  site.activities = pastRuns(2);
  site.laps = kilometres;
  await connected(page, 'en');
  await open(page, '/settings/garmin');
  const part = finishedRuns(page);
  await part.getByRole('button', { name: /^Add your past runs/ }).click();
  await expect(part.getByText('2 past runs added')).toBeVisible();
  await goTo(page, '/records');
  await expect(page.getByText(records.withoutDetails)).toBeVisible();

  let letGo = () => {};
  site.onDetails = () => new Promise<void>((resolve) => (letGo = resolve));
  await page.evaluate((unreadable) => {
    const seen = { unreadable: false };
    Object.assign(window, { seen });
    new MutationObserver(() => {
      seen.unreadable ||= document.body.textContent?.includes(unreadable) === true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  }, run.trackUnreadable);
  await goTo(page, '/run/icu-p0');
  await expect(page.getByText(run.details.loading)).toBeVisible();
  await expect(page.getByText('150 bpm')).toBeVisible();
  await expect.poll(() => detailsAsked(site).length).toBe(1);
  site.onDetails = undefined;
  letGo();
  const splits = page.getByRole('region', { name: run.splits.heading });
  await expect(splits.locator('tbody tr')).toHaveCount(6);
  await expect(
    page.getByRole('region', { name: run.heartRate.heading, exact: true }),
  ).toBeVisible();
  await expect(page.getByText(run.details.loading)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { seen: object }).seen)).toEqual({
    unreadable: false,
  });
  const once = ['/api/v1/activity/p0/streams.json', '/api/v1/activity/p0/intervals'];
  expect(detailsAsked(site)).toEqual(once);

  await goTo(page, '/records');
  await expect(page.getByRole('link', { name: /^5K/ })).toBeVisible();
  await goTo(page, '/run/icu-p0');
  await expect(splits).toBeVisible();
  expect(detailsAsked(site)).toEqual(once);

  await goTo(page, '/run/icu-p1');
  await expect(splits).toBeVisible();
  await goTo(page, '/records');
  await expect(page.getByRole('link', { name: /^5K/ })).toBeVisible();
  await expect(page.getByText(records.withoutDetails)).toHaveCount(0);
});

test('a past run opened offline shows its figures, and gets its details later', async ({
  page,
}) => {
  const { run } = textFor('en').progress;
  const site = await intervals(page);
  site.laps = kilometres;
  site.detailsStatus = 'offline';
  await connected(page, 'en', {}, storedPast(1));
  await open(page, '/run/icu-p0');
  await expect(page.getByText(run.details.failed)).toBeVisible();
  await expect(page.getByText('6.00 km')).toBeVisible();
  await expect(page.getByText('150 bpm')).toBeVisible();
  site.detailsStatus = 200;
  await comeBackAfter(page, 5);
  await expect(page.getByText(run.details.failed)).toBeVisible();
  expect(detailsAsked(site)).toHaveLength(1);
  await page.getByRole('link', { name: 'Back to Activity' }).click();
  await expect(page.getByRole('heading', { name: 'Activity', exact: true })).toBeVisible();
  await goTo(page, '/run/icu-p0');
  await expect(page.getByRole('region', { name: run.splits.heading })).toBeVisible();
});

for (const language of ['en', 'hu', 'de'] as const)
  test(`a past run without its details fits, whatever it says: ${language}`, async ({ page }) => {
    const { run, records } = textFor(language).progress;
    await page.setViewportSize({ width: 375, height: 812 });
    const site = await intervals(page);
    site.laps = kilometres;
    const past = storedPast(3);
    const shows = async (text: string, name: string) => {
      await expect(page.getByText(text, { exact: true })).toBeVisible();
      await expectFits(page);
      await setTextSize(page, 16);
      await page.screenshot({ path: test.info().outputPath(`run-${name}.png`), fullPage: true });
    };
    await connected(page, language, {}, past);
    await open(page, '/records');
    await shows(records.withoutDetails, 'records');
    await goTo(page, '/activity');
    await shows(records.withoutDetails, 'activity');
    let letGo = () => {};
    site.onDetails = () => new Promise<void>((resolve) => (letGo = resolve));
    await goTo(page, '/run/icu-p0');
    await shows(run.details.loading, 'loading');
    site.onDetails = undefined;
    letGo();
    await shows(run.splits.heading, 'details');
    site.detailsStatus = 'offline';
    await goTo(page, '/run/icu-p1');
    await shows(run.details.failed, 'failed');

    await asPhone(page, 'ios', language, { ...DATA, ...past });
    await open(page, '/run/icu-p1');
    await shows(run.details.noAccess, 'noAccess');
  });

for (const language of ['en', 'hu', 'de'] as const)
  test(`in a browser a past run points to the phone, and fits: ${language}`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('plansays.language', l), language);
    await seed(page, { ...DATA, ...storedPast(1) });
    await open(page, '/run/icu-p0');
    const { onPhone } = textFor(language).progress.run.details;
    await expect(page.getByText(onPhone, { exact: true })).toBeVisible();
    await expectFits(page);
    await setTextSize(page, 16);
    await page.screenshot({ path: test.info().outputPath('run-onPhone.png'), fullPage: true });
  });

for (const language of ['en', 'hu', 'de'] as const)
  test(`both parts fit when the plan can't be read: ${language}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await intervals(page);
    await connected(page, language, {}, { 'plansays.plan': 'garbage' });
    await open(page, '/settings/garmin');
    const { title } = textFor(language).garmin.unreadable;
    await expect(finishedRuns(page, language).getByText(title)).toBeVisible();
    await expect(page.getByText(title)).toHaveCount(2);
    await expectFits(page);
  });

for (const language of ['en', 'hu', 'de'] as const)
  test(`the page and rows of Garmin, COROS and Suunto fit, whatever they say: ${language}`, async ({
    page,
  }) => {
    const { garmin, shared } = textFor(language);
    await page.setViewportSize({ width: 375, height: 812 });
    const site = await intervals(page);
    site.threshold = 3.5;
    await asPhone(
      page,
      'ios',
      language,
      { ...DATA, 'plansays.intervals': { name: 'Internationaler Lauffreund', settings: false } },
      JSON.stringify({ kind: 'token', value: 'a-test-token' }),
    );
    await open(page, '/settings/garmin');
    const says = async (text: string) => {
      await comeBack(page);
      await expect(page.getByText(text, { exact: true })).toBeVisible();
      await expectFits(page);
      await page.screenshot({
        path: test.info().outputPath(`${text.replace(/\W+/g, '-')}.png`),
        fullPage: true,
      });
    };
    await expect(page.getByText(garmin.checking)).toBeVisible();
    await expectFits(page);
    await laterOn(page);
    await says(garmin.upToDate);
    site.threshold = null;
    await says(garmin.noThreshold.title);
    site.upload = false;
    await says(garmin.uploadOff.title);
    site.garmin = false;
    await says(garmin.noWatch.title);

    await goTo(page, '/settings');
    await expect(
      page.getByRole('link', { name: `${shared.place.garmin} ${garmin.row.notOnWatch}` }),
    ).toBeVisible();
    await expectFits(page);

    await goTo(page, '/');
    const notice = page.getByRole('link', { name: garmin.stopped });
    await expect(notice).toBeVisible();
    await expectFits(page);
    await notice.click();

    site.status = 503;
    await says(garmin.offline.title);
    site.status = 401;
    await says(garmin.ended.title);
    await page.getByRole('button', { name: garmin.disconnect.action }).click();
    await expect(page.getByRole('dialog')).toContainText(garmin.disconnect.ended);
    await expectFits(page);
    await page.getByRole('button', { name: garmin.disconnect.anyway }).click();
    await says(garmin.removal.left);
  });

for (const language of ['en', 'hu', 'de'] as const)
  test(`the welcome on Android fits, with its sheet: ${language}`, async ({ page }) => {
    const { welcome, garmin, shared } = textFor(language);
    await page.setViewportSize({ width: 375, height: 812 });
    await asPhone(page, 'android', language, {});
    await open(page, '/');
    await expect(page.getByRole('heading', { name: welcome.how.title })).toBeVisible();
    await expectFits(page);
    await setTextSize(page, 16);
    await page.screenshot({ path: test.info().outputPath('page-1.png') });
    await page.getByRole('button', { name: welcome.android.connect }).click();
    const sheet = page.getByRole('dialog', { name: welcome.android.connect });
    await expect(sheet.getByText(garmin.offer)).toBeVisible();
    await expectFits(page);
    await setTextSize(page, 16);
    await page.screenshot({ path: test.info().outputPath('sheet.png') });
    await sheet.getByRole('button', { name: shared.cancel }).click();
    await page.getByRole('button', { name: shared.notNow }).click();
    await expect(page.getByRole('heading', { name: welcome.where.title })).toBeVisible();
  });

for (const platform of ['android', 'ios'] as const)
  test(`the welcome opens each page at its top, with coloured icons: ${platform}`, async ({
    page,
  }) => {
    const { welcome, shared } = textFor('en');
    await page.setViewportSize({ width: 430, height: 932 });
    await asPhone(page, platform, 'en', {});
    await page.addInitScript(() => {
      window.plansaysSkipWelcome = false;
      document.addEventListener('DOMContentLoaded', () =>
        document.documentElement.style.setProperty('--safe-top', '52px'),
      );
    });
    await open(page, '/');
    const first = page.getByRole('heading', { name: welcome.how.title });
    await expect(first).toBeVisible();

    const colours = await page
      .locator('.welcome-icon')
      .evaluateAll((icons) => icons.map((icon) => getComputedStyle(icon).backgroundColor));
    expect(new Set(colours).size).toBe(3);

    const hidden = () =>
      page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    expect(await hidden()).toBe(0);

    // Too low for either page
    await page.setViewportSize({ width: 375, height: 420 });
    const toEnd = () => page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const scrolled = () => page.evaluate(() => window.scrollY);
    await toEnd();
    expect(await scrolled()).toBeGreaterThan(0);
    await page.getByRole('button', { name: shared.notNow }).click();
    if (platform === 'ios') {
      await page.getByRole('dialog').getByRole('button', { name: shared.notNow }).click();
    }
    await expect(page.getByRole('heading', { name: welcome.where.title })).toBeVisible();
    expect(await scrolled()).toBe(0);

    await toEnd();
    expect(await scrolled()).toBeGreaterThan(0);
    await page.getByRole('button', { name: shared.back }).dispatchEvent('click');
    await expect(first).toBeVisible();
    expect(await scrolled()).toBe(0);
  });
