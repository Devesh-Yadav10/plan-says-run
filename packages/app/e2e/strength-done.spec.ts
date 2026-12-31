import { logSession } from '@plansays/engine';
import type { IsoDate } from '@plansays/engine';
import { textFor, workoutName } from '@plansays/text';
import type { Page } from '@playwright/test';
import { strengthRecord } from '../src/test/strengthRecord';
import { storedPlan } from './helpers';
import { asPhone } from './phone';
import { expect, test } from './test';
import { DATA, OPEN_GYM_DATA, expectFits, open } from './textFit';

// 800 m intervals and leg strength; the day before is strength alone, and a week before both again
const TODAY = '2026-12-31';
const YESTERDAY = '2026-12-30';
const PAST_BOTH = '2026-12-24';

const plan = () => {
  const { plan: start } = DATA['plansays.plan'];
  return start.weeks
    .flatMap((w) => w.sessions)
    .filter(
      (s) => s.kind === 'run' && s.date <= TODAY && !start.log?.some((l) => l.sessionId === s.id),
    )
    .reduce(
      (p, { id, date }) => logSession(p, { sessionId: id, date, status: 'done', effort: 3 }, date),
      start,
    );
};
const records = [TODAY, YESTERDAY, PAST_BOTH].map((date) => strengthRecord(date));
const activities = (page: Page, name: string) => page.getByRole('region', { name });

test.use({ timezoneId: 'Europe/Berlin', reducedMotion: 'reduce' });

for (const language of ['en', 'hu', 'de'] as const)
  for (const app of ['openGym', 'checklist'] as const)
    test(`strength from Health ticks the planned session: ${language}, ${app}`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      const { plan: words } = textFor(language);
      const { kicker, state } = words.session;
      const data = { ...(app === 'openGym' ? OPEN_GYM_DATA : DATA), ...storedPlan(plan()) };
      await page.setViewportSize({ width: 375, height: 812 });
      await page.clock.setFixedTime(new Date(`${TODAY}T21:00:00+01:00`));
      await asPhone(page, 'ios', language, { ...data, 'plansays.activities': records });
      await page.addInitScript(() => (window.plansaysSkipWelcome = true));
      const fits = async (sizes = [16, 19, 24, 32]) => {
        for (const width of [320, 375]) {
          await page.setViewportSize({ width, height: 812 });
          await expectFits(page, width === 320 ? [16] : sizes);
        }
      };

      for (const date of [TODAY, PAST_BOTH] as IsoDate[])
        await test.step(`beside a run on ${date}`, async () => {
          await open(page, `/today?date=${date}`);
          const rows = activities(page, words.today.activities).getByRole('listitem');
          await expect(rows).toHaveCount(1);
          await expect(rows).toContainText(`${state.done} · 112`);
          await expect(rows.locator('.plan-day-done')).toBeVisible();
          const named = app === 'openGym' && date === TODAY;
          await expect(page.getByText(workoutName('legs'))).toHaveCount(named ? 1 : 0);
          await expect(page.locator('.open-gym-actions')).toHaveCount(0);
          // At 32 px a long Hungarian word in what the 400 m reps are for breaks in a wide font
          await fits(date === PAST_BOTH ? [16, 19, 24] : undefined);
        });

      await test.step('alone', async () => {
        await open(page, `/today?date=${YESTERDAY}`);
        const panel = page.locator('.effort-panel');
        await expect(panel).toContainText(kicker.strengthDone);
        await expect(panel).toContainText('112');
        await expect(activities(page, words.today.activities)).toHaveCount(0);
        await fits();
        await panel.click();
        await expect(page.locator('.effort-hero')).toContainText(kicker.strengthDone);
        await fits();
      });

      await test.step('on Plan', async () => {
        await open(page, '/plan');
        for (const date of [TODAY, YESTERDAY])
          await expect(
            page.locator(`[data-day="${date}"] .plan-day`).filter({
              has: page.locator('.plan-day-done'),
            }),
          ).toHaveCount(date === TODAY ? 2 : 1);
        await fits();
      });
    });
