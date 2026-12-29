import { addDays } from '../src/lib/dates';
import type { Page } from '@playwright/test';
import { USER, strava } from '../../training/src/runna/makeExport.test-helpers';
import {
  createRacePlan,
  expectNoSidewaysScroll,
  expectStep,
  expectStill,
  isoDaysFromToday,
  openAdjust,
  openAllWeeks,
  openFromPlan,
  tab,
  undoOnlyChange,
} from './helpers';
import { choose, runnerOn } from './runnaExport';
import type { Export } from './runnaExport';
import { expect, test } from './test';

const today = isoDaysFromToday(0);
const runner = runnerOn(today);
const { runs } = runner;

async function bring(page: Page, over?: Export) {
  await page.goto('/#/setup/import');
  await choose(page, runner, over);
  await expectStep(page, 'review');
  await expectStill(page);
}

const noInjuries = (page: Page) =>
  page
    .getByRole('group', { name: 'Injuries in the last year' })
    .getByRole('button', { name: 'No' })
    .click();

const stored = (page: Page) =>
  page.evaluate(() => {
    const parse = (key: string) => JSON.parse(localStorage.getItem(key) ?? 'null');
    const plan = parse('plansays.plan');
    return {
      runs: (parse('plansays.runSummaries') ?? []).length as number,
      weeks: plan?.plan.weeks.length as number | undefined,
      source: plan?.plan.takeover?.source as string | undefined,
      done: (plan?.plan.log ?? []).length as number,
    };
  });

async function create(page: Page, name = 'Create plan') {
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page).toHaveURL(/#\/today/);
}

test('a runner without a plan goes on in the right week', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Start a plan' }).click();
  await page.getByRole('link', { name: /^Coming from Runna\?/ }).click();
  await expectStep(page, 'import');
  await choose(page, runner, { activities: [...runs, ...runs.slice(0, 2).map(strava)] });

  await expectStep(page, 'review');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Harbour Loop');
  await expect(page.getByText(/^You go on in week 6 of 10,/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'What stays out' })).toContainText(
    '2 activities that came from Strava',
  );
  await expect(page.getByRole('button', { name: 'Create plan' })).toBeDisabled();
  await noInjuries(page);
  // Nothing but the answers is stored yet
  expect(await stored(page)).toMatchObject({ runs: 0, weeks: undefined });
  await create(page);

  const cameIn = page.getByText('15 runs came in from Runna.');
  await expect(cameIn).toBeVisible();
  await tab(page, 'Activity').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Activity' })).toBeVisible();
  await expect(cameIn).toHaveCount(0);
  await tab(page, 'Today').click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByText('15 runs came in from Runna.')).toHaveCount(0);
  expect(await stored(page)).toEqual({ runs: 15, weeks: 10, source: 'order-spring', done: 15 });
  await tab(page, 'Plan').click();
  await expect(page.getByRole('list', { name: 'Week 6 days' })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test('a plan here goes to the past plans, after a question', async ({ page }) => {
  await createRacePlan(page);
  await page.goto('/#/settings/data');
  await page.getByRole('link', { name: 'Bring your data from Runna' }).click();
  await choose(page, runner);
  await expectStep(page, 'review');
  // The plan here has answered it
  await expect(page.getByRole('group', { name: 'Injuries in the last year' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Replace my plan' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Spring 10K');
  await sheet.getByRole('button', { name: 'Cancel' }).click();
  expect(await stored(page)).toMatchObject({ runs: 0, source: undefined });

  await page.getByRole('button', { name: 'Replace my plan' }).click();
  await sheet.getByRole('button', { name: 'Replace my plan' }).click();
  await expect(page).toHaveURL(/#\/today/);
  await page.goto('/#/plan');
  await openFromPlan(page, 'Your plans');
  await expect(page.getByRole('region', { name: 'Past' })).toContainText('Spring 10K');
});

test('a plan that is lined up goes too, which the question says', async ({ page }) => {
  await createRacePlan(page);
  await page.evaluate(
    (startDate) => {
      const stored = JSON.parse(localStorage.getItem('plansays.plan') ?? '{}');
      const { request } = stored.plan;
      stored.lined = { ...request, startDate, race: { ...request.race, name: 'Later 10K' } };
      localStorage.setItem('plansays.plan', JSON.stringify(stored));
    },
    addDays(today, 7),
  );
  await page.reload();
  await bring(page);
  await page.getByRole('button', { name: 'Replace my plan' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet).toContainText('Later 10K');
  await sheet.getByRole('button', { name: 'Replace my plan' }).click();
  await expect(page).toHaveURL(/#\/today/);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('plansays.plan') ?? '{}').lined),
  ).toBeUndefined();
});

test('only the runs come in beside a plan', async ({ page }) => {
  await createRacePlan(page);
  await bring(page);
  await create(page, 'Only add my runs');
  expect(await stored(page)).toMatchObject({ runs: 15, source: undefined });
  await expect(page.getByText('15 runs came in from Runna.')).toBeVisible();
});

test('a newer file of the same plan brings it up to date, and the same one nothing', async ({
  page,
}) => {
  await bring(page);
  await noInjuries(page);
  await create(page);

  await bring(page);
  await expect(page.getByText('15 runs are here already')).toBeVisible();
  await create(page, 'Update my plan');
  await expect(page.getByText('Everything in the Runna file was here already.')).toBeVisible();
  expect(await stored(page)).toMatchObject({ runs: 15, done: 15 });

  await bring(page, { activities: [...runs, runner.runToday] });
  await create(page, 'Update my plan');
  await expect(page.getByText('1 run came in from Runna.')).toBeVisible();
  expect(await stored(page)).toMatchObject({ runs: 16, done: 16, weeks: 10 });
});

test('a plan that is over brings its runs, and its answers to a new plan', async ({ page }) => {
  const over = { raceDate: addDays(today, -2) };
  const params = { goalRaceDate: addDays(today, -2), planEndDate: addDays(today, -2) };
  await bring(page, { orders: [runner.order(over, params)] });
  await page.getByRole('button', { name: 'Add my runs and set up a plan' }).click();
  await expectStep(page, 'kind');
  expect(await stored(page)).toMatchObject({ runs: 15, weeks: undefined });
});

test('a file that is not from Runna says so, and another can be chosen', async ({ page }) => {
  await page.goto('/#/setup/import');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose the zip' }).click();
  await (
    await chooser
  ).setFiles({ name: 'a.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
  await expect(page.getByRole('alert')).toBeVisible();
  await choose(page, runner);
  await expectStep(page, 'review');
});

test('nothing is added when the browser has no room, and it can be tried again', async ({
  page,
}) => {
  await bring(page);
  await noInjuries(page);
  await page.evaluate(() => {
    let size = 1_000_000;
    let n = 0;
    while (size > 200) {
      try {
        localStorage.setItem(`filler${n}`, 'x'.repeat(size));
        n++;
      } catch {
        size = Math.floor(size / 2);
      }
    }
  });
  await page.getByRole('button', { name: 'Create plan' }).click();
  await expect(page.getByRole('alert')).toContainText('nothing was added');
  expect(await stored(page)).toMatchObject({ runs: 0, weeks: undefined });
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith('filler')) localStorage.removeItem(key);
  });
  await create(page);
  expect(await stored(page)).toMatchObject({ runs: 15, weeks: 10 });
});

test('closed halfway, the answers wait and the runs do not double', async ({ page }) => {
  await bring(page);
  await noInjuries(page);
  await page.reload();
  await expectStep(page, 'import');
  await expect(page.getByText(/The answers you gave are still here/)).toBeVisible();
  // The runs are in, as when the app was closed before the plan was
  await choose(page, runner);
  await expectStep(page, 'review');
  await create(page, 'Only add my runs');
  await bring(page);
  await noInjuries(page);
  await create(page);
  expect(await stored(page)).toEqual({ runs: 15, weeks: 10, source: 'order-spring', done: 15 });
});

test('the unit of the file counts until one is chosen here', async ({ page }) => {
  await bring(page, { user: { ...USER, unitOfMeasurement: 'MILES' } });
  await noInjuries(page);
  await expect(page.getByRole('link', { name: /^Goes on from .* mi a week/ })).toBeVisible();
  await create(page);
  await page.goto('/#/settings');
  await expect(
    page.getByRole('group', { name: 'Units' }).getByRole('button', { name: 'miles' }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('the plan can be changed and undone like any other, and exported and restored', async ({
  page,
}) => {
  await bring(page);
  await noInjuries(page);
  await create(page);
  await page.goto('/#/plan');
  await expect(page.getByRole('button', { name: 'More ways to adjust' })).toBeVisible();
  await openAllWeeks(page);
  await page.getByRole('button', { name: /earlier weeks/ }).click();
  await expect(page.getByText(/Earlier plan$/)).toHaveCount(5);
  await page.goto('/#/plan');
  const before = await page.evaluate(() => localStorage.getItem('plansays.plan'));

  await openAdjust(page, 'Running days');
  const sheet = page.getByRole('dialog', { name: 'Change running days' });
  const days = sheet.getByRole('group', { name: 'Days you can run', exact: true });
  await days.getByRole('button', { name: 'Thursday' }).click();
  await days.getByRole('button', { name: 'Wednesday' }).click();
  await sheet.getByRole('button', { name: 'Preview change' }).click();
  await page
    .getByRole('dialog', { name: 'Proposed change' })
    .getByRole('button', { name: 'Apply' })
    .click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('plansays.plan'))).not.toBe(before);
  expect(await stored(page)).toMatchObject({ done: 15, source: 'order-spring' });
  await undoOnlyChange(page);
  expect(await stored(page)).toMatchObject({ done: 15, source: 'order-spring' });

  await page.goto('/#/settings/data');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /^Export everything/ }).click();
  const file = await (await download).path();
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.goto('/#/settings/data');
  await page.getByLabel('Restore from a file').and(page.locator('input')).setInputFiles(file);
  await page
    .getByRole('dialog', { name: 'Restore from a file' })
    .getByRole('button', { name: 'Restore', exact: true })
    .click();
  await expect
    .poll(() => stored(page))
    .toEqual({
      runs: 15,
      weeks: 10,
      source: 'order-spring',
      done: 15,
    });
});

test.describe('in German on a narrow phone', () => {
  test.use({ locale: 'de-DE', viewport: { width: 360, height: 740 } });

  test('every page fits', async ({ page }) => {
    await page.goto('/#/setup/import');
    await expectNoSidewaysScroll(page);
    await choose(page, runner, {}, 'ZIP-Datei wählen');
    await expectStep(page, 'review');
    await expectNoSidewaysScroll(page);
    await page.getByRole('button', { name: 'Nein', exact: true }).click();
    await page.getByRole('button', { name: 'Plan erstellen' }).click();
    await expect(page).toHaveURL(/#\/today/);
    await expectNoSidewaysScroll(page);
  });
});
