import { textFor } from '@plansays/text';
import type { Page } from '@playwright/test';
import { expectStill, frames } from './helpers';
import { asPhone } from './phone';
import { expect, test } from './test';
import { DATA, expectFits, open, setTextSize } from './textFit';
import {
  RECORDED,
  afterPlan,
  easyMessage,
  liveMessage,
  openMessage,
  walkMessage,
} from '../src/test/liveRun';

test.use({ timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });

type Message = typeof RECORDED;
type Phone = {
  liveRun: { say: (message: Message) => void; sent: { kind: string }[]; pages: boolean[] };
  Capacitor: {
    PluginHeaders: object[];
    nativePromise: (plugin: string, method: string, options: never) => Promise<unknown>;
    nativeCallback?: (
      plugin: string,
      method: string,
      options: object,
      callback: (data: unknown) => void,
    ) => Promise<string>;
  };
};

const NOW = Date.parse('2026-12-15T12:00:00+01:00');

// Beside the size, what the phone covers: nothing on one with a home button, else the island and the bar
const SIZES = {
  'portrait-375': { width: 375, height: 667 },
  'portrait-430': { width: 430, height: 932, insets: { top: 59, bottom: 34 } },
  'landscape-375': { width: 667, height: 375 },
  'landscape-430': { width: 932, height: 430, insets: { left: 59, right: 59, bottom: 21 } },
};
type Size = { width: number; height: number; insets?: Record<string, number> };

// Every state of the page. A step's speed and length are the widest where it matters
const STATES = {
  running: RECORDED,
  easy: easyMessage(),
  long: liveMessage({
    unit: 'mi',
    steps: RECORDED.steps.map((step, i) =>
      i === 5
        ? { ...step, kph: 9.656064, isLimit: true, goal: { type: 'distance', metres: 21_097.5 } }
        : i === 6
          ? { ...step, goal: { type: 'time', seconds: 5400 } }
          : step,
    ),
    state: {
      kph: 19.312128,
      plannedKph: 16.09344,
      metres: 41_800,
      movingS: 15_300,
      stepMetres: 1000,
      leftMetres: 20_097.5,
    },
  }),
  walk: walkMessage(),
  open: openMessage(),
  soon: liveMessage({ state: { leftMetres: 26 } }),
  paused: liveMessage({ state: { phase: 'paused' } }),
  extra: afterPlan('extra', { stepMetres: 405 }),
  planDone: afterPlan('planDone'),
} satisfies Record<string, Message>;

// What only that state has, beside its title
const MARKS: Record<keyof typeof STATES, string> = {
  running: '.live-next',
  easy: '.live-track',
  long: '.live-next',
  walk: '.live-track',
  open: '.live-page:not(:has(.live-track))',
  soon: '.live-countdown',
  paused: '.live-back',
  extra: '.live-page:not(:has(.live-next))',
  planDone: '.live-finish',
};
const titlesIn = (language: 'en' | 'hu' | 'de'): Record<keyof typeof STATES, RegExp> => {
  const { effortName, live, watchStep } = textFor(language);
  const rep = live.rep(3, 6).replace('.', '\\.');
  return {
    running: new RegExp(`^${rep} · 800`),
    easy: new RegExp(`^${effortName[2]} · 7`),
    long: new RegExp(`^${rep} · 13`),
    walk: new RegExp(`^${watchStep({ step: 'walk' })} · 2:00$`),
    open: new RegExp(`^${watchStep({ step: 'walk' })}$`),
    soon: new RegExp(`^${rep} · 800`),
    paused: new RegExp(`^${live.paused}$`),
    extra: new RegExp(`^${live.extra}$`),
    planDone: new RegExp(`^${live.planDone}$`),
  };
};

const withLiveRun = async (page: Page, language: string) => {
  await asPhone(page, 'ios', language, DATA);
  await page.addInitScript(() => {
    const phone = window as unknown as Phone;
    const { Capacitor } = phone;
    let heard: (data: unknown) => void = () => undefined;
    phone.liveRun = { say: (message) => heard(message), sent: [], pages: [] };
    const { sent, pages } = phone.liveRun;
    Capacitor.PluginHeaders.push({
      name: 'LiveRun',
      methods: [
        ...['current', 'send', 'setPage', 'setWords', 'removeListener'].map((name) => ({
          name,
          rtype: 'promise',
        })),
        { name: 'addListener', rtype: 'callback' },
      ],
    });
    const others = Capacitor.nativePromise;
    Capacitor.nativePromise = async (plugin, method, options) => {
      if (plugin !== 'LiveRun') return others(plugin, method, options);
      if (method === 'setPage') pages.push((options as { shown: boolean }).shown);
      if (method !== 'send') return {};
      sent.push(options);
      return { id: `press-${sent.length}` };
    };
    Capacitor.nativeCallback = async (plugin, method, _, callback) => {
      if (plugin === 'LiveRun' && method === 'addListener') heard = callback;
      return 'callback-1';
    };
  });
};

// The next message of the watch, sent now
let number = 0;
const say = (page: Page, message: Message) => {
  number += 1000;
  return page.evaluate(
    (m) => (window as unknown as Phone).liveRun.say({ ...m, sentAt: Date.now() } as typeof m),
    { ...message, number },
  );
};
const sent = (page: Page) => page.evaluate(() => (window as unknown as Phone).liveRun.sent);

// In Inter, about as wide as the iPhone's font. Chrome on Linux takes a narrower one
async function openInInter(page: Page, insets: Record<string, number> = {}) {
  await open(page, '/today');
  const covered = Object.entries(insets).map(([side, px]) => `--safe-${side}: ${px}px;`);
  await page.addStyleTag({ content: `:root { --font-text: Inter; ${covered.join(' ')} }` });
}

// What the phone was last told, for its screen and its turning
const isShown = (page: Page) =>
  page.evaluate(() => (window as unknown as Phone).liveRun.pages.at(-1));

const live = (page: Page) => page.locator('.live');

// Nothing lies over anything else, and the page needs no scrolling at the normal text size
const overlaps = (page: Page) =>
  page.evaluate(() => {
    const parts = [
      ...document.querySelectorAll(
        '.live-head h1, .live-head a, .live-speed, .live-unit p, .live-back, .live-left, .live-track, .live-next, .live-countdown, .live-speed-now, .figure, .live-button, .live-total, .live-time, .live-finish, .live .block-shape',
      ),
    ].map((element) => ({ element, box: element.getBoundingClientRect() }));
    return parts.flatMap(({ element, box: a }, i) =>
      parts
        .slice(i + 1)
        .filter(
          ({ box: b }) =>
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1,
        )
        .map((other) => `${element.className || element.tagName} and ${other.element.className}`),
    );
  });
// How far the comma of the large number hangs into the line below it
const commaDepth = (page: Page) =>
  page.evaluate(() => {
    const speed = document.querySelector('.live-speed');
    const below = document.querySelector('.live-speed + .live-unit p, .live-speed + p');
    if (!speed || !below || !speed.textContent?.includes(',')) return 0;
    const mark = speed.appendChild(document.createElement('span'));
    mark.style.display = 'inline-block';
    const baseline = mark.getBoundingClientRect().bottom;
    mark.remove();
    const pen = document.createElement('canvas').getContext('2d');
    if (!pen) throw new Error('No canvas');
    const { fontWeight, fontSize, fontFamily } = getComputedStyle(speed);
    pen.font = `${fontWeight} ${fontSize} ${fontFamily}`;
    const { top, height } = below.getBoundingClientRect();
    const letters = top + height * 0.15;
    return baseline + pen.measureText(',').actualBoundingBoxDescent - letters;
  });
const scrolls = (page: Page) =>
  live(page).evaluate((e) => ({
    down: e.scrollHeight - e.clientHeight,
    sideways: e.scrollWidth - e.clientWidth,
  }));

// Of everything on the page
const colours = (page: Page) =>
  live(page).evaluate((root) =>
    [root, ...root.querySelectorAll('*')].map((element) => {
      const { color, backgroundColor, fill } = getComputedStyle(element);
      return `${element.className.toString()}: ${color}, ${backgroundColor}, ${fill}`;
    }),
  );

for (const language of ['en', 'hu', 'de'] as const) {
  for (const [name, size] of Object.entries<Size>(SIZES)) {
    test(`every state fits: ${language}, ${name}`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.clock.setFixedTime(NOW);
      await withLiveRun(page, language);
      await openInInter(page, size.insets);
      const titles = titlesIn(language);
      const check = async (state: string) => {
        for (const px of [16, 32]) {
          await setTextSize(page, px);
          await frames(page);
          await test.step(`${state} at ${px} px`, async () => {
            expect(await overlaps(page)).toEqual([]);
            expect.soft(await commaDepth(page)).toBeLessThanOrEqual(0);
            const { down, sideways } = await scrolls(page);
            expect(sideways).toBeLessThanOrEqual(0);
            if (px === 16) expect.soft(down).toBeLessThanOrEqual(0);
            // The large text of a small phone scrolls, but only past Next step. Not so with hours and miles
            else if (!['long', 'planDone', 'lost'].includes(state))
              await expect.soft(page.locator('.live-button').nth(2)).toBeInViewport({ ratio: 1 });
            await page.screenshot({
              path: test.info().outputPath(`${state}${px === 32 ? '-large' : ''}.png`),
            });
          });
        }
        await expectFits(page);
        await setTextSize(page, 16);
      };
      for (const [state, message] of Object.entries(STATES)) {
        await say(page, message);
        await expect(live(page).locator(MARKS[state as keyof typeof STATES])).toBeVisible();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(
          titles[state as keyof typeof STATES],
        );
        await expectStill(page);
        await page.evaluate(() => document.fonts.ready);
        await check(state);
      }
      await say(page, RECORDED);
      await page.clock.setFixedTime(NOW + 3500);
      await expect(page.getByRole('status')).toHaveText(textFor(language).live.lost.join(' '));
      await check('lost');
    });
  }
}

test('looks the same in light and dark', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await withLiveRun(page, 'en');
  await open(page, '/today');
  for (const message of [RECORDED, STATES.soon, STATES.planDone]) {
    await say(page, message);
    await expect(live(page)).toBeVisible();
    await page.emulateMedia({ colorScheme: 'light' });
    const light = await colours(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    expect(await colours(page)).toEqual(light);
  }
});

test('follows a run to its end', async ({ page }) => {
  await withLiveRun(page, 'en');
  await open(page, '/plan');
  await say(page, RECORDED);
  await expect(page.getByRole('heading', { name: /^Rep 3 of 6/ })).toBeVisible();
  await expect(page.getByRole('navigation')).toHaveCount(0);

  expect(await isShown(page)).toBe(true);

  // Two quick presses are two steps, and wait until the watch has answered both
  const faster = page.getByRole('button', { name: 'Faster' });
  await faster.click();
  await faster.click();
  expect(await sent(page)).toMatchObject([
    { kind: 'faster', stepIndex: 5 },
    { kind: 'faster', stepIndex: 5 },
  ]);
  await expect(faster).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('.live-speed')).toHaveText('11.8');
  await say(page, liveMessage({ answered: ['press-1', 'press-2'], state: { kph: 12 } }));
  await expect(page.locator('.live-speed')).toHaveText('12.0');
  await expect(faster).not.toHaveAttribute('aria-busy');

  // Closed, it is on Today
  await page.getByRole('link', { name: 'Back to Plan' }).click();
  await expect(live(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Today', exact: true }).click();
  await page.getByRole('link', { name: /^Treadmill run in progress/ }).click();
  await expect(live(page)).toBeVisible();

  // The watch goes out of reach, and comes back
  await expect(faster).toBeDisabled({ timeout: 6000 });
  await say(page, afterPlan('planDone'));
  await expect(page.locator('.live-finish')).toBeVisible();
  await say(page, { ...afterPlan('planDone'), ended: 'saved' });
  await expect(live(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#\/today/);
  expect(await isShown(page)).toBe(false);
});

test('leads to Today in a browser', async ({ page }) => {
  await page.goto('/#/live');
  await expect(page).toHaveURL(/#\/today/);
  await expect(live(page)).toHaveCount(0);
});
