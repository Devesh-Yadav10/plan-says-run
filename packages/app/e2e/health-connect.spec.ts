import { textFor } from '@plansays/text';
import type { Page } from '@playwright/test';
import { asPhone } from './phone';
import { expect, test } from './test';
import { DATA, expectFits, open, setTextSize } from './textFit';

test.use({ timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });
test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+01:00'));
});

const OFF = {
  ...{ phone: 'ready', connected: false, granted: [], waiting: 0 },
  ...{ past: false, offersHistory: true, background: 'ask' },
};
const PARTS = ['distance', 'heartRate', 'speed', 'elevation'];
const ON = { ...OFF, connected: true, granted: ['runs', ...PARTS], since: '2026-12-15' };

// What Health Connect says from now on
const says = (page: Page, health: object) =>
  page.evaluate(
    (next) =>
      void Object.assign((window as unknown as { healthConnect: object }).healthConnect, next),
    health,
  );
const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

// Also at the largest text, of which it keeps a picture
async function fits(page: Page, name: string) {
  await expectFits(page);
  await page.screenshot({ path: test.info().outputPath(`${name}-large.png`), fullPage: true });
  await setTextSize(page, 16);
  await page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true });
}

for (const language of ['en', 'hu', 'de'] as const) {
  test(`the page of Health Connect fits, whatever it says: ${language}`, async ({ page }) => {
    const { healthConnect: words, shared } = textFor(language);
    await asPhone(page, 'android', language, DATA, undefined, { ...OFF, phone: 'unavailable' });
    await page.addInitScript(() => (window.plansaysSkipWelcome = true));
    await open(page, '/settings/health');
    await expect(page.getByText(words.unavailable)).toBeVisible();
    await fits(page, 'unavailable');
    for (const phone of ['install', 'update'] as const) {
      await says(page, { phone });
      await comeBack(page);
      await expect(page.getByText(words[phone].title)).toBeVisible();
      await fits(page, phone);
    }

    await says(page, OFF);
    await comeBack(page);
    const offer = page.getByRole('button', { name: words.offer.title });
    await offer.click();
    await expect(page.getByRole('dialog', { name: words.ask.title })).toBeVisible();
    await fits(page, 'sheet');
    await page.getByRole('button', { name: shared.continue }).click();
    await expect(page.getByText(words.refused)).toBeVisible();
    await expect(page.getByRole('button', { name: words.open })).toBeVisible();
    await fits(page, 'refused');

    await says(page, { ...ON, granted: ['runs'] });
    await offer.click();
    await page.getByRole('button', { name: shared.continue }).click();
    await expect(
      page.getByText(words.missing(['distance', 'heartRate', 'speed', 'elevation'])),
    ).toBeVisible();
    await fits(page, 'missing');
    await says(page, { ...ON, waiting: 2 });
    await comeBack(page);
    await expect(page.getByText(words.waiting(2))).toBeVisible();
    await says(page, ON);
    await comeBack(page);
    await expect(page.getByText(words.since(ON.since))).toBeVisible();
    await fits(page, 'connected');

    await page.getByRole('button', { name: words.disconnect.action }).click();
    await expect(page.getByRole('dialog')).toContainText(words.disconnect.note);
    await fits(page, 'disconnect');
    await says(page, { ...OFF, since: undefined });
    await page.getByRole('dialog').getByRole('button', { name: words.disconnect.action }).click();
    await expect(offer).toBeVisible();

    await asPhone(page, 'android', language, DATA, undefined, { ...ON, granted: ['runs'] });
    await page.addInitScript(() => (window.plansaysSkipWelcome = true));
    await open(page, '/settings');
    await expect(page.getByText(words.row.missing)).toBeVisible();
    await fits(page, 'settings');
  });

  test(`the notification after a run fits: ${language}`, async ({ page }) => {
    const { healthConnect: words, garmin, shared } = textFor(language);
    const { notice } = garmin.runs;
    await asPhone(page, 'android', language, DATA, undefined, {
      ...ON,
      checks: { notifications: 'ask' },
    });
    await page.addInitScript(() => (window.plansaysSkipWelcome = true));
    await open(page, '/settings/health');
    await page.getByRole('button', { name: notice.ask }).click();
    const sheet = page.getByRole('dialog', { name: notice.explain.title });
    await expect(sheet).toContainText(notice.explain.body({ intervals: false, health: true }));
    await expect(sheet).toContainText(
      notice.explain.next({ notifications: true, background: true }),
    );
    await fits(page, 'notice-sheet');
    await sheet.getByRole('button', { name: shared.notNow }).click();

    await says(page, { checks: { notifications: 'on' } });
    await comeBack(page);
    const row = page.getByRole('button', { name: words.notice.allow.title });
    await expect(row).toContainText(words.notice.allow.sub);
    await fits(page, 'notice-allow');
    await row.click();
    await expect(row).toContainText(words.notice.refused.sub);
    await fits(page, 'notice-refused');
    await says(page, { background: 'on' });
    await comeBack(page);
    await expect(page.getByText(words.notice.looks)).toBeVisible();
    await fits(page, 'notice-on');
    await says(page, { background: 'unavailable' });
    await comeBack(page);
    await expect(page.getByText(words.notice.unavailable.sub)).toBeVisible();
    await fits(page, 'notice-unavailable');
  });

  test(`past runs of Health Connect fit: ${language}`, async ({ page }) => {
    const { healthConnect: words, health } = textFor(language);
    const visit = async (path: string, status: object, backfill?: object) => {
      await asPhone(
        page,
        'android',
        language,
        { ...DATA, ...(backfill && { 'plansays.backfill': backfill }) },
        undefined,
        {
          ...ON,
          ...status,
        },
      );
      await page.addInitScript(() => (window.plansaysSkipWelcome = true));
      await open(page, path);
    };
    const read = { before: '2025-03-03T12:00:00Z', at: '2025-03-03T12:00:00Z', excluding: [] };
    const past = { past: true };
    await visit('/settings/health', {});
    await expect(page.getByText(words.past.offer(ON.since).title)).toBeVisible();
    await fits(page, 'past-ask');
    await visit('/activity', {});
    await expect(page.getByText(words.history.ask)).toBeVisible();
    await expect(page.getByRole('button', { name: health.history.ask.action })).toBeVisible();
    await fits(page, 'activity-ask');

    const reading = { ...read, total: 1240, read: 240, done: false };
    await visit('/settings/health', past, reading);
    await expect(page.getByText(words.past.progress(240, 1240, '2025-03-03'))).toBeVisible();
    await fits(page, 'past-reading');
    await visit('/activity', past, reading);
    await expect(page.getByText(words.history.reading)).toBeVisible();
    await fits(page, 'activity-reading');

    const done = { ...read, total: 1240, read: 1240, done: true };
    await visit('/settings/health', past, done);
    await expect(page.getByText(words.past.onlyRecent)).toBeVisible();
    await fits(page, 'past-recent');
    await visit('/settings/health', { ...past, offersHistory: false }, done);
    await expect(page.getByText(words.past.onlyMonth)).toBeVisible();
    await fits(page, 'past-month');
    await visit('/settings/health', { ...past, granted: [...ON.granted, 'history'] }, done);
    await expect(page.getByText(words.past.lookAgain)).toBeVisible();
    await fits(page, 'past-done');
  });

  test(`the page says when stored training is unreadable, and fits: ${language}`, async ({
    page,
  }) => {
    const { garmin } = textFor(language);
    await asPhone(
      page,
      'android',
      language,
      { ...DATA, 'plansays.runSummaries': null },
      undefined,
      ON,
    );
    await page.addInitScript(() => (window.plansaysSkipWelcome = true));
    await open(page, '/settings/health');
    await expect(page.getByText(garmin.unreadable.title)).toBeVisible();
    await fits(page, 'unreadable');
    await open(page, '/settings');
    await expect(page.getByText(garmin.row.notUpdated)).toBeVisible();
    await fits(page, 'settings-unreadable');
  });

  test(`the welcome connects Health Connect, and fits: ${language}`, async ({ page }) => {
    const { healthConnect: words, shared, welcome } = textFor(language);
    await asPhone(page, 'android', language, {}, undefined, OFF);
    await open(page, '/');
    const connect = page.getByRole('button', { name: words.welcome.connectSpoken });
    await expect(connect).toBeVisible();
    await fits(page, 'welcome');
    await connect.click();
    await page.getByRole('dialog').getByRole('button', { name: shared.continue }).click();
    await expect(page.getByText(words.welcome.refused)).toBeVisible();
    await fits(page, 'welcome-refused');
    await says(page, ON);
    await connect.click();
    await page.getByRole('dialog').getByRole('button', { name: shared.continue }).click();
    await expect(page.getByText(words.welcome.connected)).toBeVisible();
    await expect(connect).toBeHidden();
    await fits(page, 'welcome-connected');
    await expect(page.getByRole('heading', { name: welcome.how.title })).toBeVisible();
  });
}
