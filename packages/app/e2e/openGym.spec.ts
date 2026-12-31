import { textFor, workoutName } from '@plansays/text';
import type { Plan } from '@plansays/engine';
import type { Page } from '@playwright/test';
import {
  chooseKind,
  cont,
  createPlan,
  expectStep,
  expectStill,
  fitness,
  pickDays,
  raceStep,
  start,
  storedData,
  style,
  tab,
  week,
  you,
} from './helpers';
import { asPhone } from './phone';
import { expect, test } from './test';
import {
  DATA,
  OPEN_GYM_DATA,
  expectFits,
  oneSetLess,
  open,
  seed,
  setTextSize,
  strength,
  strengthWithRun,
  workout,
} from './textFit';

const TITLE = 'Strength';
const heading = (page: Page) => page.getByRole('heading', { level: 1, name: TITLE, exact: true });
const settings = (page: Page) => page.getByRole('link', { name: /^Strength settings/ });
// On Plan
const row = (page: Page) =>
  page.getByRole('main').getByRole('link', { name: new RegExp(`^${TITLE} `) });
const workoutRows = (page: Page) => page.getByRole('listitem').filter({ hasText: /^PSR / });

async function createPlanWithOpenGym(page: Page) {
  await chooseKind(page, 'Train for a race');
  await raceStep(page);
  await you(page);
  await week(page);
  await fitness(page);
  await start(page);
  await expectStep(page, 'strength');
  await page.getByRole('button', { name: /^openGym/ }).click();
  await expect(page.getByRole('button', { name: /^I've done some/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: /^I lift regularly/ }).click();
  await page.getByRole('button', { name: /^Gym/ }).click();
  await pickDays(page, 'Days you can lift', ['Monday', 'Wednesday']);
  await cont(page);
  await style(page);
  await expectStep(page, 'preview');
  await createPlan(page);
}

const firstStrengthDate = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const { plan } = JSON.parse(localStorage.getItem('plansays.plan') ?? '{}');
    return plan.weeks
      .flatMap((w: { sessions: { kind: string; date: string }[] }) => w.sessions)
      .find((s: { kind: string }) => s.kind === 'strength').date;
  });

test('a plan with openGym leads to its workouts, and Plan and Today lead back to them', async ({
  page,
}) => {
  await createPlanWithOpenGym(page);
  await expect(heading(page)).toBeVisible();
  await expect(page.getByText(/open this page in the Plan Says Run app/)).toBeVisible();
  await expect(workoutRows(page).filter({ hasText: 'PSR Legs' }).first()).toBeVisible();
  // A browser can't open openGym
  await expect(page.getByRole('button', { name: /PSR/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back to Plan' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Later' }).click();
  await expect(page).toHaveURL(/#\/today/);
  await expectStill(page);

  await tab(page, 'Plan').click();
  await expect(row(page)).toContainText(/\d workouts\s*$/);
  await row(page).click();
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Later' })).toHaveCount(0);
  await expect(settings(page)).toContainText('30 min · gym · 2 a week');
  await settings(page).click();
  await expect(page.getByRole('button', { name: /^I lift regularly/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('link', { name: 'Back to Strength' }).click();
  await expect(heading(page)).toBeVisible();
  await page.getByRole('link', { name: 'Back to Plan' }).click();
  await expect(row(page)).toBeVisible();

  await page.goto(`/#/today?date=${await firstStrengthDate(page)}`);
  await expect(page.getByRole('heading', { level: 2, name: /^PSR / })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open openGym' })).toHaveCount(0);
  await page.getByRole('link', { name: "Haven't imported it yet?" }).click();
  await expect(heading(page)).toBeVisible();
});

test.describe('on a plan that is running', () => {
  test.use({ timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });

  test('a switch to openGym and back changes no session', async ({ page }) => {
    await seed(page, DATA);
    await open(page, `/today?date=${strength.date}`);
    await expect(page.getByRole('heading', { level: 2, name: /^PSR / })).toHaveCount(0);
    const before = (await storedData(page))['plansays.plan'];

    await tab(page, 'Plan').click();
    await expect(row(page)).toContainText('Get guided workouts instead of the checklist');
    await row(page).click();
    await page.getByRole('button', { name: 'Use openGym' }).click();
    await expect(workoutRows(page).first()).toBeVisible();
    const switched = await storedData(page);
    expect(JSON.parse(switched['plansays.strengthApp'] ?? 'null')).toEqual({
      app: 'openGym',
      experience: 'some',
    });
    expect(switched['plansays.plan']).toBe(before);

    await open(page, `/today?date=${strength.date}`);
    await expect(page.getByRole('heading', { level: 2, name: /^PSR / })).toBeVisible();

    await open(page, '/opengym');
    await settings(page).click();
    await page.getByRole('button', { name: /^Checklist/ }).click();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: 'Use openGym' })).toBeVisible();
    await open(page, '/plan');
    await expect(row(page)).toContainText('Get guided workouts instead of the checklist');
    const back = await storedData(page);
    expect(back).not.toHaveProperty('plansays.strengthApp');
    expect(back['plansays.plan']).toBe(before);
  });
});

const links = (page: Page) =>
  page.evaluate(() => (window as unknown as { openedLinks: string[] }).openedLinks);
const setInstalled = (page: Page, installed: boolean) =>
  page.evaluate((has) => Object.assign(window, { hasOpenGym: has }), installed);

test.describe('on a phone', () => {
  test.use({ timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+01:00'));
  });

  for (const language of ['en', 'hu', 'de'] as const)
    for (const platform of ['ios', 'android'] as const)
      test(`the workouts are sent one by one, and every text fits: ${language}, ${platform}`, async ({
        page,
      }) => {
        test.setTimeout(90_000);
        const { openGym: words, shared } = textFor(language);
        const legs = workoutName('legs');
        const legsButton = page.getByRole('button', { name: new RegExp(`^${legs} (?!Light|B )`) });
        // Sent with other exercises
        const old = { legs: { name: legs, print: 'old', date: '2026-12-01' } };
        await asPhone(page, platform, language, { ...OPEN_GYM_DATA, 'plansays.openGymSent': old });
        await page.addInitScript(() => (window.plansaysSkipWelcome = true));
        const fits = async () => {
          for (const width of [320, 375]) {
            await page.setViewportSize({ width, height: 812 });
            await expectFits(page, width === 320 ? [16] : [16, 19, 24, 32]);
          }
          await setTextSize(page, 16);
        };

        await open(page, '/opengym');
        await expect(legsButton).toContainText(words.mark.changed);
        await fits();
        await legsButton.click();
        await expect(page.getByRole('dialog', { name: words.changed.title(legs) })).toBeVisible();
        await fits();
        await page.getByRole('button', { name: words.changed.confirm }).click();
        await expect(legsButton).toContainText(words.mark.sent);
        expect(await links(page)).toEqual([expect.stringMatching(/^opengym:\/\/r#1\./)]);
        await legsButton.click();
        await expect(page.getByRole('dialog', { name: words.again.title(legs) })).toBeVisible();
        await fits();
        await page.getByRole('button', { name: shared.cancel }).click();

        await setInstalled(page, false);
        const upper = page.getByRole('button', { name: new RegExp(`^${workoutName('upper')} `) });
        await upper.first().click();
        await expect(page.getByRole('alert')).toContainText(words.notInstalled);
        await expect(upper.first()).not.toContainText(words.mark.sent);
        expect(await links(page)).toHaveLength(1);
        await fits();

        for (const session of [strength, strengthWithRun, oneSetLess])
          for (const hash of [`/today?date=${session.date}`, workout(session)])
            await test.step(hash, async () => {
              await open(page, hash);
              await expect(page.getByRole('button', { name: words.open })).toBeVisible();
              await fits();
            });
        await page.getByRole('button', { name: words.open }).click();
        await expect.poll(() => links(page)).toEqual(['opengym://home']);

        await open(page, '/plan');
        await fits();
      });

  test('a longer session from next Monday changes only strength and its workouts, and is undone', async ({
    page,
  }) => {
    await asPhone(page, 'ios', 'en', OPEN_GYM_DATA);
    await page.addInitScript(() => (window.plansaysSkipWelcome = true));
    const legs = page.getByRole('button', { name: /^PSR Legs (?!Light|B )/ });
    // A reload would start from the seeded data again
    const goTo = (hash: string) => page.evaluate((h) => (window.location.hash = h), hash);
    const runs = () =>
      page.evaluate(() => {
        const { files } = window as unknown as { files: Map<string, string> };
        const { plan } = JSON.parse(files.get('plansays/plansays.plan.json') ?? '{}') as {
          plan: Plan;
        };
        return plan.weeks.flatMap((w) => w.sessions).filter((s) => s.kind !== 'strength');
      });
    await open(page, '/opengym');
    const before = await runs();
    await legs.click();
    await expect(legs).toContainText('Sent');

    await settings(page).click();
    const length = page.getByRole('group', { name: 'Session length' });
    const [now, other] = [/^75/, /^45/];
    await expect(length.getByRole('button', { name: now })).toHaveAttribute('aria-pressed', 'true');
    await length.getByRole('button', { name: other }).click();
    await expect(page.getByLabel('Starting')).toHaveValue('2026-12-21');
    await page.getByRole('button', { name: 'Preview change' }).click();
    const preview = page.getByRole('dialog', { name: 'Proposed change' });
    await expect(preview).toContainText('Change strength: from 21 Dec');
    await preview.getByRole('button', { name: 'Apply' }).click();

    await expect(heading(page)).toBeVisible();
    await expect(page.getByText(/for your sessions from Mon 21 Dec/)).toBeVisible();
    await expect(legs).toContainText('Changed');
    await expect(settings(page)).toContainText('45 min');
    expect(await runs()).toEqual(before);
    await expectStill(page);

    await goTo('/changes');
    const last = page.getByRole('main').getByRole('listitem').first();
    await expect(last).toContainText('Change strength: from 21 Dec');
    await last.getByRole('button', { name: 'Undo' }).click();
    await expect(page.getByRole('main').getByRole('listitem')).toHaveCount(1);
    await goTo('/opengym');
    await expect(legs).toContainText('Sent');
    expect(await runs()).toEqual(before);
  });

  test('Today shows that openGym is not installed clear of the tab bar', async ({ page }) => {
    await asPhone(page, 'ios', 'en', OPEN_GYM_DATA);
    await page.addInitScript(() => (window.plansaysSkipWelcome = true));
    await open(page, `/today?date=${strengthWithRun.date}`);
    await setInstalled(page, false);
    await page.getByRole('button', { name: 'Open openGym' }).click();
    const problem = page.getByRole('alert');
    await expect(problem).toContainText("openGym isn't installed");
    const top = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())?.y ?? 0;
    await expect
      .poll(async () => {
        const box = await problem.boundingBox();
        return box ? box.y + box.height : Infinity;
      })
      .toBeLessThan(top);
  });
});
